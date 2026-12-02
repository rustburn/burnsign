import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHUNK_RELOAD_STORAGE_KEY,
  clearChunkReloadFlag,
  getTodayDateKey,
  isChunkOrDynamicImportError,
  loadWithRetry,
} from './lazyWithRetry.ts';
import {
  normalizeAuditRecord,
  normalizeDocumentRecord,
  normalizePlacedStamp,
  normalizeSealRecord,
  normalizeUserRecord,
  safeJsonParseArray,
} from './dataNormalization.ts';

test('loadWithRetry retries transient dynamic import failures and resolves on success', async () => {
  let calls = 0;
  const delays: number[] = [];
  const mod = await loadWithRetry(
    async () => {
      calls += 1;
      if (calls < 3) {
        throw new TypeError('Failed to fetch dynamically imported module /assets/Tab.js');
      }
      return { ok: true };
    },
    'DocumentListView',
    {
      maxRetries: 2,
      retryDelayMs: 50,
      sleep: async (ms) => {
        delays.push(ms);
      },
    }
  );

  assert.deepEqual(mod, { ok: true });
  assert.equal(calls, 3);
  assert.deepEqual(delays, [50, 100]);
});

test('loadWithRetry detects chunk/MIME errors and reloads at most once per day unless flag is cleared', async () => {
  assert.equal(
    isChunkOrDynamicImportError(
      new TypeError("'text/html' is not a valid JavaScript MIME type")
    ),
    true
  );
  assert.equal(
    isChunkOrDynamicImportError(new TypeError('Failed to fetch dynamically imported module: https://x/a.js')),
    true
  );
  assert.equal(isChunkOrDynamicImportError(new Error('ChunkLoadError: Loading chunk 12 failed')), true);
  assert.equal(isChunkOrDynamicImportError(new Error('Some unrelated syntax bug')), false);

  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
  let reloadCount = 0;
  const dayOneTs = new Date(2026, 4, 15, 10, 0, 0).getTime();
  const dayTwoTs = new Date(2026, 4, 16, 9, 0, 0).getTime();

  // First failure today: triggers one reload and records today's date in sessionStorage
  await assert.rejects(
    loadWithRetry(
      async () => {
        throw new TypeError("'text/html' is not a valid JavaScript MIME type");
      },
      'DocumentListView',
      {
        maxRetries: 1,
        retryDelayMs: 10,
        sleep: async () => {},
        allowPageReloadOnChunkError: true,
        onAttemptReload: () => {
          reloadCount += 1;
        },
        now: () => dayOneTs,
        storage: mockStorage,
      }
    ),
    /is not a valid JavaScript MIME type/
  );
  assert.equal(reloadCount, 1);
  assert.equal(store.get(CHUNK_RELOAD_STORAGE_KEY), getTodayDateKey(dayOneTs));

  // Second failure on the same day: must NOT reload again (falls through to ErrorBoundary)
  await assert.rejects(
    loadWithRetry(
      async () => {
        throw new TypeError('Failed to fetch dynamically imported module');
      },
      'DocumentListView',
      {
        maxRetries: 1,
        retryDelayMs: 10,
        sleep: async () => {},
        allowPageReloadOnChunkError: true,
        onAttemptReload: () => {
          reloadCount += 1;
        },
        now: () => dayOneTs + 60_000,
        storage: mockStorage,
      }
    ),
    /Failed to fetch dynamically imported module/
  );
  assert.equal(reloadCount, 1);

  // Clearing the reload flag (as 「重新加载此模块」 does) allows reload again
  clearChunkReloadFlag(mockStorage);
  assert.equal(store.get(CHUNK_RELOAD_STORAGE_KEY), undefined);

  await assert.rejects(
    loadWithRetry(
      async () => {
        throw new Error('ChunkLoadError: Loading chunk 9 failed');
      },
      'DocumentListView',
      {
        maxRetries: 0,
        sleep: async () => {},
        allowPageReloadOnChunkError: true,
        onAttemptReload: () => {
          reloadCount += 1;
        },
        now: () => dayOneTs + 120_000,
        storage: mockStorage,
      }
    )
  );
  assert.equal(reloadCount, 2);

  // Next calendar day: allowed to auto-reload once again
  await assert.rejects(
    loadWithRetry(
      async () => {
        throw new TypeError('Failed to fetch dynamically imported module');
      },
      'SealManagementView',
      {
        maxRetries: 0,
        sleep: async () => {},
        allowPageReloadOnChunkError: true,
        onAttemptReload: () => {
          reloadCount += 1;
        },
        now: () => dayTwoTs,
        storage: mockStorage,
      }
    )
  );
  assert.equal(reloadCount, 3);
  assert.equal(store.get(CHUNK_RELOAD_STORAGE_KEY), getTodayDateKey(dayTwoTs));
});

test('entity normalizers protect against missing arrays/fields from partial Firestore records', () => {
  const partialUser = normalizeUserRecord({
    id: 'user-cloud-1',
    name: '李梅',
    // username, role, status, authorizedSealIds omitted intentionally
  });
  assert.ok(partialUser);
  assert.equal(partialUser.username, '李梅');
  assert.equal(partialUser.role, 'signer');
  assert.equal(partialUser.status, 'active');
  assert.deepEqual(partialUser.authorizedSealIds, []);

  const partialSeal = normalizeSealRecord({
    id: 'seal-cloud-1',
    name: '财务章',
    // authorizedUserIds, imageUrl, defaultWidth/Height, usageCount omitted
  });
  assert.ok(partialSeal);
  assert.deepEqual(partialSeal.authorizedUserIds, []);
  assert.equal(partialSeal.imageUrl, '');
  assert.equal(partialSeal.status, 'active');
  assert.equal(partialSeal.usageCount, 0);

  const partialDoc = normalizeDocumentRecord({
    id: 'doc-cloud-1',
    // title, docNumber, category, content, stamps omitted
  });
  assert.ok(partialDoc);
  assert.equal(partialDoc.title, '未命名合同文档');
  assert.equal(partialDoc.docNumber, 'doc-cloud-1');
  assert.equal(partialDoc.category, '业务合同');
  assert.deepEqual(partialDoc.stamps, []);

  const partialStamp = normalizePlacedStamp({
    sealId: 'seal-1',
    x: Number.NaN,
    y: undefined,
  });
  assert.ok(partialStamp);
  assert.equal(partialStamp.x, 120);
  assert.equal(partialStamp.y, 120);
  assert.equal(partialStamp.pageNumber, 1);

  const partialAudit = normalizeAuditRecord({
    id: 'audit-1',
  });
  assert.ok(partialAudit);
  assert.equal(partialAudit.docTitle, '系统记录');
});

test('safeJsonParseArray falls back cleanly on corrupt JSON or non-array values', () => {
  const fallback = [{ id: 'f1' }];
  assert.deepEqual(safeJsonParseArray('not-valid-json{', fallback), fallback);
  assert.deepEqual(safeJsonParseArray('null', fallback), fallback);
  assert.deepEqual(safeJsonParseArray('{"not":"an array"}', fallback), fallback);
  const parsed = safeJsonParseArray(
    JSON.stringify([{ id: 'u1', name: '张三' }, null, { noId: true }]),
    [],
    normalizeUserRecord
  );
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, 'u1');
  assert.deepEqual(parsed[0].authorizedSealIds, []);
});
