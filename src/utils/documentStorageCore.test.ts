import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chunkBase64String,
  reassembleBase64Chunks,
  stripUndefinedFields,
  compactFallbackHtml,
  prepareDocumentForPersistence,
  mergeCloudAndLocalDocuments,
  resolveActiveDocId,
} from './documentStorageCore';
import type { DocumentItem } from '../types/index';

function makeDoc(overrides: Partial<DocumentItem> = {}): DocumentItem {
  return {
    id: 'doc-test-1',
    title: '测试合同.docx',
    docNumber: 'CONTRACT-001',
    category: '采购合同',
    status: 'pending',
    createdAt: '2026-11-10',
    updatedAt: '2026-11-10',
    createdBy: '张建国',
    fileType: 'docx',
    fileName: '测试合同.docx',
    pageCount: 3,
    content: '<p>正文内容</p>',
    stamps: [],
    ...overrides,
  };
}

test('chunkBase64String and reassembleBase64Chunks handle >1.2MB payloads cleanly including out-of-order chunks', () => {
  const largeBase64 = 'ABCD1234'.repeat(160_000); // 1,280,000 chars (> 1 MiB)
  const chunks = chunkBase64String(largeBase64, 350_000);
  assert.equal(chunks.length, 4);
  assert.equal(chunks[0].length, 350_000);
  assert.equal(chunks[3].length, 230_000);

  const shuffled = [
    { index: 2, data: chunks[2] },
    { index: 0, data: chunks[0] },
    { index: 3, data: chunks[3] },
    { index: 1, data: chunks[1] },
  ];
  assert.equal(reassembleBase64Chunks(shuffled), largeBase64);
  assert.equal(chunkBase64String('').length, 0);
  assert.throws(() => chunkBase64String('abc', 0));
});

test('stripUndefinedFields removes undefined keys while keeping false, zero, and empty string', () => {
  const cleaned = stripUndefinedFields({
    a: undefined,
    b: false,
    c: 0,
    d: '',
    e: 'ok',
  });
  assert.deepEqual(cleaned, { b: false, c: 0, d: '', e: 'ok' });
  assert.equal('a' in cleaned, false);
});

test('compactFallbackHtml removes inline base64 data images and enforces max length', () => {
  const html =
    '<p>Hello</p><img src="data:image/png;base64,' +
    'A'.repeat(100_000) +
    '" alt="pic"/><p>Tail</p>';
  const compacted = compactFallbackHtml(html, 500);
  assert.equal(compacted.includes('data:image/png'), false);
  assert.equal(compacted.includes('data-omitted-inline-img="true"'), true);
  assert.ok(compacted.length <= 500);
});

test('prepareDocumentForPersistence offloads >350KB binary to chunks and strips rawFileBase64 from localStorageDoc', () => {
  const bigBase64 = 'X'.repeat(900_000);
  const doc = makeDoc({
    id: 'doc-large-upload',
    content: '<p>合同</p><img src="data:image/jpeg;base64,' + 'Z'.repeat(200_000) + '"/>',
    rawFileBase64: bigBase64,
  });

  const { firestoreDoc, localStorageDoc, chunks } = prepareDocumentForPersistence(doc);

  // localStorageDoc must never include rawFileBase64
  assert.equal(localStorageDoc.rawFileBase64, undefined);
  assert.equal(localStorageDoc.hasExternalBinary, true);
  assert.equal(localStorageDoc.binaryChunkCount, 3);
  assert.equal((localStorageDoc.content || '').includes('data:image/jpeg'), false);

  // firestoreDoc must omit inline rawFileBase64 when chunked
  assert.equal('rawFileBase64' in firestoreDoc, false);
  assert.equal(firestoreDoc.hasExternalBinary, true);
  assert.equal(firestoreDoc.binaryChunkCount, 3);
  assert.equal(chunks.length, 3);
  assert.equal(reassembleBase64Chunks(chunks), bigBase64);
});

test('prepareDocumentForPersistence keeps small binaries inline in Firestore while still omitting them from localStorage', () => {
  const smallBase64 = 'SGVsbG8=';
  const doc = makeDoc({ id: 'doc-small', rawFileBase64: smallBase64 });

  const { firestoreDoc, localStorageDoc, chunks } = prepareDocumentForPersistence(doc);
  assert.equal(chunks.length, 0);
  assert.equal(firestoreDoc.rawFileBase64, smallBase64);
  assert.equal(firestoreDoc.hasExternalBinary, false);
  assert.equal(localStorageDoc.rawFileBase64, undefined);
  assert.equal(localStorageDoc.hasExternalBinary, true);
});

