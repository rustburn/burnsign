import type { Seal } from '../types/index.ts';

export const PENDING_SEAL_SYNC_KEY = 'signcraft_pending_seal_sync_v1';
export const MAX_SEAL_IMAGE_CHARS = 750_000;

export interface PendingSealSyncState {
  upserts: Record<string, Seal>;
  deletes: string[];
}

export function sanitizeSealForFirestore(seal: Seal): Seal {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(seal)) {
    if (value !== undefined) {
      sanitized[key] = value;
    }
  }
  if (!Array.isArray(sanitized.authorizedUserIds)) {
    sanitized.authorizedUserIds = [];
  }
  if (typeof sanitized.usageCount !== 'number' || Number.isNaN(sanitized.usageCount)) {
    sanitized.usageCount = 0;
  }
  if (!sanitized.status) {
    sanitized.status = 'active';
  }
  return sanitized as unknown as Seal;
}

export function isSealImageSizeSafe(imageUrl: string, maxChars: number = MAX_SEAL_IMAGE_CHARS): boolean {
  return typeof imageUrl === 'string' && imageUrl.length <= maxChars;
}

export function sealMatchesCloud(localSeal: Seal, cloudSeal: Seal): boolean {
  const localAuth = [...(localSeal.authorizedUserIds || [])].sort().join(',');
  const cloudAuth = [...(cloudSeal.authorizedUserIds || [])].sort().join(',');
  return (
    localSeal.id === cloudSeal.id &&
    localSeal.name === cloudSeal.name &&
    localSeal.type === cloudSeal.type &&
    localSeal.imageUrl === cloudSeal.imageUrl &&
    localSeal.securityCode === cloudSeal.securityCode &&
    localSeal.ownerOrg === cloudSeal.ownerOrg &&
    Boolean(localSeal.isTransparent) === Boolean(cloudSeal.isTransparent) &&
    Number(localSeal.defaultWidth) === Number(cloudSeal.defaultWidth) &&
    Number(localSeal.defaultHeight) === Number(cloudSeal.defaultHeight) &&
    Number(localSeal.usageCount || 0) === Number(cloudSeal.usageCount || 0) &&
    (localSeal.status || 'active') === (cloudSeal.status || 'active') &&
    localAuth === cloudAuth
  );
}

export function reconcilePendingSealSyncWithCloud(
  cloudSeals: Seal[],
  pending: PendingSealSyncState
): PendingSealSyncState {
  const cloudById = new Map(cloudSeals.map((s) => [s.id, sanitizeSealForFirestore(s)]));
  const nextUpserts: Record<string, Seal> = {};

  for (const [id, pendingSeal] of Object.entries(pending.upserts || {})) {
    const cloudSeal = cloudById.get(id);
    if (!cloudSeal || !sealMatchesCloud(pendingSeal, cloudSeal)) {
      nextUpserts[id] = sanitizeSealForFirestore(pendingSeal);
    }
  }

  const nextDeletes = (pending.deletes || []).filter((id) => cloudById.has(id));
  return {
    upserts: nextUpserts,
    deletes: nextDeletes,
  };
}

export function mergeCloudAndLocalSeals(
  cloudSeals: Seal[],
  localSeals: Seal[] = [],
  pending: PendingSealSyncState = { upserts: {}, deletes: [] }
): Seal[] {
  const deletedSet = new Set(pending.deletes || []);
  const pendingUpserts = pending.upserts || {};
  const cloudIds = new Set<string>();
  const mergedCloud: Seal[] = [];

  for (const rawCloudSeal of cloudSeals) {
    if (deletedSet.has(rawCloudSeal.id)) continue;
    cloudIds.add(rawCloudSeal.id);
    const pendingOverride = pendingUpserts[rawCloudSeal.id];
    if (pendingOverride) {
      mergedCloud.push(sanitizeSealForFirestore(pendingOverride));
    } else {
      mergedCloud.push(sanitizeSealForFirestore(rawCloudSeal));
    }
  }

  const pendingNewSeals: Seal[] = [];
  for (const [id, pendingSeal] of Object.entries(pendingUpserts)) {
    if (!deletedSet.has(id) && !cloudIds.has(id)) {
      pendingNewSeals.push(sanitizeSealForFirestore(pendingSeal));
    }
  }

  // Keep order of local new seals if present in localSeals
  if (pendingNewSeals.length > 1 && localSeals.length > 0) {
    const localOrder = new Map(localSeals.map((s, idx) => [s.id, idx]));
    pendingNewSeals.sort((a, b) => (localOrder.get(a.id) ?? 9999) - (localOrder.get(b.id) ?? 9999));
  }

  return [...pendingNewSeals, ...mergedCloud];
}

export function getPendingSealSyncIds(state: PendingSealSyncState): string[] {
  return Array.from(new Set([...Object.keys(state.upserts || {}), ...(state.deletes || [])]));
}

export function buildSealDiffPatch(
  previous: Seal | undefined,
  next: Seal
): Record<string, unknown> {
  const cleanNext = sanitizeSealForFirestore(next);
  if (!previous) {
    return cleanNext as unknown as Record<string, unknown>;
  }
  const cleanPrev = sanitizeSealForFirestore(previous);
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(cleanNext)) {
    const prevVal = (cleanPrev as unknown as Record<string, unknown>)[key];
    if (Array.isArray(value) && Array.isArray(prevVal)) {
      if (value.length !== prevVal.length || value.some((v, idx) => v !== prevVal[idx])) {
        patch[key] = value;
      }
    } else if (value !== prevVal) {
      patch[key] = value;
    }
  }
  return Object.keys(patch).length > 0 ? patch : { status: cleanNext.status };
}
