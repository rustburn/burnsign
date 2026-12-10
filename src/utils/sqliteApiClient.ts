import type {
  AuditRecord,
  Company,
  CompanyStatus,
  CompanyWithAdmins,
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
  currentUser?: User;
  company?: Company;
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

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

let unauthorizedHandler: (() => void) | null = null;

export function setOnUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

function notifyUnauthorizedIfNeeded(status: number, url: string): void {
  if (
    status === 401 &&
    unauthorizedHandler &&
    !url.includes('/api/db/auth/login') &&
    !url.includes('/api/db/auth/me')
  ) {
    unauthorizedHandler();
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    credentials: 'same-origin',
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
    notifyUnauthorizedIfNeeded(resp.status, url);
    const errMsg =
      parsed && typeof parsed === 'object' && 'message' in parsed
        ? String((parsed as { message?: unknown }).message)
        : parsed && typeof parsed === 'object' && 'error' in parsed
          ? String((parsed as { error?: unknown }).error)
          : `HTTP ${resp.status}`;
    const errCode =
      parsed && typeof parsed === 'object' && 'error' in parsed
        ? String((parsed as { error?: unknown }).error)
        : undefined;
    throw new ApiError(errMsg, resp.status, errCode);
  }
  return parsed as T;
}

export async function apiGetCurrentSession(): Promise<
  { ok: true; user: User; company: Company } | { ok: false }
> {
  try {
    const resp = await fetch('/api/db/auth/me', {
      method: 'GET',
      credentials: 'same-origin',
    });
    if (!resp.ok) {
      return { ok: false };
    }
    const data = (await resp.json().catch(() => null)) as
      | { ok?: boolean; user?: User; company?: Company }
      | null;
    if (!data?.ok || !data.user || !data.company) {
      return { ok: false };
    }
    return { ok: true, user: data.user, company: data.company };
  } catch {
    return { ok: false };
  }
}

export async function apiLogout(): Promise<void> {
  try {
    await fetch('/api/db/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
    });
  } catch {
    // Best-effort server logout
  }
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
): Promise<
  | { ok: true; user: User; company?: Company }
  | { ok: false; reason?: string; message: string }
> {
  const resp = await fetch('/api/db/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ account, password }),
  });
  const data = (await resp.json().catch(() => null)) as
    | { ok?: boolean; user?: User; company?: Company; reason?: string; message?: string }
    | null;

  if (!resp.ok || !data?.ok || !data.user) {
    return {
      ok: false,
      reason: data?.reason,
      message: data?.message || '账号或密码错误，请核对后重试',
    };
  }
  return { ok: true, user: data.user, company: data.company };
}