test('mergeCloudAndLocalDocuments keeps pending uploads, excludes deleting docs, and retains hydrated rawFileBase64', () => {
  const hydratedBinary = 'Y'.repeat(500_000);
  const prevDocs: DocumentItem[] = [
    makeDoc({ id: 'doc-pending', title: '刚上传未回执.docx', rawFileBase64: 'PENDING_BIN' }),
    makeDoc({ id: 'doc-cloud-1', title: '已存在.docx', rawFileBase64: hydratedBinary, hasExternalBinary: true, binaryChunkCount: 2 }),
    makeDoc({ id: 'doc-deleting', title: '待删除.docx' }),
  ];

  const cloudDocs: DocumentItem[] = [
    makeDoc({ id: 'doc-cloud-1', title: '已存在.docx', hasExternalBinary: true, binaryChunkCount: 2 }),
    makeDoc({ id: 'doc-deleting', title: '待删除.docx' }),
    makeDoc({ id: 'doc-cloud-2', title: '云端新文档.docx' }),
  ];

  const merged = mergeCloudAndLocalDocuments(
    cloudDocs,
    prevDocs,
    new Set(['doc-pending']),
    new Set(['doc-deleting'])
  );

  const ids = merged.map((d) => d.id);
  assert.deepEqual(ids, ['doc-pending', 'doc-cloud-1', 'doc-cloud-2']);
  assert.equal(merged.find((d) => d.id === 'doc-cloud-1')?.rawFileBase64, hydratedBinary);
  assert.equal(merged.find((d) => d.id === 'doc-pending')?.rawFileBase64, 'PENDING_BIN');
});

test('resolveActiveDocId preserves existing or newly uploaded active document and falls back gracefully', () => {
  const docs = [
    makeDoc({ id: 'doc-uploaded' }),
    makeDoc({ id: 'doc-benyun' }),
  ];

  // Must NEVER override current selection to preferredDefaultId
  assert.equal(resolveActiveDocId('doc-uploaded', docs, 'doc-benyun'), 'doc-uploaded');

  // If currentDocId is empty or missing from docs, fall back to preferredDefaultId then docs[0]
  assert.equal(resolveActiveDocId('', docs, 'doc-benyun'), 'doc-benyun');
  assert.equal(resolveActiveDocId('doc-removed', docs, 'doc-benyun'), 'doc-benyun');
  assert.equal(resolveActiveDocId('doc-removed', docs, 'non-existent'), 'doc-uploaded');
});

test('prepareDocumentForPersistence dehydrates >24KB seal-backed stamp images and rehydrateStampsWithSeals restores them', async () => {
  const { rehydrateStampsWithSeals } = await import('./documentStorageCore');
  const heavySealPng = 'data:image/png;base64,' + 'A'.repeat(450_000);
  const slices = [0, 1, 2].map((i) => ({
    id: `paging-p${i + 1}`,
    sealId: 'seal-uploaded-big',
    sealName: '奔云',
    sealType: 'company' as const,
    imageUrl: heavySealPng,
    x: 740,
    y: 400 + i * 1140,
    width: 52,
    height: 155,
    rotation: 0,
    opacity: 0.95,
    pageNumber: i + 1,
    placedByUserId: 'user-admin',
    placedByUserName: '张建国',
    placedAt: '2026-11-16',
    verificationCode: `QF-${i}`,
    pagingGroupId: 'paging-1',
    pagingEdge: 'right' as const,
    pagingSliceIndex: i,
    pagingSliceTotal: 3,
    pagingSliceStartRatio: i / 3,
    pagingSliceEndRatio: (i + 1) / 3,
  }));

  const doc = makeDoc({ stamps: slices });
  const { firestoreDoc, localStorageDoc } = prepareDocumentForPersistence(doc);
  const serializedLen = JSON.stringify(firestoreDoc).length;
  assert.ok(serializedLen < 10_000, `Expected < 10KB, got ${serializedLen}`);
  assert.equal((localStorageDoc.stamps || [])[0].imageUrl, '');

  const restored = rehydrateStampsWithSeals(localStorageDoc.stamps, [
    {
      id: 'seal-uploaded-big',
      name: '奔云',
      type: 'company',
      imageUrl: heavySealPng,
      securityCode: '1101',
      ownerOrg: '奔云',
      isTransparent: true,
      defaultWidth: 155,
      defaultHeight: 155,
      authorizedUserIds: ['user-admin'],
      createdBy: 'user-admin',
      createdAt: '2026-01-01',
      usageCount: 0,
      status: 'active',
    },
  ]);
  assert.equal(restored.length, 3);
  assert.equal(restored[0].imageUrl, heavySealPng);
  assert.equal(restored[2].imageUrl, heavySealPng);
});

test('prepareStampMetadataPatch excludes heavy content/binary fields and dehydrates seal images', async () => {
  const { prepareStampMetadataPatch } = await import('./documentStorageCore');
  const heavySealPng = 'data:image/png;base64,' + 'B'.repeat(50_000);
  const patch = prepareStampMetadataPatch(
    [
      {
        id: 'stamp-1',
        sealId: 'seal-1',
        sealName: '公章',
        sealType: 'company',
        imageUrl: heavySealPng,
        x: 120,
        y: 340,
        width: 150,
        height: 150,
        rotation: 0,
        opacity: 0.95,
        pageNumber: 2,
        placedByUserId: 'u1',
        placedByUserName: '张建国',
        placedAt: '2026-11-17',
        verificationCode: 'V-1',
      },
    ],
    'pending',
    'hash-abc',
    '2026-11-17'
  );

  assert.equal('content' in patch, false);
  assert.equal('rawFileBase64' in patch, false);
  assert.equal(patch.status, 'pending');
  assert.equal(patch.auditHash, 'hash-abc');
  assert.equal(patch.updatedAt, '2026-11-17');
  assert.equal((patch.stamps as Array<{ imageUrl: string }>)[0].imageUrl, '');
});

