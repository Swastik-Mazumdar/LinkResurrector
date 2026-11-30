#!/usr/bin/env node
/**
 * Builds valid Chrome CRX3 packed extensions (`Cr24` v3) signed with `key.pem`.
 *
 * Usage:
 *   node scripts/pack-crx3.mjs [distDir] [keyPem] [outCrx]
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.resolve(process.argv[2] || path.join(rootDir, 'dist'));
const keyPemPath = path.resolve(process.argv[3] || path.join(rootDir, 'key.pem'));
const outCrxPath = path.resolve(process.argv[4] || path.join(rootDir, 'LinkResurrector-v1.0.1.crx'));
const latestAliasPath = path.join(rootDir, 'LinkResurrector.crx');

function encodeVarint(n) {
  const bytes = [];
  let value = n >>> 0;
  while (value >= 0x80) {
    bytes.push((value & 0x7f) | 0x80);
    value >>>= 7;
  }
  bytes.push(value);
  return Buffer.from(bytes);
}

function encodeBytesField(fieldNumber, data) {
  const tag = encodeVarint((fieldNumber << 3) | 2);
  const len = encodeVarint(data.length);
  return Buffer.concat([tag, len, data]);
}

function buildZipBuffer(dir) {
  const tempZip = path.join(rootDir, `.tmp-crx3-${process.pid}.zip`);
  try {
    if (process.platform === 'win32') {
      execFileSync('powershell', [
        '-NoProfile',
        '-Command',
        `Compress-Archive -Path "${dir}\\*" -DestinationPath "${tempZip}" -Force`,
      ], { stdio: 'inherit' });
    } else {
      execFileSync('zip', ['-qr', tempZip, '.'], { cwd: dir, stdio: 'inherit' });
    }
    return fs.readFileSync(tempZip);
  } finally {
    try { fs.unlinkSync(tempZip); } catch {}
  }
}

export function buildCrx3Buffer(zipBuffer, privateKeyPem) {
  const privateKey = crypto.createPrivateKey(privateKeyPem);
  const publicKeyDer = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });

  // CRX ID is the first 16 bytes of SHA-256(publicKeyDer)
  const fullHash = crypto.createHash('sha256').update(publicKeyDer).digest();
  const crxId = fullHash.subarray(0, 16);
  const extId = [...fullHash.toString('hex').slice(0, 32)]
    .map((c) => String.fromCharCode('a'.charCodeAt(0) + parseInt(c, 16)))
    .join('');

  // SignedData { bytes crx_id = 1; }
  const signedHeaderData = encodeBytesField(1, crxId);

  // Prefix: "CRX3 SignedData\x00" + uint32LE(signedHeaderData.length)
  const prefix = Buffer.from('CRX3 SignedData\x00', 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32LE(signedHeaderData.length, 0);

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(prefix);
  signer.update(lenBuf);
  signer.update(signedHeaderData);
  signer.update(zipBuffer);
  const signature = signer.sign(privateKey);

  // AsymmetricKeyProof { bytes public_key = 1; bytes signature = 2; }
  const keyProof = Buffer.concat([
    encodeBytesField(1, publicKeyDer),
    encodeBytesField(2, signature),
  ]);

  // CrxFileHeader { repeated AsymmetricKeyProof sha256_with_rsa = 2; bytes signed_header_data = 10000; }
  const crxHeader = Buffer.concat([
    encodeBytesField(2, keyProof),
    encodeBytesField(10000, signedHeaderData),
  ]);

  const magicAndMeta = Buffer.alloc(12);
  magicAndMeta.write('Cr24', 0, 'ascii');
  magicAndMeta.writeUInt32LE(3, 4); // CRX3
  magicAndMeta.writeUInt32LE(crxHeader.length, 8);

  return {
    extId,
    buffer: Buffer.concat([magicAndMeta, crxHeader, zipBuffer]),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!fs.existsSync(distDir)) {
    throw new Error(`dist directory not found at ${distDir}. Run "npm run build" first.`);
  }
  if (!fs.existsSync(keyPemPath)) {
    throw new Error(`Private key not found at ${keyPemPath}.`);
  }
  const pem = fs.readFileSync(keyPemPath, 'utf8');
  const zipBuf = buildZipBuffer(distDir);
  const { extId, buffer } = buildCrx3Buffer(zipBuf, pem);
  fs.writeFileSync(outCrxPath, buffer);
  fs.writeFileSync(latestAliasPath, buffer);
  console.log(`Packed CRX3 successfully:`);
  console.log(`  Output:       ${outCrxPath}`);
  console.log(`  Latest Alias: ${latestAliasPath}`);
  console.log(`  Extension ID: ${extId}`);
  console.log(`  Size:         ${buffer.length} bytes (CRX v3)`);
}