export async function apiChangeOwnPassword(params: {
  userId?: string;
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<{ valid: true } | { valid: false; error: string }> {
  const resp = await fetch('/api/db/auth/change-password', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  notifyUnauthorizedIfNeeded(resp.status, '/api/db/auth/change-password');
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

// -------------------- Platform Admin: Company Management --------------------

export async function apiListCompanies(): Promise<CompanyWithAdmins[]> {
  const res = await requestJson<{ companies: CompanyWithAdmins[] }>('/api/db/companies', {
    method: 'GET',
  });
  return res.companies || [];
}

export async function apiCreateCompany(
  name: string
): Promise<{ ok: true; company: Company } | { ok: false; error: string }> {
  try {
    const res = await requestJson<{ ok: boolean; company: Company }>('/api/db/companies', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    return { ok: true, company: res.company };
  } catch (err) {
    return { ok: false, error: (err as Error).message || '新建公司失败' };
  }
}

export async function apiUpdateCompanyStatus(
  companyId: string,
  status: CompanyStatus
): Promise<{ ok: true; company: Company } | { ok: false; error: string }> {
  try {
    const res = await requestJson<{ ok: boolean; company: Company }>(
      `/api/db/companies/${encodeURIComponent(companyId)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    );
    return { ok: true, company: res.company };
  } catch (err) {
    return { ok: false, error: (err as Error).message || '更新公司状态失败' };
  }
}

export async function apiCreateCompanyAdmin(
  companyId: string,
  payload: {
    name: string;
    username: string;
    password: string;
    phone?: string;
    email?: string;
  }
): Promise<{ ok: true; user: User } | { ok: false; error: string }> {
  try {
    const res = await requestJson<{ ok: boolean; user: User }>(
      `/api/db/companies/${encodeURIComponent(companyId)}/admin`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    return { ok: true, user: res.user };
  } catch (err) {
    return { ok: false, error: (err as Error).message || '创建公司管理员失败' };
  }
}

export async function apiResetCompanyAdminPassword(
  companyId: string,
  userId: string,
  newPassword: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    await requestJson<{ ok: boolean }>(
      `/api/db/companies/${encodeURIComponent(companyId)}/admins/${encodeURIComponent(userId)}/reset-password`,
      {
        method: 'POST',
        body: JSON.stringify({ newPassword }),
      }
    );
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message || '重置密码失败' };
  }
}

// -------------------- Tenant-Scoped CRUD --------------------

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
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ newPassword }),
  });
  notifyUnauthorizedIfNeeded(resp.status, `/api/db/users/${userId}/reset-password`);
  const data = (await resp.json().catch(() => null)) as
    | { ok?: boolean; error?: string; message?: string }
    | null;
  if (!resp.ok || !data?.ok) {
    return { ok: false, error: data?.error || data?.message || '重置密码失败' };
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

function binaryCacheKey(docId: string, companyId?: string): string {
  return companyId ? `${companyId}:${docId}` : docId;
}

export async function apiSaveDocument(docItem: DocumentItem): Promise<DocumentItem> {
  if (docItem.rawFileBase64) {
    await saveBinaryToIndexedDB(
      binaryCacheKey(docItem.id, docItem.companyId),
      docItem.rawFileBase64
    ).catch(() => undefined);
  }
  const res = await requestJson<{ document: DocumentItem }>(
    `/api/db/documents/${encodeURIComponent(docItem.id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(docItem),
    }
  );
  return res.document;
}

export async function apiUpdateDocumentStamps(
  docId: string,
  stamps: PlacedStamp[],
  status: DocumentItem['status'],
  auditHash: string
): Promise<{ document: DocumentItem; seals?: Seal[] }> {
  return requestJson<{ document: DocumentItem; seals?: Seal[] }>(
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
}

export async function apiDeleteDocument(docId: string, companyId?: string): Promise<void> {
  await deleteBinaryFromIndexedDB(binaryCacheKey(docId, companyId)).catch(() => undefined);
  await deleteBinaryFromIndexedDB(docId).catch(() => undefined);
  await requestJson<{ ok: boolean }>(`/api/db/documents/${encodeURIComponent(docId)}`, {
    method: 'DELETE',
  });
}

export async function apiCreateAuditRecord(record: AuditRecord): Promise<AuditRecord> {
  const res = await requestJson<{ auditRecord: AuditRecord }>('/api/db/audit-records', {
    method: 'POST',
    body: JSON.stringify(record),
  });
  return res.auditRecord;
}

/**
 * Hydrates a document's raw binary as base64 from IndexedDB cache (scoped by companyId)
 * or the authenticated Express folder endpoint (/api/files/documents/...).
 */
export async function hydrateDocumentBinaryFromServer(
  docItem: Pick<DocumentItem, 'id' | 'companyId' | 'fileUrl' | 'storedFileName'>
): Promise<string | null> {
  const cacheKey = binaryCacheKey(docItem.id, docItem.companyId);
  const cached = await loadBinaryFromIndexedDB(cacheKey).catch(() => null);
  if (cached) return cached;

  const targetUrl =
    docItem.fileUrl ||
    (docItem.storedFileName ? `/api/files/documents/${docItem.storedFileName}` : '');
  if (!targetUrl) return null;

  const resp = await fetch(targetUrl, { credentials: 'same-origin' });
  notifyUnauthorizedIfNeeded(resp.status, targetUrl);
  if (!resp.ok) return null;
  const buf = await resp.arrayBuffer();
  if (!buf || buf.byteLength === 0) return null;

  const base64 = arrayBufferToBase64(buf);
  await saveBinaryToIndexedDB(cacheKey, base64).catch(() => undefined);
  return base64;
}
