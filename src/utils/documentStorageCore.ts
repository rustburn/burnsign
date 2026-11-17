import type { DocumentItem, PlacedStamp, Seal } from '../types/index.ts';

export const FIRESTORE_INLINE_BASE64_LIMIT = 350_000;
export const FIRESTORE_CHUNK_SIZE = 350_000;
export const MAX_COMPACT_CONTENT_CHARS = 80_000;
export const MAX_INLINE_STAMP_IMAGE_CHARS = 24_000;

export interface DocumentChunkRecord {
  docId: string;
  index: number;
  data: string;
}

/**
 * Splits a base64 string into fixed-size chunks safely below Firestore's 1 MiB document limit.
 */
export function chunkBase64String(
  base64: string,
  chunkSize: number = FIRESTORE_CHUNK_SIZE
): string[] {
  if (!base64) return [];
  if (chunkSize <= 0) {
    throw new Error('chunkSize must be positive');
  }
  const chunks: string[] = [];
  for (let i = 0; i < base64.length; i += chunkSize) {
    chunks.push(base64.slice(i, i + chunkSize));
  }
  return chunks;
}

/**
 * Reassembles ordered or unordered chunk records back into the exact original base64 string.
 */
export function reassembleBase64Chunks(
  chunks: Array<{ index: number; data: string }>
): string {
  if (!chunks || chunks.length === 0) return '';
  return [...chunks]
    .sort((a, b) => a.index - b.index)
    .map((c) => c.data || '')
    .join('');
}

/**
 * Removes undefined properties recursively/top-level so Firestore setDoc never rejects on undefined values.
 */
export function stripUndefinedFields<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Compacts fallback HTML content when a binary file is attached, stripping inline base64 data URIs
 * so Firestore document metadata and localStorage stay tiny (< 100 KB).
 */
export function compactFallbackHtml(html: string, maxChars: number = MAX_COMPACT_CONTENT_CHARS): string {
  if (!html) return '';
  // Replace inline base64 data URLs inside fallback HTML (native binary holds the real images)
  let compact = html.replace(/src=["']data:image\/[^"']+["']/gi, 'data-omitted-inline-img="true"');
  if (compact.length > maxChars) {
    compact = compact.slice(0, maxChars);
  }
  return compact;
}

/**
 * Strips heavy duplicate base64 imageUrl payloads (> 24KB) from sealId-backed stamps
 * before writing /documents/{docId} so multi-page 骑缝章 never exceed Firestore's 1 MiB limit.
 */
export function dehydrateStampsForStorage(stamps: PlacedStamp[] = []): PlacedStamp[] {
  return stamps.map((s) => {
    const cleaned = stripUndefinedFields(s as unknown as Record<string, unknown>) as unknown as PlacedStamp;
    if (
      !cleaned.isSignature &&
      cleaned.sealId &&
      typeof cleaned.imageUrl === 'string' &&
      cleaned.imageUrl.length > MAX_INLINE_STAMP_IMAGE_CHARS
    ) {
      return { ...cleaned, imageUrl: '' };
    }
    return cleaned;
  });
}

/**
 * Restores dehydrated stamp imageUrl fields from the canonical seals catalog.
 */
export function rehydrateStampsWithSeals(
  stamps: PlacedStamp[] = [],
  seals: Seal[] = []
): PlacedStamp[] {
  if (!stamps || stamps.length === 0) return stamps;
  const sealMap = new Map<string, string>();
  for (const seal of seals) {
    if (seal.id && seal.imageUrl) {
      sealMap.set(seal.id, seal.imageUrl);
    }
  }
  return stamps.map((s) => {
    if (s.imageUrl) return s;
    const restored = sealMap.get(s.sealId);
    return restored ? { ...s, imageUrl: restored } : s;
  });
}

/**
 * Builds a minimal Firestore merge patch for stamp/status updates so moving or placing stamps
 * never re-writes document HTML content or binary file chunks.
 */
export function prepareStampMetadataPatch(
  stamps: PlacedStamp[],
  status: DocumentItem['status'],
  auditHash: string,
  updatedAt: string = new Date().toISOString().slice(0, 10)
): Record<string, unknown> {
  return stripUndefinedFields({
    stamps: dehydrateStampsForStorage(stamps || []),
    status,
    auditHash: auditHash || '',
    updatedAt,
  });
}

/**
 * Prepares a DocumentItem for persistence across Firestore, Subcollection Chunks, and localStorage.
 * - localStorageDoc omits rawFileBase64 completely so localStorage never hits 5MB QuotaExceededError.
 * - firestoreDoc offloads rawFileBase64 > 350KB into chunks so setDoc never hits Firestore's 1 MiB limit.
 * - Large stamp imageUrls (> 24KB) backed by sealId are dehydrated to '' and restored from /seals.
 */
