/**
 * Recursive multi-generation migration orchestrator (Phase 6 — the core).
 *
 * THE defining behavior: every discovered successor becomes a NEW
 * investigation target. The engine keeps following generation after
 * generation (A→B→C→D…) until no newer legitimate successor can be
 * established or a configured budget (depth / time / candidates) is hit.
 */

import { LrError, ERROR_CODES } from '../util/errors.js';
import { getSpaBaseWebsite, hostOf, registrableDomain } from '../util/url.js';
import { isInfraHost } from '../util/html.js';

export function createOrchestrator(deps) {
  const {
    checkUrl,
    wayback,
    search,
    mentions,
    extractEvidence,
    verifyCandidate,
    score,
    config,
    logger,
    onProgress = () => {},
  } = deps;

  async function investigateLinear(originalUrlInput, options = {}) {
    const startedAt = options._startedAt ?? Date.now();
    const warnings = [];
    const globalEvidence = [];
    const candidatesLedger = [];
    const migrationChain = [];
    const visitedDomains = new Set();
    const visitedUrls = new Set();

    // Per-investigation progress channel (overrides the captured default).
    const emitBase = options.onProgress ?? onProgress ?? (() => {});
    const emit = (phase, detail = '') => {
      try {
        emitBase({ phase, detail, ts: Date.now() });
      } catch {
        /* progress reporting must never break recovery */
      }
    };

    const originalUrl = String(originalUrlInput);
    let originalIdentity = null;
    let waybackSummary = { available: false, snapshotCount: 0, latestSnapshot: null, latestTimestamp: null, fallbackUrl: null };
    let limitReached = false;
    let bestPartial = null; // { url, score, verification, evidence } strongest unverified candidate
    let liveRedirectSuggestion = null; // { url, score, evidence } where the original goes now

    emit('initializing', originalUrl);

    let generation = 0;
    let currentUrl = originalUrl;
    let currentRegistrable = registrableDomain(hostOf(currentUrl));

    while (true) {
      if (Date.now() - startedAt > config.timeBudgetMs) {
        limitReached = true;
        warnings.push('Investigation stopped early: total time budget exhausted.');
        emit('time_budget_exhausted', `generation ${generation}`);
        break;
      }
      if (generation > config.maxDepth) {
        limitReached = true;
        warnings.push(`Discovery stopped at maximum depth (${config.maxDepth} generations beyond the original).`);
        emit('depth_limit_reached', `generation ${generation}`);
        break;
      }

      emit('checking_original', generation === 0 ? currentUrl : `generation ${generation}: ${currentUrl}`);
      const health = await checkUrl(currentUrl);

      if (generation === 0 && !health.suspect) {
        originalIdentity = health.identity;
      }

      // For generation > 0 the selection step already added this URL to the
      // chain — update that entry with the freshly observed status instead
      // of pushing a duplicate.
      if (generation === 0) {
        migrationChain.push({
          url: currentUrl,
          generation,
          status: classifyGeneration(health, generation),
          httpStatus: health.httpStatus,
          reason: health.reason,
          suspect: health.suspect ?? null,
          finalUrl: health.finalUrl ?? null,
        });
      } else {
        const existing = migrationChain.find(
          (node) => node.generation === generation && node.url === currentUrl
        );
        if (existing) {
          existing.status = classifyGeneration(health, generation);
          existing.httpStatus = health.httpStatus;
          existing.reason = health.reason;
          existing.suspect = health.suspect ?? null;
        } else {
          migrationChain.push({
            url: currentUrl,
            generation,
            status: classifyGeneration(health, generation),
            httpStatus: health.httpStatus,
            reason: health.reason,
            suspect: health.suspect ?? null,
          });
        }
      }
      // Every generation we investigate is loop-protected from here on.
      visitedDomains.add(registrableDomain(hostOf(currentUrl)));

      // Case A: the current URL is LIVE and did not send us off-domain.
      // HTTP 200 error pages and parked domains are NOT treated as live.
      if (
        health.reachable &&
        !health.crossDomainRedirect &&
        !health.suspect
      ) {
        if (generation === 0) {
          const spaBase = getSpaBaseWebsite(currentUrl);
          if (spaBase) {
            // A deep item link (such as an Instagram post or a chat in Gemini/ChatGPT)
            // where the exact resource is private/deleted/unverified on the client,
            // while the parent SPA returns 200 shell.
            // Switch to the main website, but record that the exact item is not active.
            return finish(
              'completed',
              {
                url: spaBase,
                verified: true,
                confidenceScore: 85,
                pageRecovered: false,
                recoveredPageUrl: null,
                exactItemInactive: true,
                reason: 'SPA_DEEP_LINK_FALLBACK',
                message: 'Exact chat or post is inactive on device — switched to main website.',
                breakdown: [
                  {
                    type: 'spa_deep_link_fallback',
                    sourceUrl: currentUrl,
                    destinationUrl: spaBase,
                    weight: 85,
                    snippet: 'Exact chat/post cannot be verified as active; switched to parent website.',
                  },
                ],
              },
              globalEvidence,
              [
                ...warnings,
                'Exact chat/post cannot be verified as active on device; switched to parent website.',
              ],
              { waybackFallbackOnly: false }
            );
          }

          // Still alive at the exact URL or within the same site — nothing to resurrect.
          const detail = health.restricted
            ? `Original URL responded HTTP ${health.httpStatus} (restricted/protected) but is live — no resurrection was needed.`
            : (health.reason === 'LIVE_REDIRECT_SAME_SITE'
                ? 'Original URL redirected within the same site and is live — no resurrection was needed.'
                : 'Original URL is still live — no resurrection was needed.');
          return finish('completed', null, [], [detail]);
        }
        // A successor generation is live and stayed on-domain.
        const incoming = bestPartial && bestPartial.url === currentUrl;
        const incomingVerified = Boolean(
          incoming && bestPartial.score >= config.minConfidenceVerified
        );
        if (incomingVerified) {
          const terminalEntry = migrationChain.find(
            (node) => node.generation === generation && node.url === currentUrl
          );
          if (terminalEntry) terminalEntry.status = 'verified_successor';
        }
        return finish(
          incomingVerified ? 'completed' : 'partial',
          {
            url: currentUrl,
            verified: incomingVerified,
            confidenceScore: incoming ? bestPartial.score : 0,
            pageRecovered: false,
            recoveredPageUrl: null,
            breakdown: incoming ? bestPartial.evidence : [],
          },
          globalEvidence,
          incomingVerified
            ? warnings
            : [
                ...warnings,
                'A live destination was reached, but the migration into it scored below the verified-confidence threshold.',
              ],
          { waybackFallbackOnly: false }
        );
      }

      // Case: reachable but restricted (403/429) — not dead, but opaque.
      if (health.restricted) {
        warnings.push(
          `Current URL responded ${health.httpStatus} (bot-restricted). Treating as alive-but-opaque; continuing with historical evidence.`
        );
      }

      // ---- Historical evidence for this generation -----------------------
      // An error-page, parked-domain, or cross-domain redirect's destination
      // identity belongs to the target, not the original URL — never seed comparisons with it.
      let identityForNext = (health.suspect || health.crossDomainRedirect) ? originalIdentity : (health.identity ?? originalIdentity);
      let snapshotsInfo = { available: false, snapshots: [] };

      if (!visitedUrls.has(`wayback:${currentUrl}`)) {
        visitedUrls.add(`wayback:${currentUrl}`);
        emit('retrieving_snapshots', currentUrl);
        try {
          const result = await wayback.querySnapshots(currentUrl);
          snapshotsInfo = { available: result.available, snapshots: result.snapshots ?? [] };
          if (generation === 0) {
            waybackSummary = summarizeWayback(result, wayback);
          }
        } catch (error) {
          if (error.code === ERROR_CODES.WAYBACK_UNAVAILABLE) {
            warnings.push('Wayback Machine was unavailable or rate limited; historical evidence is incomplete.');
          } else {
            warnings.push(`Snapshot retrieval failed: ${error.message}`);
          }
        }
      }

      const evidenceForCurrent = [];
      const candidates = new Map(); // url -> { candidate items merged }

      // A live redirect is where the saved URL goes *now*; archived links are
      // history and must not outrank it (see the archived-evidence loop).
      const liveRedirectTarget = health.crossDomainRedirect ?? null;
      const liveRedirectDomain = liveRedirectTarget
        ? registrableDomain(hostOf(liveRedirectTarget))
        : null;

      // 1. Live cross-domain redirect = strongest direct evidence (Case A).
      if (health.crossDomainRedirect) {
        const hasPermanentRedirect = Array.isArray(health.redirectChain) &&
          health.redirectChain.some((hop) => hop?.status === 301 || hop?.status === 308);
        evidenceForCurrent.push({
          type: 'verified_redirect',
          permanent: hasPermanentRedirect,
          detail: `live redirect chain reached ${hostOf(health.crossDomainRedirect)}`,
        });
        addCandidate(candidates, {
          url: health.crossDomainRedirect,
          source: 'verified_redirect',
          context: 'live HTTP redirect',
        });
        identityForNext = identityForNext ?? originalIdentity;
      }

      // 2. Archived HTML evidence.
      const archivedHtmlTargets = pickSnapshotTargets(snapshotsInfo.snapshots);
      for (const snapshot of archivedHtmlTargets) {
        if (Date.now() - startedAt > config.timeBudgetMs) {
          limitReached = true;
          warnings.push('Investigation stopped early while analyzing archived pages (time budget).');
          break;
        }
        emit('analyzing_history', `${snapshot.timestamp} / ${snapshot.original}`);
        let archived;
        try {
          archived = await wayback.fetchSnapshotContent(snapshot);
        } catch (error) {
          if (error?.details?.chain?.length || error?.details?.partialFinalUrl) {
            archived = {
              status: 302,
              headers: {},
              body: '',
              chain: error.details.chain ?? [],
              finalUrl: error.details.partialFinalUrl ?? null,
            };
          } else {
            logger?.debug?.('snapshot fetch failed', { url: snapshot.original, code: error.code ?? error.message });
            continue;
          }
        }
        if (!archived) continue;

        const waybackRedirectTarget = extractArchivedRedirect(archived);
        if (
          waybackRedirectTarget &&
          registrableDomain(hostOf(waybackRedirectTarget)) !== currentRegistrable &&
          !isInfraHost(hostOf(waybackRedirectTarget))
        ) {
          evidenceForCurrent.push({
            type: 'verified_redirect',
            detail: `Wayback snapshot ${snapshot.timestamp} redirected to ${hostOf(waybackRedirectTarget)}`,
          });
          addCandidate(candidates, {
            url: waybackRedirectTarget,
            source: 'verified_redirect',
            context: `Wayback archived redirect in ${snapshot.timestamp}`,
          });
        }

        if (!archived.body) continue;

        const extracted = extractEvidence(archived.body, normalizeArchivedUrl(snapshot.original), {});
        if (
          generation === 0 &&
          !originalIdentity &&
          extracted.identity?.title &&
          !isErrorOrPlaceholderTitle(extracted.identity.title)
        ) {
          originalIdentity = extracted.identity;
          identityForNext = originalIdentity;
        }
        if (options._context && extracted.candidates?.length) {
          for (const c of extracted.candidates.slice(0, 4)) {
            if (c.context) options._context.snippets.push(c.context);
          }
        }

        for (const candidate of extracted.candidates) {
          // When the original is alive and redirects elsewhere, the live
          // redirect target is where the site is now. Links mined out of
          // decade-old snapshots usually point at former partners (e.g. an
          // archived espncricinfo.com page linking to espn.co.uk) and were
          // being reported as the successor; they must never outrank the
          // current destination.
          if (liveRedirectDomain && registrableDomain(hostOf(candidate.url)) !== liveRedirectDomain) {
            continue;
          }
          const evidenceType = sourceToEvidenceType(candidate.source);
          evidenceForCurrent.push({ type: evidenceType, detail: `found in ${snapshot.timestamp} snapshot` });
          addCandidate(candidates, candidate);
        }
      }

      // 3. Search-based discovery (Phase 7) — only when a provider is configured.
      //    When neither the live page nor the archive produced an identity,
      //    a user-supplied title hint (e.g. the vault link's title) is used.
      if (identityForNext == null && options.titleHint) {
        identityForNext = { title: String(options.titleHint), description: '' };
        originalIdentity = originalIdentity ?? identityForNext;
      }
      if (search.coverage === 'full') {
        const searchIdentity = identityForNext ?? { title: '', description: '' };
        const queries = search.buildQueries(searchIdentity);
        if (queries.length > 0) {
          emit('extracting_evidence', 'querying search providers');
          for (const query of queries) {
            try {
              const searchResult = await search.search(query);
              for (const item of searchResult.results ?? []) {
                if (!search.isPromisingResultHost(item)) continue;
                if (registrableDomain(hostOf(item.url)) === currentRegistrable) continue;
                addCandidate(candidates, {
                  url: item.url,
                  source: 'search_result',
                  context: `search (${searchResult.provider}): "${query}"`,
                });
                evidenceForCurrent.push({
                  type: 'search_result',
                  detail: `search hit for "${query}"`,
                });
              }
            } catch (error) {
              warnings.push(`Search provider error: ${error.message}`);
            }
          }
        }
      } else if (search.coverage === 'reduced' && generation === 0) {
        warnings.push('No search-provider credentials configured — discovery coverage is reduced (Wayback + redirects only).');
      }

      // 4. Public web mentions (forums + open web + DuckDuckGo HTML + Wikipedia) — key-free.
      //    A forum post or search result saying "X moved to Y" is real-world evidence;
      //    every target still has to pass the same verification + identity gates.
      if (mentions && Date.now() - startedAt < config.timeBudgetMs) {
        const mentionQueries = mentions.buildQueries(identityForNext, currentUrl);
        const runCertSiblings =
          typeof mentions.lookupCertSiblings === 'function' && generation === 0;
        if (mentionQueries.length > 0 || runCertSiblings) {
          emit('extracting_evidence', 'querying public APIs (HN, Wikipedia, GitHub)');
          const [mentionOutcomes, certOutcome] = await Promise.all([
            Promise.allSettled(mentionQueries.map((query) => mentions.search(query))),
            runCertSiblings
              ? mentions.lookupCertSiblings(currentRegistrable).catch(() => [])
              : Promise.resolve([]),
          ]);

          mentionOutcomes.forEach((outcome, idx) => {
            const query = mentionQueries[idx];
            if (outcome.status !== 'fulfilled') {
              warnings.push(`Web-mention lookup failed (${query}): ${outcome.reason?.message ?? outcome.reason}`);
              return;
            }
            for (const item of outcome.value?.results ?? []) {
              if (registrableDomain(hostOf(item.url)) === currentRegistrable) continue;
              addCandidate(candidates, {
                url: item.url,
                source: 'web_mention',
                provider: item.provider,
                context: `${item.provider} mention: ${item.snippet ?? item.title ?? ''}`,
              });
              evidenceForCurrent.push({
                type: 'web_mention',
                detail: `${item.provider} mentions ${hostOf(item.url)} for "${query}"`,
              });
            }
          });

          // 5. Public TLS Certificate Transparency sibling-domain discovery (crt.sh)
          for (const siblingUrl of certOutcome ?? []) {
            if (registrableDomain(hostOf(siblingUrl)) === currentRegistrable) continue;
            addCandidate(candidates, {
              url: siblingUrl,
              source: 'web_mention',
              context: `TLS certificate sibling (crt.sh) for ${currentRegistrable}`,
            });
            evidenceForCurrent.push({
              type: 'web_mention',
              detail: `TLS cert SAN shares ${hostOf(siblingUrl)} with ${currentRegistrable}`,
            });
          }
        }
      }

      // 6. Verified same-brand alternate TLD probing (strictly gated on historical title)
      if (
        generation === 0 &&
        !liveRedirectTarget &&
        identityForNext?.title &&
        candidates.size < 4 &&
        currentRegistrable &&
        !/\.(?:example|invalid|test|localhost|local)$/i.test(currentRegistrable) &&
        !isInfraHost(currentRegistrable)
      ) {
        const dotIdx = currentRegistrable.indexOf('.');
        const brand = dotIdx > 0 ? currentRegistrable.slice(0, dotIdx) : '';
        const currentTld = dotIdx > 0 ? currentRegistrable.slice(dotIdx) : '';
        if (brand.length >= 4) {
          const altTlds = ['.com', '.org', '.net', '.io', '.tv', '.pw', '.to']
            .filter((tld) => tld !== currentTld)
            .slice(0, 4);
          for (const tld of altTlds) {
            const altUrl = `https://${brand}${tld}/`;
            addCandidate(candidates, {
              url: altUrl,
              source: 'web_mention',
              context: `Same-brand alternate TLD probe (${brand}${tld})`,
            });
            evidenceForCurrent.push({
              type: 'web_mention',
              detail: `Same-brand alternate TLD ${brand}${tld}`,
            });
          }
        }
      }

      // Record evidence (de-duplicated by type+detail for this generation).
      const seenEvidence = new Set();
      for (const item of evidenceForCurrent) {
        const key = `${item.type}|${item.detail}`;
        if (seenEvidence.has(key)) continue;
        seenEvidence.add(key);
        globalEvidence.push({ generation, ...item });
      }

      // ---- Candidate verification + selection ----------------------------
      emit('discovering_successors', `${candidates.size} candidate(s) for generation ${generation}`);
      if (candidates.size === 0) break;

      const verified = [];
      const historicalHops = []; // strong structural or multi-source evidence, currently unreachable
      const candidatesToCheck = rankCandidates([...candidates.values()], config.maxCandidatesPerGeneration);
      const activeCandidates = [];
      for (const candidate of candidatesToCheck) {
        if (Date.now() - startedAt > config.timeBudgetMs) {
          limitReached = true;
          warnings.push('Candidate verification stopped early (time budget).');
          break;
        }
        const candidateHost = registrableDomain(hostOf(candidate.url));
        if (visitedDomains.has(candidateHost)) {
          candidatesLedger.push({ url: candidate.url, generation, source: candidate.source, status: 'rejected', reason: 'domain already investigated (loop protection)' });
          continue;
        }
        activeCandidates.push(candidate);
      }

      if (activeCandidates.length > 0) {
        emit('verifying_candidates', activeCandidates.map((c) => c.url).join(', '));
      }
      const verifications = await Promise.all(
        activeCandidates.map((candidate) =>
          verifyCandidate(candidate, {
            identity: identityForNext ?? originalIdentity,
            originalUrl: currentUrl,
          })
        )
      );

      for (let i = 0; i < activeCandidates.length; i += 1) {
        const candidate = activeCandidates[i];
        const verification = verifications[i];

        const scoring = score(
          [
            ...evidenceForCurrent.filter((e) => !e.detail || e.detail.includes(hostOf(candidate.url)) || ['verified_redirect','official_migration_announcement','canonical_url','meta_refresh','search_result','web_mention','external_reference'].includes(e.type)),
            { type: 'title_similarity', similarity: verification.similarities.title },
            { type: 'content_similarity', similarity: verification.similarities.content },
          ],
          verification
        );

        globalEvidence.push({
          generation,
          type: 'verification',
          detail: `${candidate.url}: score ${scoring.score}, ${scoring.accepted ? 'accepted' : 'not accepted'}`,
        });

        const isStructural = ['verified_redirect', 'official_migration_announcement', 'canonical_url', 'meta_refresh'].includes(candidate.source);
        const isCorroboratedMention =
          candidate.source === 'web_mention' &&
          (candidate.providers?.size ?? 0) >= 2 &&
          !verification.suspect;
        const unreachable = !verification.accessible;

        candidatesLedger.push({
          url: verification.url ?? candidate.url,
          generation,
          source: candidate.source,
          status: scoring.accepted
            ? 'verified'
            : scoring.score >= config.minConfidenceToRecurse
              ? 'plausible'
              : ((isStructural || isCorroboratedMention) && unreachable ? 'historical_hop' : 'rejected'),
          score: scoring.score,
          evidence: scoring.breakdown,
          titleHint: verification.identity?.title ?? options.titleHint ?? null,
          reason:
            verification.contradictionReason ??
            (scoring.accepted ? 'evidence accepted' : ((isStructural || isCorroboratedMention) && unreachable ? 'corroborated evidence names this host; currently unreachable but worth investigating historically' : 'insufficient or contradictory evidence')),
        });

        if (
          liveRedirectTarget &&
          registrableDomain(hostOf(candidate.url)) === liveRedirectDomain &&
          !liveRedirectSuggestion
        ) {
          liveRedirectSuggestion = { url: candidate.url, score: scoring.score, evidence: scoring.breakdown };
        }

        if (!unreachable && !verification.contradicted && scoring.score >= config.minConfidenceToRecurse) {
          verified.push({ candidate, verification, scoring });
        } else if (unreachable && (isStructural || isCorroboratedMention)) {
          // The predecessor explicitly named this host (or >=2 independent public
          // sources agreed on it, e.g. GitHub + Wikipedia). Even if dead now,
          // its own archive/mentions may reveal the next hop.
          historicalHops.push({ candidate, verification, scoring });
        }
      }

      let chosen = null;
      let chosenIsHistorical = false;

      if (verified.length > 0) {
        verified.sort((a, b) => b.scoring.score - a.scoring.score);
        chosen = verified[0];
        if (verified.length > 1 && verified[0].scoring.score - verified[1].scoring.score < 10) {
          warnings.push('Multiple plausible successors found; selecting the highest-evidence candidate.');
        }
      } else if (historicalHops.length > 0) {
        // Follow the explicitly-named but currently-dead successor so we can
        // mine its historical snapshots for further migrations (Phase 6).
        const priority = ['verified_redirect', 'official_migration_announcement', 'canonical_url', 'meta_refresh'];
        historicalHops.sort((a, b) => priority.indexOf(a.candidate.source) - priority.indexOf(b.candidate.source));
        chosen = historicalHops[0];
        chosenIsHistorical = true;
      }

      if (!chosen) break;

      const chosenUrl = chosen.verification?.url ?? chosen.candidate.url;
      bestPartial = {
        url: chosenUrl,
        score: chosen.scoring.score,
        verification: chosen.verification,
        evidence: chosen.scoring.breakdown,
      };
      visitedDomains.add(registrableDomain(hostOf(chosenUrl)));
      visitedUrls.add(chosenUrl);

      const chainStatus = chosenIsHistorical
        ? 'historical_candidate'
        : (chosen.scoring.accepted && chosen.scoring.score >= config.minConfidenceVerified
            ? 'verified_successor'
            : 'historical_candidate');
      migrationChain.push({
        url: chosenUrl,
        generation: generation + 1,
        status: chainStatus,
        confidenceScore: chosen.scoring.score,
        evidence: chosen.scoring.breakdown.map((item) => `${item.type}: ${item.detail}`),
      });

      emit('investigating_generation', `${generation + 1}: ${chosenUrl}`);
      currentUrl = chosenUrl;
      currentRegistrable = registrableDomain(hostOf(currentUrl));
      generation += 1;
    }

    // If a multi-generation lineage was established through historical structural evidence
    // (e.g. zoro.to -> aniwatch.to -> hianime.to) and no live successor verified,
    // surface the last known URL before shutdown when the terminal hop itself died.
    const terminalNode = migrationChain[migrationChain.length - 1];
    if (
      migrationChain.length > 1 &&
      terminalNode &&
      terminalNode.url !== originalUrl &&
      terminalNode.suspect !== 'parked_domain' &&
      terminalNode.status === 'dead'
    ) {
      terminalNode.status = 'last_known_successor';
      warnings.push(
        `Migration chain followed to ${terminalNode.url}, which is now inactive (site permanently shut down after this address).`
      );
      return finish(
        'no_successor',
        {
          url: terminalNode.url,
          verified: false,
          isLastKnownUrl: true,
          isPermanentlyDead: true,
          confidenceScore: Math.max(bestPartial?.score ?? 0, terminalNode.confidenceScore ?? 0, 70),
          pageRecovered: false,
          recoveredPageUrl: null,
          reason: 'LAST_KNOWN_URL_BEFORE_SHUTDOWN',
          message: `Last known address before permanent shutdown: ${terminalNode.url}`,
          breakdown: bestPartial?.evidence?.length ? bestPartial.evidence : [
            {
              type: 'historical_migration_chain',
              weight: 70,
              detail: `Lineage tracked across ${migrationChain.length - 1} migration(s) to ${terminalNode.url}`,
            },
          ],
        },
        globalEvidence,
        warnings
      );
    }

    // ---- No live successor chain completed -------------------------------
    if (bestPartial && bestPartial.score >= config.minConfidenceToRecurse) {
      const status = bestPartial.score >= config.minConfidenceVerified ? 'partial' : 'no_successor';
      if (limitReached) warnings.push('Best result returned; further investigation was limited by configured budgets.');
      return finish(
        status,
        {
          url: bestPartial.url,
          verified: false,
          confidenceScore: bestPartial.score,
          pageRecovered: false,
          recoveredPageUrl: null,
          breakdown: bestPartial.evidence,
        },
        globalEvidence,
        warnings
      );
    }

    // The saved URL still sends visitors somewhere, even if that destination
    // is bot-restricted and therefore unverifiable. Report it as an unverified
    // suggestion instead of showing nothing (or an invented archive link).
    if (liveRedirectSuggestion) {
      warnings.push(
        'The saved URL still redirects to this address, but the destination could not be verified.'
      );
      return finish(
        'no_successor',
        {
          url: liveRedirectSuggestion.url,
          verified: false,
          confidenceScore: liveRedirectSuggestion.score,
          pageRecovered: false,
          recoveredPageUrl: null,
          breakdown: liveRedirectSuggestion.evidence,
        },
        globalEvidence,
        warnings
      );
    }

    return finish('no_successor', null, globalEvidence, [
      ...warnings,
      'No successor could be established with sufficient evidence. See the historical fallback snapshot instead of an invented URL.',
    ]);

    /* ---------------------------------------------------------------- */

    function finish(status, finalResult, evidence, finalWarnings, extra = {}) {
      const statusCode = Date.now() - startedAt > config.timeBudgetMs && status === 'completed'
        ? 'partial'
        : status;
      if (options._context) {
        options._context.originalIdentity = originalIdentity;
        options._context.visitedDomains = visitedDomains;
      }
      if (!options._deferTerminalEmit) {
        emitBase({
          phase: statusCode === 'completed' ? 'completed' : statusCode,
          detail: finalResult?.url ?? 'no verified successor',
          ts: Date.now(),
        });
      }
      return {
        status: statusCode,
        originalUrl,
        originalStatus: pickOriginalStatus(migrationChain.at(0)),
        wayback: { ...waybackSummary, fallbackUrl: waybackSummary.latestSnapshot },
        migrationChain,
        finalResult: finalResult
          ? { ...finalResult, verifiedAt: Date.now() }
          : null,
        candidates: candidatesLedger,
        evidence,
        warnings: finalWarnings,
        completedAt: Date.now(),
        ...extra,
      };
    }

    function classifyGeneration(health, gen) {
      if (!health.reachable) return 'dead';
      if (health.crossDomainRedirect) return 'redirected';
      if (health.suspect) return 'suspect'; // parked/200-error shell: not the real site
      if (gen === 0) return 'alive';
      return 'alive';
    }

    function pickOriginalStatus(chainEntry) {
      if (!chainEntry) return { reachable: false, httpStatus: null, reason: 'UNKNOWN', suspect: null, crossDomainRedirect: null };
      return {
        // Only an original that answered as itself counts as live. A
        // cross-domain redirect or a parked/200-error shell means the
        // original URL no longer serves the original site — the vault must
        // show 'dead' (and recovery may resurrect it), never 'active'.
        reachable: chainEntry.status === 'alive',
        httpStatus: chainEntry.httpStatus ?? null,
        reason: chainEntry.reason ?? null,
        suspect: chainEntry.suspect ?? null,
        finalUrl: chainEntry.finalUrl ?? null,
      };
    }

    function summarizeWayback(result, waybackClient) {
      const snapshots = result.snapshots ?? [];
      const latest = snapshots.at(-1) ?? null;
      return {
        available: result.available,
        snapshotCount: snapshots.length,
        latestSnapshot: latest ? waybackClient.playbackUrl(latest) : null,
        latestTimestamp: latest?.timestamp ?? null,
      };
    }
  };

  /**
   * The linear pass follows the best-evidence candidate at each generation.
   * Then bounded alternative branches are investigated too, so a strong but
   * dead/stale first choice cannot hide a newer legitimate successor.
   */
  return async function investigate(originalUrl, options = {}) {
    const startedAt = Date.now();
    const primary = await investigateLinear(originalUrl, {
      ...options,
      _startedAt: startedAt,
    });

    if (primary.status === 'completed' && primary.originalStatus?.reachable && !primary.finalResult) {
      return {
        ...primary,
        pipelineMode: 'standard-3-step',
        totalSteps: 3,
      };
    }

    const chainUrls = new Set(primary.migrationChain.map((node) => node.url));
    const alternatives = (primary.candidates ?? [])
      .filter((candidate) =>
        !chainUrls.has(candidate.url) &&
        (candidate.status === 'verified' || candidate.status === 'plausible' || candidate.status === 'historical_hop') &&
        (candidate.score >= config.minConfidenceToRecurse || candidate.status === 'historical_hop')
      )
      .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || a.generation - b.generation);

    const explored = new Set();
    let best = primary;
    let branchesRun = 0;
    for (const candidate of alternatives) {
      if (branchesRun >= (config.maxAlternativeBranches ?? 3)) break;
      if (Date.now() - startedAt >= config.timeBudgetMs) {
        best = { ...best, warnings: [...best.warnings, 'Alternative successor investigation stopped by the total time budget.'] };
        break;
      }
      const domain = registrableDomain(hostOf(candidate.url));
      if (!domain || explored.has(domain)) continue;
      explored.add(domain);
      branchesRun += 1;

      const branch = await investigateLinear(candidate.url, {
        titleHint: candidate.titleHint ?? options.titleHint,
        _startedAt: startedAt,
        _deferTerminalEmit: true,
      });
      const edgeVerified = candidate.status === 'verified' && candidate.score >= config.minConfidenceVerified;
      let branchFinal = branch.finalResult;
      const branchRootIsTerminal = branch.status === 'completed' && branch.originalStatus?.reachable && !branch.finalResult;
      if (branchRootIsTerminal && edgeVerified) {
        branchFinal = {
          url: candidate.url,
          verified: true,
          confidenceScore: candidate.score,
          pageRecovered: false,
          recoveredPageUrl: null,
          breakdown: candidate.evidence ?? [],
          verifiedAt: Date.now(),
        };
      } else if (branchFinal) {
        const edgeScore = candidate.score ?? 0;
        const branchScore = branchFinal.confidenceScore ?? 0;
        branchFinal = {
          ...branchFinal,
          verified: Boolean(edgeVerified && branchFinal.verified),
          confidenceScore: Math.min(edgeScore, branchScore),
          breakdown: [...(candidate.evidence ?? []), ...(branchFinal.breakdown ?? [])],
        };
      }

      const prefix = primary.migrationChain.filter((node) => node.generation <= candidate.generation);
      const branchChain = [
        {
          url: candidate.url,
          generation: candidate.generation + 1,
          status: edgeVerified ? 'verified_successor' : 'historical_candidate',
          confidenceScore: candidate.score,
          evidence: (candidate.evidence ?? []).map((item) => `${item.type}: ${item.detail}`),
        },
        ...(branch.migrationChain ?? []).slice(1).map((node) => ({ ...node, generation: node.generation + candidate.generation + 1 })),
      ];
      const combined = {
        ...primary,
        status: branchFinal?.verified ? 'completed' : (branchFinal ? 'partial' : primary.status),
        migrationChain: [...prefix, ...branchChain],
        finalResult: branchFinal,
        candidates: [...primary.candidates, ...(branch.candidates ?? []).map((item) => ({ ...item, generation: item.generation + candidate.generation + 1 }))],
        evidence: [...primary.evidence, ...(branch.evidence ?? []).map((item) => ({ ...item, generation: item.generation + candidate.generation + 1 }))],
        warnings: [...primary.warnings.filter((warning) => !warning.startsWith('No successor could be established')), ...branch.warnings],
      };

      const candidateDepth = candidate.generation + 1 + Math.max(0, (branch.migrationChain?.length ?? 1) - 1);
      const bestDepth = Math.max(0, (best.migrationChain?.length ?? 1) - 1);
      if (combined.finalResult && ((combined.finalResult.verified && !best.finalResult?.verified) ||
          (Boolean(combined.finalResult.verified) === Boolean(best.finalResult?.verified) && candidateDepth > bestDepth))) {
        best = combined;
      }
    }

    if (alternatives.length > branchesRun && branchesRun >= (config.maxAlternativeBranches ?? 3)) {
      best = { ...best, warnings: [...best.warnings, `Alternative investigation limit reached (${config.maxAlternativeBranches ?? 3} branches).`] };
    }

    return {
      ...best,
      pipelineMode: 'standard-3-step',
      totalSteps: 3,
    };
  };
}

