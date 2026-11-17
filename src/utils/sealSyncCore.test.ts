import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeSealForFirestore,
  isSealImageSizeSafe,
  sealMatchesCloud,
  reconcilePendingSealSyncWithCloud,
  mergeCloudAndLocalSeals,
  getPendingSealSyncIds,
  buildSealDiffPatch,
  type PendingSealSyncState,
} from './sealSyncCore';
import type { Seal } from '../types/index';

function makeSeal(overrides: Partial<Seal> = {}): Seal {
  return {
    id: 'seal-1',
    name: '企业公章',
    type: 'company',
    imageUrl: 'data:image/png;base64,AAA',
    securityCode: '1101010001',
    ownerOrg: '测试科技公司',
    isTransparent: true,
    defaultWidth: 155,
    defaultHeight: 155,
    authorizedUserIds: ['user-admin', 'user-signer-1'],
    createdBy: 'user-admin',
    createdAt: '2026-11-17',
    usageCount: 3,
    status: 'active',
    ...overrides,
  };
}

test('sanitizeSealForFirestore removes undefined fields and normalizes defaults', () => {
  const dirty = {
    ...makeSeal(),
    extraUndefined: undefined,
    authorizedUserIds: undefined,
    usageCount: undefined,
    status: undefined,
  } as unknown as Seal;

  const clean = sanitizeSealForFirestore(dirty);
  assert.equal('extraUndefined' in (clean as unknown as Record<string, unknown>), false);
  assert.deepEqual(clean.authorizedUserIds, []);
  assert.equal(clean.usageCount, 0);
  assert.equal(clean.status, 'active');
});

test('reconcilePendingSealSyncWithCloud clears synced upserts/deletes and keeps unsynced items', () => {
  const syncedSeal = makeSeal({ id: 'seal-synced', usageCount: 5 });
  const unsyncedNewSeal = makeSeal({ id: 'seal-local-new', name: '财务新章' });
  const staleEditedSeal = makeSeal({ id: 'seal-edited', status: 'suspended', authorizedUserIds: ['user-admin'] });

  const pending: PendingSealSyncState = {
    upserts: {
      'seal-synced': syncedSeal,
      'seal-local-new': unsyncedNewSeal,
      'seal-edited': staleEditedSeal,
    },
    deletes: ['seal-still-in-cloud', 'seal-already-deleted'],
  };

  const cloudSeals: Seal[] = [
    // matches syncedSeal (even with different authorizedUserIds ordering)
    makeSeal({ id: 'seal-synced', usageCount: 5, authorizedUserIds: ['user-signer-1', 'user-admin'] }),
    // cloud still has active status while local toggled suspended
    makeSeal({ id: 'seal-edited', status: 'active', authorizedUserIds: ['user-admin'] }),
    makeSeal({ id: 'seal-still-in-cloud' }),
  ];

  const reconciled = reconcilePendingSealSyncWithCloud(cloudSeals, pending);
  assert.equal('seal-synced' in reconciled.upserts, false);
  assert.equal('seal-local-new' in reconciled.upserts, true);
  assert.equal('seal-edited' in reconciled.upserts, true);
  assert.deepEqual(reconciled.deletes, ['seal-still-in-cloud']);
  assert.deepEqual(getPendingSealSyncIds(reconciled).sort(), [
    'seal-edited',
    'seal-local-new',
    'seal-still-in-cloud',
  ]);
});

test('mergeCloudAndLocalSeals preserves pending new seals and overrides stale cloud versions while filtering pending deletes', () => {
  const newSeal = makeSeal({ id: 'seal-new', name: '新增合同章' });
  const editedSeal = makeSeal({ id: 'seal-cloud-1', status: 'suspended', usageCount: 9 });

  const pending: PendingSealSyncState = {
    upserts: {
      'seal-new': newSeal,
      'seal-cloud-1': editedSeal,
    },
    deletes: ['seal-cloud-deleted'],
  };

  const cloudSeals: Seal[] = [
    makeSeal({ id: 'seal-cloud-1', status: 'active', usageCount: 8 }),
    makeSeal({ id: 'seal-cloud-deleted', name: '应隐藏' }),
    makeSeal({ id: 'seal-cloud-2', name: '其他设备上传的章' }),
  ];

  const merged = mergeCloudAndLocalSeals(cloudSeals, [newSeal], pending);
  assert.deepEqual(
    merged.map((s) => s.id),
    ['seal-new', 'seal-cloud-1', 'seal-cloud-2']
  );
  assert.equal(merged.find((s) => s.id === 'seal-cloud-1')?.status, 'suspended');
  assert.equal(merged.find((s) => s.id === 'seal-cloud-1')?.usageCount, 9);
  assert.equal(sealMatchesCloud(newSeal, merged[0]), true);
});

test('isSealImageSizeSafe enforces Firestore payload safety margin', () => {
  assert.equal(isSealImageSizeSafe('data:image/png;base64,' + 'A'.repeat(100_000)), true);
  assert.equal(isSealImageSizeSafe('data:image/png;base64,' + 'A'.repeat(800_000)), false);
});

test('buildSealDiffPatch omits unchanged heavy imageUrl on status or permission updates', () => {
  const prev = makeSeal({ imageUrl: 'data:image/png;base64,' + 'X'.repeat(50_000) });
  const next = { ...prev, status: 'suspended' as const, authorizedUserIds: ['user-admin'] };
  const patch = buildSealDiffPatch(prev, next);

  assert.equal('imageUrl' in patch, false);
  assert.equal(patch.status, 'suspended');
  assert.deepEqual(patch.authorizedUserIds, ['user-admin']);
});
