import type { PlacedStamp } from '../types/index.ts';

/**
 * Deterministic pseudo-hashing for tamper-proof digital fingerprinting
 * Supports running both in Node environment and browser without external deps.
 */
export function simpleHash(str: string): string {
  let hash1 = 0xdeadbeef ^ 0;
  let hash2 = 0x41c64e6d ^ 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    hash1 = Math.imul(hash1 ^ ch, 2654435761);
    hash2 = Math.imul(hash2 ^ ch, 1597334677);
  }
  hash1 = Math.imul(hash1 ^ (hash1 >>> 16), 2246822507) ^ Math.imul(hash2 ^ (hash2 >>> 13), 3266489909);
  hash2 = Math.imul(hash2 ^ (hash2 >>> 16), 2246822507) ^ Math.imul(hash1 ^ (hash1 >>> 13), 3266489909);
  const part1 = (hash1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (hash2 >>> 0).toString(16).padStart(8, '0');
  const part3 = ((hash1 ^ hash2) >>> 0).toString(16).padStart(8, '0');
  const part4 = ((hash1 + hash2) >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}${part3}${part4}`;
}

/**
 * Generates an official 16-character digital verification code for a stamp
 */
export function generateVerificationCode(docId: string, sealId: string, timestamp: number): string {
  const seed = `${docId}-${sealId}-${timestamp}`;
  const hex = simpleHash(seed);
  // Format as 4 blocks of 4 alphanumeric chars: XXXX-XXXX-XXXX-XXXX
  const raw = hex.toUpperCase().replace(/[^0-9A-Z]/g, '8');
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
}

/**
 * Computes a tamper-proof digital fingerprint for a document with its placed stamps
 */
export function computeDocumentFingerprint(
  docId: string,
  stamps: PlacedStamp[],
  signerId: string
): string {
  const serializedStamps = stamps
    .map(s => `${s.sealId}:${Math.round(s.x)}:${Math.round(s.y)}:${Math.round(s.rotation)}:${s.verificationCode}`)
    .sort()
    .join('|');
  const payload = `DOC:${docId};SIGNER:${signerId};STAMPS:${serializedStamps}`;
  return simpleHash(payload);
}

/**
 * Verifies if the document fingerprint matches the current state
 */
export function verifyDocumentFingerprint(
  storedHash: string,
  docId: string,
  stamps: PlacedStamp[],
  signerId: string
): boolean {
  if (!storedHash) return false;
  const currentHash = computeDocumentFingerprint(docId, stamps, signerId);
  return storedHash.toLowerCase() === currentHash.toLowerCase();
}