/** Live redirect → announcement → canonical/meta refresh → external/search. */
function sourceToEvidenceType(source) {
  switch (source) {
    case 'verified_redirect':
      return 'verified_redirect';
    case 'official_migration_announcement':
      return 'official_migration_announcement';
    case 'canonical_url':
      return 'canonical_url';
    case 'meta_refresh':
      return 'meta_refresh';
    case 'search_result':
      return 'search_result';
    case 'web_mention':
      return 'web_mention';
    default:
      return 'external_reference';
  }
}

function addCandidate(map, candidate) {
  const key = registrableDomain(hostOf(candidate.url));
  const existing = map.get(key);
  if (!existing) {
    const providers = new Set();
    if (candidate.provider) providers.add(candidate.provider);
    map.set(key, { ...candidate, providers });
    return;
  }
  const providers = new Set(existing.providers ?? []);
  if (candidate.provider) providers.add(candidate.provider);
  // Prefer the strongest source for an already-known registrable domain.
  const priority = ['verified_redirect', 'official_migration_announcement', 'canonical_url', 'meta_refresh', 'search_result', 'web_mention', 'external_reference'];
  if (priority.indexOf(candidate.source) < priority.indexOf(existing.source)) {
    map.set(key, { ...existing, ...candidate, providers });
  } else {
    existing.providers = providers;
  }
}

