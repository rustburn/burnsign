import test from 'node:test';
import assert from 'node:assert/strict';
import {
  simpleHash,
  generateVerificationCode,
  computeDocumentFingerprint,
  verifyDocumentFingerprint,
} from './auditVerification.ts';
import type { PlacedStamp } from '../types/index.ts';

test('simpleHash produces deterministic 32-character hex output', () => {
  const hash1 = simpleHash('contract-1001');
  const hash2 = simpleHash('contract-1001');
  const hash3 = simpleHash('contract-1002');

  assert.equal(hash1, hash2);
  assert.equal(hash1.length, 32);
  assert.notEqual(hash1, hash3);
});

test('generateVerificationCode produces formatted 16-char code with hyphens', () => {
  const code = generateVerificationCode('doc-1', 'seal-1', 1700000000);
  assert.match(code, /^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
});

test('computeDocumentFingerprint changes if stamp position changes', () => {
  const stampA: PlacedStamp = {
    id: 'p1',
    sealId: 's1',
    sealName: '公章',
    sealType: 'company',
    imageUrl: '',
    x: 100,
    y: 200,
    width: 150,
    height: 150,
    rotation: 0,
    opacity: 0.9,
    pageNumber: 1,
    placedByUserId: 'u1',
    placedByUserName: '张总',
    placedAt: '2026-11-09',
    verificationCode: 'AAAA-BBBB-CCCC-DDDD',
  };

  const stampModified: PlacedStamp = {
    ...stampA,
    x: 250, // shifted
  };

  const fpOriginal = computeDocumentFingerprint('doc-1', [stampA], 'u1');
  const fpModified = computeDocumentFingerprint('doc-1', [stampModified], 'u1');

  assert.notEqual(fpOriginal, fpModified);
  assert.equal(verifyDocumentFingerprint(fpOriginal, 'doc-1', [stampA], 'u1'), true);
  assert.equal(verifyDocumentFingerprint(fpOriginal, 'doc-1', [stampModified], 'u1'), false);
});