export function prepareDocumentForPersistence(
  docItem: DocumentItem,
  inlineLimit: number = FIRESTORE_INLINE_BASE64_LIMIT,
  chunkSize: number = FIRESTORE_CHUNK_SIZE
): {
  firestoreDoc: Record<string, unknown>;
  localStorageDoc: DocumentItem;
  chunks: DocumentChunkRecord[];
} {
  const rawBase64 = docItem.rawFileBase64 || '';
  const hasBinary = rawBase64.length > 0;
  const needsChunking = rawBase64.length > inlineLimit;

  const compactContent = hasBinary
    ? compactFallbackHtml(docItem.content)
    : docItem.content && docItem.content.length > 250_000
      ? compactFallbackHtml(docItem.content, 250_000)
      : docItem.content;

  const compactStamps = dehydrateStampsForStorage(docItem.stamps || []);

  const chunks: DocumentChunkRecord[] = needsChunking
    ? chunkBase64String(rawBase64, chunkSize).map((data, index) => ({
        docId: docItem.id,
        index,
        data,
      }))
    : [];

  const localStorageDoc: DocumentItem = {
    ...docItem,
    content: compactContent,
    stamps: compactStamps,
    rawFileBase64: undefined,
    hasExternalBinary: hasBinary ? true : docItem.hasExternalBinary,
    binaryChunkCount: needsChunking ? chunks.length : (docItem.binaryChunkCount || 0),
  };

  const firestoreRaw: Record<string, unknown> = {
    ...docItem,
    content: compactContent,
    stamps: compactStamps,
    hasExternalBinary: needsChunking ? true : false,
    binaryChunkCount: needsChunking ? chunks.length : 0,
  };

  if (needsChunking) {
    delete firestoreRaw.rawFileBase64;
  } else if (!hasBinary) {
    delete firestoreRaw.rawFileBase64;
  }

  return {
    firestoreDoc: stripUndefinedFields(firestoreRaw),
    localStorageDoc,
    chunks,
  };
}

export const PENDING_DOC_SYNC_KEY = 'signcraft_pending_doc_sync_v1';

export interface DirtyDocStampPatch {
  stamps: PlacedStamp[];
  status: DocumentItem['status'];
  auditHash: string;
  updatedAt: string;
}

export interface PendingDocSyncState {
  upsertIds: string[];
  dirtyStampsByDocId: Record<string, DirtyDocStampPatch>;
  deletes: string[];
}

export function buildDocStampsSignature(
  stamps: PlacedStamp[] = [],
  status: DocumentItem['status'] = 'pending',
  auditHash: string = ''
): string {
  const normalizedStamps = (stamps || []).map((s) =>
    [
      s.id,
      s.sealId,
      Math.round((s.x || 0) * 100) / 100,
      Math.round((s.y || 0) * 100) / 100,
      Math.round((s.width || 0) * 100) / 100,
      Math.round((s.height || 0) * 100) / 100,
      Math.round((s.rotation || 0) * 100) / 100,
      Math.round((s.opacity ?? 1) * 1000) / 1000,
      s.pageNumber || 1,
      s.dateStampText || '',
      s.pagingGroupId || '',
    ].join(':')
  );
  return `${status}|${auditHash || ''}|${normalizedStamps.join(';')}`;
}

export function reconcilePendingDocSyncWithCloud(
  cloudDocs: DocumentItem[],
  pending: PendingDocSyncState,
  activeInFlightIds?: ReadonlySet<string>
): PendingDocSyncState {
  const cloudById = new Map(cloudDocs.map((d) => [d.id, d]));

  const nextUpsertIds = (pending.upsertIds || []).filter((id) => {
    if (activeInFlightIds?.has(id)) return true;
    return !cloudById.has(id);
  });

  const nextDirtyStamps: Record<string, DirtyDocStampPatch> = {};
  for (const [docId, patch] of Object.entries(pending.dirtyStampsByDocId || {})) {
    const cloudDoc = cloudById.get(docId);
    if (!cloudDoc) {
      // Document not in cloud yet (or being uploaded offline) — keep dirty patch
      nextDirtyStamps[docId] = patch;
      continue;
    }
    const cloudSig = buildDocStampsSignature(
      cloudDoc.stamps || [],
      cloudDoc.status,
      cloudDoc.auditHash || ''
    );
    const patchSig = buildDocStampsSignature(patch.stamps, patch.status, patch.auditHash);
    if (cloudSig !== patchSig) {
      nextDirtyStamps[docId] = patch;
    }
  }

  const nextDeletes = (pending.deletes || []).filter((id) => cloudById.has(id));

  return {
    upsertIds: Array.from(new Set(nextUpsertIds)),
    dirtyStampsByDocId: nextDirtyStamps,
    deletes: Array.from(new Set(nextDeletes)),
  };
}