function rankCandidates(list, limit) {
  const sourceScore = {
    verified_redirect: 100,
    official_migration_announcement: 90,
    meta_refresh: 80,
    canonical_url: 75,
    search_result: 60,
    web_mention: 40,
    external_reference: 20,
  };
  const scoreOf = (c) => {
    let s = sourceScore[c.source] ?? 10;
    const providerCount = c.providers?.size ?? 0;
    s += providerCount * 25;
    if (c.providers?.has('wikipedia')) s += 15;
    try {
      const p = new URL(c.url).pathname || '/';
      if (p === '/' || p.length <= 2) s += 12;
      else if (p.length > 24) s -= 12;
    } catch {}
    return s;
  };
  return [...list].sort((a, b) => scoreOf(b) - scoreOf(a)).slice(0, limit);
}

/** Latest snapshots + earliest one snapshot are the most migration-relevant. */
function pickSnapshotTargets(snapshots) {
  if (!snapshots?.length) return [];
  const redirects = snapshots.filter((s) => ['301', '302', '307', '308'].includes(String(s.statuscode)));
  const latestTwo = snapshots.slice(-2);
  const earliest = snapshots[0];
  const combined = [
    earliest,
    ...(redirects.length > 0 ? [redirects[0], redirects[redirects.length - 1]] : []),
    ...latestTwo,
  ];
  const unique = [];
  const seen = new Set();
  for (const s of combined) {
    if (s && !seen.has(s.timestamp)) {
      seen.add(s.timestamp);
      unique.push(s);
    }
  }
  return unique.slice(0, 5);
}

