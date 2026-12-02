/**
 * Evidence ranking + confidence engine (Phase 10).
 *
 * Explainable heuristic scoring (0–100, NOT probabilities). Correlated evidence
 * is de-duplicated (one weight per evidence TYPE, keeping the strongest
 * instance).
 *
 * `verified_successor` (>= 80/100 by default) requires BOTH:
 *   1. Identity similarity (title/description/brand match) or verified structural
 *      authority (live redirect / migration announcement / canonical / meta refresh), AND
 *   2. Independent corroboration (`ACCESSIBLE_DESTINATION_BONUS` on non-contradicted
 *      HTML destination, or search/mention corroboration with strong identity).
 */

import { hostOf } from '../util/url.js';

const WEIGHTS = {
  verified_redirect: 60,
  official_migration_announcement: 45,
  canonical_url: 18,
  meta_refresh: 20,
  title_similarity: 30,
  content_similarity: 20,
  search_result: 12,
  web_mention: 10,
  ai_hypothesis: 15,
  external_reference: 6,
};

const STRUCTURAL_TYPES = new Set([
  'verified_redirect',
  'official_migration_announcement',
  'canonical_url',
  'meta_refresh',
]);

/** Bonus when a structurally-evidenced destination passed independent checks. */
const ACCESSIBLE_DESTINATION_BONUS = 20;
/** Weight granted to search evidence when identity matches strongly. */
const SEARCH_CORROBORATED_WEIGHT = 52;