export function getPendingDocSyncIds(state: PendingDocSyncState): string[] {
  return Array.from(
    new Set([
      ...(state.upsertIds || []),
      ...Object.keys(state.dirtyStampsByDocId || {}),
      ...(state.deletes || []),
    ])
  );
}

/**
 * Merges incoming Firestore snapshot documents with current client state.
 * - Preserves newly uploaded/in-flight/pending documents until Firestore echoes them back.
 * - Preserves local unsynced/dirty stamp patches over stale cloud snapshots.
 * - Filters out documents currently being deleted or pending deletion.
 * - Preserves already-hydrated rawFileBase64 in memory if the cloud metadata document offloaded binary chunks.
 */
export function mergeCloudAndLocalDocuments(
  cloudDocs: DocumentItem[],
  prevDocs: DocumentItem[],
  pendingDocIds: ReadonlySet<string>,
  deletingDocIds: ReadonlySet<string>,
  dirtyStampsByDocId?: Record<string, DirtyDocStampPatch>
): DocumentItem[] {
  const prevById = new Map<string, DocumentItem>();
  for (const d of prevDocs) {
    prevById.set(d.id, d);
  }

  const cloudIds = new Set<string>();
  const mergedCloud: DocumentItem[] = [];

  for (const cd of cloudDocs) {
    if (deletingDocIds.has(cd.id)) continue;
    cloudIds.add(cd.id);
    const existing = prevById.get(cd.id);
    const dirtyPatch = dirtyStampsByDocId?.[cd.id];
    const sourceStamps = dirtyPatch ? dirtyPatch.stamps : (cd.stamps || []);

    const existingStampImgById = new Map<string, string>();
    if (existing?.stamps) {
      for (const es of existing.stamps) {
        if (es.id && es.imageUrl) existingStampImgById.set(es.id, es.imageUrl);
        if (es.sealId && es.imageUrl) existingStampImgById.set(`seal:${es.sealId}`, es.imageUrl);
      }
    }
    const hydratedStamps = sourceStamps.map((cs) => {
      if (cs.imageUrl) return cs;
      const fallbackUrl =
        existingStampImgById.get(cs.id) || existingStampImgById.get(`seal:${cs.sealId}`);
      return fallbackUrl ? { ...cs, imageUrl: fallbackUrl } : cs;
    });
    mergedCloud.push({
      ...cd,
      stamps: hydratedStamps,
      status: dirtyPatch ? dirtyPatch.status : cd.status,
      auditHash: dirtyPatch ? dirtyPatch.auditHash : cd.auditHash,
      updatedAt: dirtyPatch ? dirtyPatch.updatedAt : cd.updatedAt,
      rawFileBase64: cd.rawFileBase64 || existing?.rawFileBase64,
      hasExternalBinary: cd.hasExternalBinary ?? existing?.hasExternalBinary,
      binaryChunkCount: cd.binaryChunkCount ?? existing?.binaryChunkCount,
    });
  }

  // Keep newly created local docs that are still uploading chunks or haven't arrived in snapshot yet
  const pendingLocal: DocumentItem[] = [];
  for (const pd of prevDocs) {
    if (!cloudIds.has(pd.id) && !deletingDocIds.has(pd.id) && pendingDocIds.has(pd.id)) {
      const dirtyPatch = dirtyStampsByDocId?.[pd.id];
      if (dirtyPatch) {
        pendingLocal.push({
          ...pd,
          stamps: dirtyPatch.stamps,
          status: dirtyPatch.status,
          auditHash: dirtyPatch.auditHash,
          updatedAt: dirtyPatch.updatedAt,
        });
      } else {
        pendingLocal.push(pd);
      }
    }
  }

  return [...pendingLocal, ...mergedCloud];
}

/**
 * Resolves the active document ID without overriding user selection or newly uploaded documents.
 */
export function resolveActiveDocId(
  currentDocId: string,
  docs: DocumentItem[],
  preferredDefaultId?: string
): string {
  if (!docs || docs.length === 0) return currentDocId;
  if (currentDocId && docs.some((d) => d.id === currentDocId)) {
    return currentDocId;
  }
  if (preferredDefaultId && docs.some((d) => d.id === preferredDefaultId)) {
    return preferredDefaultId;
  }
  return docs[0].id;
}