/** Extracts original redirected URL from a Wayback playback / snapshot response. */
function extractArchivedRedirect(archived) {
  if (!archived) return null;
  const destinations = [];
  if (archived.finalUrl) destinations.push(archived.finalUrl);
  if (Array.isArray(archived.chain)) {
    for (let i = archived.chain.length - 1; i >= 0; i -= 1) {
      if (archived.chain[i]?.location) destinations.push(archived.chain[i].location);
    }
  }
  for (const dest of destinations) {
    const match = String(dest).match(/^https?:\/\/web\.archive\.org\/web\/\d+(?:[a-z_]+)?\/(https?:\/\/.+)$/i);
    if (match) {
      try {
        return new URL(match[1]).href;
      } catch {}
    }
    try {
      const parsed = new URL(String(dest));
      if (!/(?:^|\.)archive\.org$/i.test(parsed.hostname)) {
        return parsed.href;
      }
    } catch {}
  }
  return null;
}

/** Archived CDX originals are raw historical URLs — validate + normalize. */
function normalizeArchivedUrl(original) {
  try {
    return new URL(original).href;
  } catch {
    return original;
  }
}

const PLACEHOLDER_ARCHIVE_TITLE_PATTERN =
  /^(?:(?:website|site|page|domain|account)\s+(?:is\s+)?(?:no longer available|currently unavailable|unavailable|suspended|expired|for sale|not found|under construction)|(?:404|403|410|500|502|503)\b|(?:page|site) not found|just a moment|attention required|redirecting|loading|access denied)/i;

function isErrorOrPlaceholderTitle(title) {
  return PLACEHOLDER_ARCHIVE_TITLE_PATTERN.test(String(title || '').trim());
}