export function createConfidenceEngine({ config, logger }) {
  /**
   * @param {Array<{ type: string, weight?: number, similarity?: number, detail?: string }>} evidenceItems
   * @param {object} verification result of candidateVerifier
   * @returns {{ score: number, breakdown: Array, accepted: boolean,
   *            reasons: string[], contradictions: string[] }}
   */
  return function score(evidenceItems, verification) {
    const breakdown = [];
    const contradictions = [];

    // De-duplicate correlated evidence by type (keep strongest first).
    const byType = new Map();
    for (const item of evidenceItems) {
      const existing = byType.get(item.type);
      if (!existing || (item.weight ?? 0) > (existing.weight ?? 0)) {
        byType.set(item.type, item);
      }
    }

    let scoreValue = 0;
    for (const [type, item] of byType) {
      let weight = item.weight ?? WEIGHTS[type] ?? 0;
      let detail = item.detail ?? '';

      if (type === 'title_similarity') {
        weight = Math.round(WEIGHTS.title_similarity * Math.min(1, item.similarity ?? 0));
        detail = `title similarity ${(item.similarity ?? 0).toFixed(2)}`;
        if ((item.similarity ?? 0) <= 0.3) weight = 0;
      }
      if (type === 'content_similarity') {
        weight = Math.round(WEIGHTS.content_similarity * Math.min(1, item.similarity ?? 0));
        detail = `content similarity ${(item.similarity ?? 0).toFixed(2)}`;
        if ((item.similarity ?? 0) <= 0.2) weight = 0;
      }
      if (weight <= 0) continue;

      scoreValue += weight;
      breakdown.push({ type, weight, detail });
    }

    // Contradictions from independent verification.
    if (verification.contradicted && verification.contradictionReason) {
      contradictions.push(verification.contradictionReason);
      if (verification.suspect === 'parked_domain') scoreValue -= 25;
      else scoreValue -= 15;
    }
    // Live site still claiming the predecessor's identity via canonical →
    // impersonation/copied-site risk.
    if (verification.canonicalContinues) {
      contradictions.push('candidate canonical still points to the original domain');
      scoreValue -= 20;
    }

    // Structural classification.
    const structural = [...byType.keys()].filter((type) => STRUCTURAL_TYPES.has(type));
    const hasStructural = structural.length > 0;
    const titleSim = byType.get('title_similarity')?.similarity ?? 0;
    const contentSim = byType.get('content_similarity')?.similarity ?? 0;
    // "Strong identity" means the title clearly matches AND (when the
    // original identity was rich enough to compare content) the content
    // matches too. A title-only hint identity is "sparse" — content
    // similarity is then meaningless rather than contradicting.
    const hasStrongIdentity =
      titleSim >= 0.5 &&
      (verification.identitySparse ? true : contentSim >= 0.3);
    const mentionOnly = byType.has('web_mention') && structural.length === 0;
    const aiOnly = byType.has('ai_hypothesis') && structural.length === 0;
    const searchOnly =
      (byType.has('search_result') || mentionOnly || aiOnly) && structural.length === 0;

    // Accessible-destination bonus: a structural signal is stronger when the
    // destination independently passed accessibility + identity checks.
    const destinationVerified =
      hasStructural &&
      verification.accessible &&
      !verification.contradicted &&
      !verification.canonicalContinues;
    if (destinationVerified) {
      scoreValue += ACCESSIBLE_DESTINATION_BONUS;
      breakdown.push({
        type: 'destination_verification_bonus',
        weight: ACCESSIBLE_DESTINATION_BONUS,
        detail: 'destination independently verified as accessible and non-contradicted',
      });
    }

    const reasons = [];
    if (hasStructural) {
      reasons.push(`structural migration evidence: ${structural.join(', ')}`);
    } else if (searchOnly && hasStrongIdentity) {
      // Discovery (search API or public web mentions) corroborated by strong
      // identity — grant the corroborated weight instead of the bare weight.
      const bareIndex = breakdown.findIndex(
        (item) => item.type === 'search_result' || item.type === 'web_mention' || item.type === 'ai_hypothesis'
      );
      const bareType = breakdown[bareIndex]?.type || 'search_result';
      const boost = SEARCH_CORROBORATED_WEIGHT - (WEIGHTS[bareType] ?? WEIGHTS.search_result);
      if (bareIndex !== -1) breakdown[bareIndex].weight += boost;
      scoreValue += boost;
      reasons.push('discovery corroborated by strong identity match');
    } else if (searchOnly) {
      contradictions.push(
        aiOnly
          ? 'AI suggestion without structural corroboration or matching identity'
          : mentionOnly
            ? 'mention-only evidence without structural corroboration'
            : 'search-only evidence without structural corroboration'
      );
      scoreValue = Math.min(scoreValue, 55);
    }

    const verifiedRedirectItem = byType.get('verified_redirect');
    const isArchivedRedirect = Boolean(
      verifiedRedirectItem?.detail && /^Wayback snapshot/i.test(verifiedRedirectItem.detail)
    );
    const isCleanRoot = (() => {
      try {
        const u = new URL(verification.url || '');
        return (u.pathname === '/' || u.pathname === '') && !u.search;
      } catch {
        return false;
      }
    })();
    const isPermanentRootRedirect = Boolean(verifiedRedirectItem?.permanent) && isCleanRoot;
    const redirectOnly =
      structural.length === 1 &&
      structural[0] === 'verified_redirect' &&
      !isArchivedRedirect &&
      !isPermanentRootRedirect &&
      !byType.has('search_result') &&
      !byType.has('web_mention') &&
      !byType.has('external_reference');
    const lacksIdentityMatch = Boolean(verification.hasOriginalTitle) && !verification.restricted && titleSim < 0.15 && contentSim < 0.1;

    if (redirectOnly && lacksIdentityMatch) {
      contradictions.push('live redirect lacks identity match with original site');
      scoreValue = Math.min(scoreValue, config.minConfidenceVerified - 15);
    }

    scoreValue = Math.max(0, Math.min(100, scoreValue));

    const accepted =
      !verification.contradicted &&
      !(redirectOnly && lacksIdentityMatch) &&
      scoreValue >= config.minConfidenceVerified &&
      (hasStructural || (searchOnly && hasStrongIdentity));

    if (!accepted && scoreValue >= config.minConfidenceVerified) {
      reasons.push('score met threshold but verification evidence was insufficient');
      scoreValue = Math.min(scoreValue, config.minConfidenceVerified - 5);
    }

    logger?.debug?.('candidate scored', {
      host: hostOf(verification.url),
      score: scoreValue,
      accepted,
      contradictions,
    });

    return { score: scoreValue, breakdown, accepted, reasons, contradictions };
  };
}
