import type {
  AuditRecord,
  DocumentItem,
  PlacedStamp,
  Seal,
  User,
} from '../types/index.ts';
import { arrayBufferToBase64 } from './binaryUtils.ts';
import {
  loadBinaryFromIndexedDB,
  saveBinaryToIndexedDB,
  deleteBinaryFromIndexedDB,
} from './idbCache.ts';
import { dehydrateStampsForStorage } from './documentStorageCore.ts';

export interface BootstrapPayload {
  users: User[];
  seals: Seal[];
  documents: DocumentItem[];
  auditRecords: AuditRecord[];
  storage?: {
    engine: 'sqlite';
    dbPath: string;
    documentsDir: string;
    sealsDir: string;
  };
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const text = await resp.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!resp.ok) {
    const errMsg =
      parsed && typeof parsed === 'object' && 'message' in parsed
        ? String((parsed as { message?: unknown }).message)
        : parsed && typeof parsed === 'object' && 'error' in parsed
          ? String((parsed as { error?: unknown }).error)
          : `HTTP ${resp.status}`;
    throw new Error(errMsg);
  }
  return parsed as T;
}

export async function fetchBootstrapData(): Promise<BootstrapPayload> {
  return requestJson<BootstrapPayload>('/api/db/bootstrap', { method: 'GET' });
}

export async function fetchUsersDirectory(): Promise<User[]> {
  const res = await requestJson<{ users: User[] }>('/api/db/users', { method: 'GET' });
  return res.users || [];
}

export async function apiLogin(
  account: string,
  password: string
): Promise<{ ok: true; user: User } | { ok: false; reason?: string; message: string }> {
  const resp = await fetch('/api/db/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account, password }),
  });
  const data = (await resp.json().catch(() => null)) as
    | { ok?: boolean; user?: User; reason?: string; message?: string }
    | null;

  if (!resp.ok || !data?.ok || !data.user) {
    return {
      ok: false,
      reason: data?.reason,
      message: data?.message || '账号或密码错误，请核对后重试',
    };
  }
  return { ok: true, user: data.user };
}

export async function apiChangeOwnPassword(params: {
  userId: string;
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<{ valid: true } | { valid: false; error: string }> {
  const resp = await fetch('/api/db/auth/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = (await resp.json().catch(() => null)) as
    | { valid?: boolean; error?: string; message?: string }
    | null;
  if (!resp.ok || !data?.valid) {
    return {
      valid: false,
      error: data?.error || data?.message || '密码修改失败',
    };
  }
  return { valid: true };
}

export async function apiUpsertUser(user: User & { password?: string }): Promise<User> {
  const res = await requestJson<{ user: User }>(`/api/db/users/${encodeURIComponent(user.id)}`, {
    method: 'PUT',
    body: JSON.stringify(user),
  });
  return res.user;
}

export async function apiResetUserPassword(
  userId: string,
  newPassword: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const resp = await fetch(`/api/db/users/${encodeURIComponent(userId)}/reset-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ newPassword }),
  });
  const data = (await resp.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
  if (!resp.ok || !data?.ok) {
    return { ok: false, error: data?.error || '重置密码失败' };
  }
  return { ok: true };
}

export async function apiDeleteUser(userId: string): Promise<void> {
  await requestJson<{ ok: boolean }>(`/api/db/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  });
}

export async function apiUpsertSeal(seal: Seal): Promise<Seal> {
  const res = await requestJson<{ seal: Seal }>(`/api/db/seals/${encodeURIComponent(seal.id)}`, {
    method: 'PUT',
    body: JSON.stringify(seal),
  });
  return res.seal;
}

export async function apiDeleteSeal(sealId: string): Promise<void> {
  await requestJson<{ ok: boolean }>(`/api/db/seals/${encodeURIComponent(sealId)}`, {
    method: 'DELETE',
  });
}

export async function apiSaveDocument(docItem: DocumentItem): Promise<DocumentItem> {
  if (docItem.rawFileBase64) {
    await saveBinaryToIndexedDB(docItem.id, docItem.rawFileBase64).catch(() => undefined);
  }
  const res = await requestJson<{ document: DocumentItem }>(
    `/api/db/documents/${encodeURIComponent(docInputId(docItem))}`,
    {
      method: 'PUT',
      body: JSON.stringify(docItem),
    }
  );
  return res.document;
}

function docInputId(docItem: DocumentItem): string {
  return docItem.id;
}

export async function apiUpdateDocumentStamps(
  docId: string,
  stamps: PlacedStamp[],
  status: DocumentItem['status'],
  auditHash: string
): Promise<DocumentItem> {
  const res = await requestJson<{ document: DocumentItem }>(
    `/api/db/documents/${encodeURIComponent(docId)}/stamps`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        stamps: dehydrateStampsForStorage(stamps),
        status,
        auditHash,
        updatedAt: new Date().toISOString().slice(0, 10),
      }),
    }
  );
  return res.document;
}

export async function apiDeleteDocument(docId: string): Promise<void> {
  await deleteBinaryFromIndexedDB(docId).catch(() => undefined);
  await requestJson<{ ok: boolean }>(`/api/db/documents/${encodeURIComponent(docId)}`, {
    method: 'DELETE',
  });
}

export async function apiCreateAuditRecord(
  record: AuditRecord
): Promise<AuditRecord> {
  const res = await requestJson<{ auditRecord: AuditRecord }>('/api/db/audit-records', {
    method: 'POST',
    body: JSON.stringify(record),
  });
  return res.auditRecord;
}

/**
 * Hydrates a document's raw binary as base64 from IndexedDB cache or the Express folder endpoint (/api/files/documents/...).
 */
export async function hydrateDocumentBinaryFromServer(
  docItem: Pick<DocumentItem, 'id' | 'fileUrl' | 'storedFileName'>
): Promise<string | null> {
  const cached = await loadBinaryFromIndexedDB(docItem.id).catch(() => null);
  if (cached) return cached;

  const targetUrl =
    docItem.fileUrl ||
    (docItem.storedFileName ? `/api/files/documents/${docItem.storedFileName}` : '');
  if (!targetUrl) return null;

  const resp = await fetch(targetUrl);
  if (!resp.ok) return null;
  const buf = await resp.arrayBuffer();
  if (!buf || buf.byteLength === 0) return null;

  const base64 = arrayBufferToBase64(buf);
  await saveBinaryToIndexedDB(docItem.id, base64).catch(() => undefined);
  return base64;
}