test('reconcilePendingDocSyncWithCloud and mergeCloudAndLocalDocuments preserve pending uploads, dirty stamps, and pending deletes', async () => {
  const {
    reconcilePendingDocSyncWithCloud,
    mergeCloudAndLocalDocuments,
    getPendingDocSyncIds,
    buildDocStampsSignature,
  } = await import('./documentStorageCore');

  const localStamp = {
    id: 'stamp-new',
    sealId: 'seal-1',
    sealName: '企业公章',
    sealType: 'company' as const,
    imageUrl: 'data:image/png;base64,STAMPIMG',
    x: 210,
    y: 480,
    width: 155,
    height: 155,
    rotation: 0,
    opacity: 0.95,
    pageNumber: 2,
    placedByUserId: 'user-admin',
    placedByUserName: '黄微',
    placedAt: '2026-11-17',
    verificationCode: 'V-999',
  };

  const pendingState = {
    upsertIds: ['doc-local-new', 'doc-already-uploaded'],
    dirtyStampsByDocId: {
      'doc-cloud-dirty': {
        stamps: [localStamp],
        status: 'signed' as const,
        auditHash: 'hash-local-signed',
        updatedAt: '2026-11-17',
      },
      'doc-cloud-synced': {
        stamps: [localStamp],
        status: 'signed' as const,
        auditHash: 'hash-synced',
        updatedAt: '2026-11-17',
      },
    },
    deletes: ['doc-still-cloud', 'doc-gone-from-cloud'],
  };

  const cloudDocs: DocumentItem[] = [
    makeDoc({ id: 'doc-already-uploaded', title: '已落地云端.pdf' }),
    makeDoc({ id: 'doc-cloud-dirty', status: 'pending', stamps: [], auditHash: '' }),
    makeDoc({
      id: 'doc-cloud-synced',
      status: 'signed',
      stamps: [{ ...localStamp, imageUrl: '' }],
      auditHash: 'hash-synced',
    }),
    makeDoc({ id: 'doc-still-cloud', title: '等待删除.pdf' }),
  ];

  const reconciled = reconcilePendingDocSyncWithCloud(cloudDocs, pendingState);
  assert.deepEqual(reconciled.upsertIds, ['doc-local-new']);
  assert.equal('doc-cloud-dirty' in reconciled.dirtyStampsByDocId, true);
  assert.equal('doc-cloud-synced' in reconciled.dirtyStampsByDocId, false);
  assert.deepEqual(reconciled.deletes, ['doc-still-cloud']);
  assert.deepEqual(getPendingDocSyncIds(reconciled).sort(), [
    'doc-cloud-dirty',
    'doc-local-new',
    'doc-still-cloud',
  ]);

  const prevDocs: DocumentItem[] = [
    makeDoc({ id: 'doc-local-new', title: '离线上传的合同.pdf' }),
    makeDoc({ id: 'doc-cloud-dirty', status: 'signed', stamps: [localStamp], auditHash: 'hash-local-signed' }),
    makeDoc({ id: 'doc-already-uploaded', title: '已落地云端.pdf' }),
  ];

  const merged = mergeCloudAndLocalDocuments(
    cloudDocs,
    prevDocs,
    new Set(reconciled.upsertIds),
    new Set(reconciled.deletes),
    reconciled.dirtyStampsByDocId
  );

  assert.deepEqual(
    merged.map((d) => d.id),
    ['doc-local-new', 'doc-already-uploaded', 'doc-cloud-dirty', 'doc-cloud-synced']
  );

  const dirtyMerged = merged.find((d) => d.id === 'doc-cloud-dirty')!;
  assert.equal(dirtyMerged.status, 'signed');
  assert.equal(dirtyMerged.stamps.length, 1);
  assert.equal(dirtyMerged.stamps[0].id, 'stamp-new');
  assert.equal(
    buildDocStampsSignature(dirtyMerged.stamps, dirtyMerged.status, dirtyMerged.auditHash),
    buildDocStampsSignature([localStamp], 'signed', 'hash-local-signed')
  );
});

test('prepareDocumentForPersistence compacts oversized non-binary HTML below Firestore 1MB safety threshold', () => {
  const hugeHtml = '<p>正文</p><img src="data:image/png;base64,' + 'A'.repeat(400_000) + '"/>';
  const doc = makeDoc({ id: 'doc-huge-html', content: hugeHtml, rawFileBase64: undefined });
  const { firestoreDoc } = prepareDocumentForPersistence(doc);
  assert.ok(String(firestoreDoc.content).length <= 250_000);
  assert.equal(String(firestoreDoc.content).includes('data:image/png'), false);
});


