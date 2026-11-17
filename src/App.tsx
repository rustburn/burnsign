import React, { Suspense, useState, useEffect, useRef } from 'react';
import {
  User,
  Seal,
  DocumentItem,
  AuditRecord,
  PlacedStamp,
} from './types/index.ts';
import {
  INITIAL_USERS,
  INITIAL_SEALS,
  INITIAL_DOCUMENTS,
  INITIAL_AUDIT_LOGS,
} from './data/mockData.ts';
import { Header } from './components/Header.tsx';
import { MobileBottomNav } from './components/MobileBottomNav.tsx';
import { StampingWorkspace } from './components/StampingWorkspace.tsx';
import { LoginScreen } from './components/LoginScreen.tsx';
import { ChangePasswordModal } from './components/ChangePasswordModal.tsx';
import { cleanDocumentContent } from './utils/binaryUtils.ts';
import {
  AUTH_SESSION_STORAGE_KEY,
  PendingUserSyncState,
  authenticateUser,
  createAuthSessionRecord,
  ensureBootstrapUsers,
  hashPassword,
  mergeCloudAndLocalUsers,
  resolveAuthenticatedUserFromSession,
  sanitizeUserForFirestore,
  validatePasswordChange,
} from './utils/authCore.ts';

import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { lazyWithRetry } from './utils/lazyWithRetry.ts';
import {
  normalizeAuditRecord,
  normalizeDocumentRecord,
  normalizeSealRecord,
  normalizeUserRecord,
  safeJsonParseArray,
} from './utils/dataNormalization.ts';
import { inferDocumentFileType } from './utils/nativePdfEngine.ts';
import { loadBinaryFromIndexedDB } from './utils/idbCache.ts';
import {
  prepareDocumentForPersistence,
  mergeCloudAndLocalDocuments,
  resolveActiveDocId,
  rehydrateStampsWithSeals,
  PENDING_DOC_SYNC_KEY,
  type PendingDocSyncState,
  dehydrateStampsForStorage,
  getPendingDocSyncIds,
  stripUndefinedFields,
} from './utils/documentStorageCore.ts';
import {
  PENDING_SEAL_SYNC_KEY,
  type PendingSealSyncState,
  mergeCloudAndLocalSeals,
  getPendingSealSyncIds,
} from './utils/sealSyncCore.ts';
import {
  apiChangeOwnPassword,
  apiCreateAuditRecord,
  apiDeleteDocument,
  apiDeleteSeal,
  apiDeleteUser,
  apiLogin,
  apiResetUserPassword,
  apiSaveDocument,
  apiUpdateDocumentStamps,
  apiUpsertSeal,
  apiUpsertUser,
  fetchBootstrapData,
  hydrateDocumentBinaryFromServer,
} from './utils/sqliteApiClient.ts';

const DocumentListView = lazyWithRetry(
  () => import('./components/DocumentListView.tsx').then((m) => ({ default: m.DocumentListView })),
  '合同文档中枢'
);
const SealManagementView = lazyWithRetry(
  () => import('./components/SealManagementView.tsx').then((m) => ({ default: m.SealManagementView })),
  '印章库管理'
);
const UserManagementModal = lazyWithRetry(
  () => import('./components/UserManagementModal.tsx').then((m) => ({ default: m.UserManagementModal })),
  '用户与印章授权管理'
);
const AuditLogView = lazyWithRetry(
  () => import('./components/AuditLogView.tsx').then((m) => ({ default: m.AuditLogView })),
  '防篡改存证审计日志'
);

const PENDING_USER_SYNC_KEY = 'signcraft_pending_user_sync_v1';

function loadPendingUserSync(): PendingUserSyncState {
  try {
    const raw = localStorage.getItem(PENDING_USER_SYNC_KEY);
    if (!raw) return { upserts: {}, deletes: [] };
    const parsed = JSON.parse(raw) as Partial<PendingUserSyncState>;
    return {
      upserts: parsed.upserts && typeof parsed.upserts === 'object' ? parsed.upserts : {},
      deletes: Array.isArray(parsed.deletes) ? parsed.deletes : [],
    };
  } catch {
    return { upserts: {}, deletes: [] };
  }
}

function savePendingUserSync(state: PendingUserSyncState): void {
  try {
    localStorage.setItem(PENDING_USER_SYNC_KEY, JSON.stringify(state));
  } catch {}
}

function markPendingUserUpsert(user: User): void {
  const current = loadPendingUserSync();
  current.upserts[user.id] = user;
  current.deletes = current.deletes.filter((id) => id !== user.id);
  savePendingUserSync(current);
}

function markPendingUserDelete(userId: string): void {
  const current = loadPendingUserSync();
  delete current.upserts[userId];
  if (!current.deletes.includes(userId)) {
    current.deletes.push(userId);
  }
  savePendingUserSync(current);
}

function clearPendingUserUpsert(userId: string): void {
  const current = loadPendingUserSync();
  if (current.upserts[userId]) {
    delete current.upserts[userId];
    savePendingUserSync(current);
  }
}

function clearPendingUserDelete(userId: string): void {
  const current = loadPendingUserSync();
  if (current.deletes.includes(userId)) {
    current.deletes = current.deletes.filter((id) => id !== userId);
    savePendingUserSync(current);
  }
}

function getPendingSyncIdsFromState(state: PendingUserSyncState): string[] {
  return Array.from(new Set([...Object.keys(state.upserts), ...state.deletes]));
}

function loadPendingSealSync(): PendingSealSyncState {
  try {
    const raw = localStorage.getItem(PENDING_SEAL_SYNC_KEY);
    if (!raw) return { upserts: {}, deletes: [] };
    const parsed = JSON.parse(raw) as Partial<PendingSealSyncState>;
    return {
      upserts: parsed.upserts && typeof parsed.upserts === 'object' ? parsed.upserts : {},
      deletes: Array.isArray(parsed.deletes) ? parsed.deletes : [],
    };
  } catch {
    return { upserts: {}, deletes: [] };
  }
}

function savePendingSealSync(state: PendingSealSyncState): void {
  try {
    localStorage.setItem(PENDING_SEAL_SYNC_KEY, JSON.stringify(state));
  } catch {}
}

function markPendingSealUpsert(seal: Seal): void {
  const current = loadPendingSealSync();
  current.upserts[seal.id] = seal;
  current.deletes = current.deletes.filter((id) => id !== seal.id);
  savePendingSealSync(current);
}

function markPendingSealDelete(sealId: string): void {
  const current = loadPendingSealSync();
  delete current.upserts[sealId];
  if (!current.deletes.includes(sealId)) {
    current.deletes.push(sealId);
  }
  savePendingSealSync(current);
}

function clearPendingSealUpsert(sealId: string): void {
  const current = loadPendingSealSync();
  if (current.upserts[sealId]) {
    delete current.upserts[sealId];
    savePendingSealSync(current);
  }
}

function clearPendingSealDelete(sealId: string): void {
  const current = loadPendingSealSync();
  if (current.deletes.includes(sealId)) {
    current.deletes = current.deletes.filter((id) => id !== sealId);
    savePendingSealSync(current);
  }
}

function loadPendingDocSync(): PendingDocSyncState {
  try {
    const raw = localStorage.getItem(PENDING_DOC_SYNC_KEY);
    if (!raw) return { upsertIds: [], dirtyStampsByDocId: {}, deletes: [] };
    const parsed = JSON.parse(raw) as Partial<PendingDocSyncState>;
    return {
      upsertIds: Array.isArray(parsed.upsertIds) ? parsed.upsertIds : [],
      dirtyStampsByDocId:
        parsed.dirtyStampsByDocId && typeof parsed.dirtyStampsByDocId === 'object'
          ? parsed.dirtyStampsByDocId
          : {},
      deletes: Array.isArray(parsed.deletes) ? parsed.deletes : [],
    };
  } catch {
    return { upsertIds: [], dirtyStampsByDocId: {}, deletes: [] };
  }
}

function savePendingDocSync(state: PendingDocSyncState): void {
  try {
    localStorage.setItem(PENDING_DOC_SYNC_KEY, JSON.stringify(state));
  } catch {}
}

function markPendingDocUpsert(docId: string): void {
  const current = loadPendingDocSync();
  if (!current.upsertIds.includes(docId)) {
    current.upsertIds.push(docId);
  }
  current.deletes = current.deletes.filter((id) => id !== docId);
  savePendingDocSync(current);
}

function clearPendingDocUpsert(docId: string): void {
  const current = loadPendingDocSync();
  if (current.upsertIds.includes(docId)) {
    current.upsertIds = current.upsertIds.filter((id) => id !== docId);
    savePendingDocSync(current);
  }
}

function markPendingDocDirtyStamps(
  docId: string,
  stamps: PlacedStamp[],
  status: DocumentItem['status'],
  auditHash: string,
  updatedAt: string
): void {
  const current = loadPendingDocSync();
  if (!current.deletes.includes(docId)) {
    current.dirtyStampsByDocId[docId] = {
      stamps: dehydrateStampsForStorage(stamps),
      status,
      auditHash: auditHash || '',
      updatedAt,
    };
    savePendingDocSync(current);
  }
}

function clearPendingDocDirtyStamps(docId: string): void {
  const current = loadPendingDocSync();
  if (current.dirtyStampsByDocId[docId]) {
    delete current.dirtyStampsByDocId[docId];
    savePendingDocSync(current);
  }
}

function markPendingDocDelete(docId: string): void {
  const current = loadPendingDocSync();
  current.upsertIds = current.upsertIds.filter((id) => id !== docId);
  delete current.dirtyStampsByDocId[docId];
  if (!current.deletes.includes(docId)) {
    current.deletes.push(docId);
  }
  savePendingDocSync(current);
}

function clearPendingDocDelete(docId: string): void {
  const current = loadPendingDocSync();
  if (current.deletes.includes(docId)) {
    current.deletes = current.deletes.filter((id) => id !== docId);
    savePendingDocSync(current);
  }
}

export default function App() {
  const [isServerSynced, setIsServerSynced] = useState<boolean>(true);
  const [serverLoaded, setServerLoaded] = useState<boolean>(false);
  const [pendingSyncUserIds, setPendingSyncUserIds] = useState<string[]>(() =>
    getPendingSyncIdsFromState(loadPendingUserSync())
  );
  const [isSyncingUsers, setIsSyncingUsers] = useState<boolean>(false);
  const [pendingSyncSealIds, setPendingSyncSealIds] = useState<string[]>(() =>
    getPendingSealSyncIds(loadPendingSealSync())
  );
  const [isSyncingSeals, setIsSyncingSeals] = useState<boolean>(false);
  const [pendingSyncDocIds, setPendingSyncDocIds] = useState<string[]>(() =>
    getPendingDocSyncIds(loadPendingDocSync())
  );
  const [isSyncingDocs, setIsSyncingDocs] = useState<boolean>(false);

  // Users state
  const [users, setUsers] = useState<User[]>(() => {
    const parsed = safeJsonParseArray<User>(
      (() => {
        try {
          return localStorage.getItem('signcraft_users');
        } catch {
          return null;
        }
      })(),
      INITIAL_USERS,
      normalizeUserRecord
    );
    return ensureBootstrapUsers(parsed.length > 0 ? parsed : INITIAL_USERS).users;
  });

  // Strictly require an authenticated session
  const [authenticatedUserId, setAuthenticatedUserId] = useState<string | null>(() => {
    try {
      const rawSession = localStorage.getItem(AUTH_SESSION_STORAGE_KEY);
      const parsedUsers = safeJsonParseArray<User>(
        localStorage.getItem('signcraft_users'),
        INITIAL_USERS,
        normalizeUserRecord
      );
      const bootstrapped = ensureBootstrapUsers(
        parsedUsers.length > 0 ? parsedUsers : INITIAL_USERS
      ).users;
      const resolved = resolveAuthenticatedUserFromSession(rawSession, bootstrapped);
      return resolved ? resolved.id : null;
    } catch {
      return null;
    }
  });
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);

  const currentUser: User | null = authenticatedUserId
    ? users.find((u) => u.id === authenticatedUserId && u.status !== 'disabled') || null
    : null;

  // Seals state
  const [seals, setSeals] = useState<Seal[]>(() => {
    try {
      const parsed = safeJsonParseArray<Seal>(
        localStorage.getItem('signcraft_seals'),
        INITIAL_SEALS,
        normalizeSealRecord
      );
      return parsed.length > 0 ? parsed : INITIAL_SEALS;
    } catch {
      return INITIAL_SEALS;
    }
  });

  // Documents state
  const [documents, setDocuments] = useState<DocumentItem[]>(() => {
    try {
      const saved = localStorage.getItem('signcraft_docs');
      if (saved) {
        const parsed = safeJsonParseArray<DocumentItem>(
          saved,
          INITIAL_DOCUMENTS,
          normalizeDocumentRecord
        );
        const pendingDoc = loadPendingDocSync();
        const deletedSet = new Set(pendingDoc.deletes);
        const filtered = parsed.filter((d) => !deletedSet.has(d.id));
        const hasBenyun = filtered.some((d) => d.id === 'doc-benyun');
        const list =
          hasBenyun || deletedSet.has('doc-benyun')
            ? filtered
            : [INITIAL_DOCUMENTS[0], ...filtered];
        return list.map((d) => {
          const content = cleanDocumentContent(d.content);
          const dirty = pendingDoc.dirtyStampsByDocId[d.id];
          const stamps = dirty ? dirty.stamps : d.stamps || [];
          return {
            ...d,
            stamps: rehydrateStampsWithSeals(stamps, seals),
            status: dirty ? dirty.status : d.status,
            auditHash: dirty ? dirty.auditHash : d.auditHash,
            updatedAt: dirty ? dirty.updatedAt : d.updatedAt,
            content,
            fileType: inferDocumentFileType(d.fileType, d.title),
            fileName: d.fileName || d.title,
          };
        });
      }
    } catch {}
    return INITIAL_DOCUMENTS;
  });

  // Audit Logs state
  const [auditLogs, setAuditLogs] = useState<AuditRecord[]>(() => {
    try {
      return safeJsonParseArray<AuditRecord>(
        localStorage.getItem('signcraft_audit_logs'),
        INITIAL_AUDIT_LOGS,
        normalizeAuditRecord
      );
    } catch {
      return INITIAL_AUDIT_LOGS;
    }
  });

  const [activeTab, setActiveTab] = useState<'workspace' | 'documents' | 'seals' | 'users' | 'audit'>('workspace');
  const [currentDocId, setCurrentDocId] = useState<string>(() => {
    try {
      return localStorage.getItem('signcraft_current_doc_id') || 'doc-benyun';
    } catch {
      return 'doc-benyun';
    }
  });
  const [isMobilePreview, setIsMobilePreview] = useState<boolean>(false);

  const pendingUploadIdsRef = useRef<Set<string>>(new Set());
  const deletingDocIdsRef = useRef<Set<string>>(new Set());
  const stampSyncTimersRef = useRef<Map<string, number>>(new Map());
  const flushingUsersRef = useRef<boolean>(false);
  const flushingSealsRef = useRef<boolean>(false);
  const flushingDocsRef = useRef<boolean>(false);

  const usersRef = useRef<User[]>(users);
  usersRef.current = users;
  const documentsRef = useRef<DocumentItem[]>(documents);
  documentsRef.current = documents;
  const sealsRef = useRef<Seal[]>(seals);
  sealsRef.current = seals;
  const currentDocIdRef = useRef<string>(currentDocId);

  const refreshPendingSyncIds = () => {
    setPendingSyncUserIds(getPendingSyncIdsFromState(loadPendingUserSync()));
  };
  const refreshPendingSealSyncIds = () => {
    setPendingSyncSealIds(getPendingSealSyncIds(loadPendingSealSync()));
  };
  const refreshPendingDocSyncIds = () => {
    setPendingSyncDocIds(getPendingDocSyncIds(loadPendingDocSync()));
  };

  const commitUsersUpdate = (updater: (prev: User[]) => User[]): User[] => {
    const nextUsers = updater(usersRef.current);
    usersRef.current = nextUsers;
    setUsers(nextUsers);
    try {
      localStorage.setItem('signcraft_users', JSON.stringify(nextUsers));
    } catch {}
    return nextUsers;
  };

  const commitDocumentsUpdate = (updater: (prev: DocumentItem[]) => DocumentItem[]): DocumentItem[] => {
    const nextDocs = updater(documentsRef.current);
    documentsRef.current = nextDocs;
    setDocuments(nextDocs);
    try {
      const compactDocs = nextDocs.map((d) => prepareDocumentForPersistence(d).localStorageDoc);
      localStorage.setItem('signcraft_docs', JSON.stringify(compactDocs));
    } catch {}
    return nextDocs;
  };

  const commitSealsUpdate = (updater: (prev: Seal[]) => Seal[]): Seal[] => {
    const nextSeals = updater(sealsRef.current);
    sealsRef.current = nextSeals;
    setSeals(nextSeals);
    try {
      localStorage.setItem('signcraft_seals', JSON.stringify(nextSeals));
    } catch {}
    return nextSeals;
  };

  useEffect(() => {
    currentDocIdRef.current = currentDocId;
    try {
      if (currentDocId) {
        localStorage.setItem('signcraft_current_doc_id', currentDocId);
      }
    } catch {}
  }, [currentDocId]);

  useEffect(() => {
    return () => {
      stampSyncTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
      stampSyncTimersRef.current.clear();
    };
  }, []);

  const syncFromSqliteServer = async (): Promise<boolean> => {
    try {
      const payload = await fetchBootstrapData();
      setServerLoaded(true);
      setIsServerSynced(true);

      const serverUsers = (payload.users || [])
        .map((u) => normalizeUserRecord(u))
        .filter((u): u is User => u !== null);
      const pendingUsers = loadPendingUserSync();
      const mergedUsers = mergeCloudAndLocalUsers(serverUsers, usersRef.current, pendingUsers);
      commitUsersUpdate(() => mergedUsers.users);

      const serverSeals = (payload.seals || [])
        .map((s) => normalizeSealRecord(s))
        .filter((s): s is Seal => s !== null);
      const pendingSeals = loadPendingSealSync();
      const mergedSeals = mergeCloudAndLocalSeals(serverSeals, sealsRef.current, pendingSeals);
      commitSealsUpdate(() => mergedSeals);

      const pendingDocs = loadPendingDocSync();
      const serverDocs = (payload.documents || [])
        .map((d) => normalizeDocumentRecord(d))
        .filter((d): d is DocumentItem => d !== null)
        .map((d) => ({
          ...d,
          stamps: rehydrateStampsWithSeals(d.stamps || [], mergedSeals),
        }));

      const mergedDocs = mergeCloudAndLocalDocuments(
        serverDocs,
        documentsRef.current,
        new Set([...pendingUploadIdsRef.current, ...pendingDocs.upsertIds]),
        new Set([...deletingDocIdsRef.current, ...pendingDocs.deletes]),
        pendingDocs.dirtyStampsByDocId
      ).map((docItem) => ({
        ...docItem,
        stamps: rehydrateStampsWithSeals(docItem.stamps || [], mergedSeals),
      }));
      commitDocumentsUpdate(() => mergedDocs);

      const nextActiveId = resolveActiveDocId(
        currentDocIdRef.current,
        mergedDocs,
        'doc-benyun'
      );
      if (nextActiveId && nextActiveId !== currentDocIdRef.current) {
        setCurrentDocId(nextActiveId);
      }

      if (Array.isArray(payload.auditRecords)) {
        const normalizedAudit = payload.auditRecords
          .map((r, idx) => normalizeAuditRecord(r, idx))
          .filter((r): r is AuditRecord => r !== null);
        setAuditLogs(normalizedAudit);
      }

      return true;
    } catch (err) {
      console.error('SQLite server bootstrap sync failed:', err);
      setServerLoaded(true);
      setIsServerSynced(false);
      return false;
    }
  };

  const flushPendingUserSyncToServer = async (): Promise<void> => {
    if (flushingUsersRef.current) return;
    flushingUsersRef.current = true;
    setIsSyncingUsers(true);
    try {
      const pending = loadPendingUserSync();
      for (const user of Object.values(pending.upserts)) {
        const saved = await apiUpsertUser(user);
        clearPendingUserUpsert(saved.id);
      }
      for (const userId of pending.deletes) {
        await apiDeleteUser(userId);
        clearPendingUserDelete(userId);
      }
      refreshPendingSyncIds();
      await syncFromSqliteServer();
    } catch (err) {
      console.error('Failed syncing pending users to SQLite:', err);
      setIsServerSynced(false);
    } finally {
      flushingUsersRef.current = false;
      setIsSyncingUsers(false);
    }
  };

  const flushPendingSealSyncToServer = async (): Promise<void> => {
    if (flushingSealsRef.current) return;
    flushingSealsRef.current = true;
    setIsSyncingSeals(true);
    try {
      const pending = loadPendingSealSync();
      for (const seal of Object.values(pending.upserts)) {
        const saved = await apiUpsertSeal(seal);
        clearPendingSealUpsert(saved.id);
      }
      for (const sealId of pending.deletes) {
        await apiDeleteSeal(sealId);
        clearPendingSealDelete(sealId);
      }
      refreshPendingSealSyncIds();
      await syncFromSqliteServer();
    } catch (err) {
      console.error('Failed syncing pending seals to SQLite:', err);
      setIsServerSynced(false);
    } finally {
      flushingSealsRef.current = false;
      setIsSyncingSeals(false);
    }
  };

  const flushPendingDocSyncToServer = async (): Promise<void> => {
    if (flushingDocsRef.current) return;
    flushingDocsRef.current = true;
    setIsSyncingDocs(true);
    try {
      const pending = loadPendingDocSync();
      for (const docId of pending.upsertIds) {
        const docItem = documentsRef.current.find((d) => d.id === docId);
        if (!docItem) {
          clearPendingDocUpsert(docId);
          continue;
        }
        let docToSave = docItem;
        if (!docItem.rawFileBase64) {
          const cached = await loadBinaryFromIndexedDB(docId);
          if (cached) docToSave = { ...docItem, rawFileBase64: cached };
        }
        await apiSaveDocument(docToSave);
        clearPendingDocUpsert(docId);
        clearPendingDocDirtyStamps(docId);
      }

      for (const [docId, patch] of Object.entries(pending.dirtyStampsByDocId)) {
        await apiUpdateDocumentStamps(docId, patch.stamps, patch.status, patch.auditHash);
        clearPendingDocDirtyStamps(docId);
      }

      for (const docId of pending.deletes) {
        await apiDeleteDocument(docId);
        clearPendingDocDelete(docId);
        deletingDocIdsRef.current.delete(docId);
      }

      refreshPendingDocSyncIds();
      await syncFromSqliteServer();
    } catch (err) {
      console.error('Failed syncing pending documents to SQLite:', err);
      setIsServerSynced(false);
    } finally {
      flushingDocsRef.current = false;
      setIsSyncingDocs(false);
    }
  };

  const flushAllPendingServerSync = async (): Promise<void> => {
    await Promise.all([
      flushPendingUserSyncToServer(),
      flushPendingSealSyncToServer(),
      flushPendingDocSyncToServer(),
    ]);
  };

  // Boot SQLite Server Sync
  useEffect(() => {
    let cancelled = false;

    const boot = async () => {
      const ok = await syncFromSqliteServer();
      if (!cancelled && ok) {
        const hasPending =
          getPendingSyncIdsFromState(loadPendingUserSync()).length > 0 ||
          getPendingSealSyncIds(loadPendingSealSync()).length > 0 ||
          getPendingDocSyncIds(loadPendingDocSync()).length > 0;
        if (hasPending) {
          await flushAllPendingServerSync();
        }
      }
    };
    void boot();

    const handleOnline = () => {
      if (cancelled) return;
      void flushAllPendingServerSync();
    };
    window.addEventListener('online', handleOnline);

    return () => {
      cancelled = true;
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  // Re-sync on login
  useEffect(() => {
    if (!authenticatedUserId) return;
    void syncFromSqliteServer();
  }, [Boolean(authenticatedUserId)]);

  // Keep localStorage caches warm
  useEffect(() => {
    try {
      localStorage.setItem('signcraft_users', JSON.stringify(users));
    } catch {}
  }, [users]);

  useEffect(() => {
    if (authenticatedUserId) {
      const activeUser = users.find((u) => u.id === authenticatedUserId && u.status !== 'disabled');
      if (!activeUser) {
        setAuthenticatedUserId(null);
        try {
          localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
        } catch {}
      }
    }
  }, [users, authenticatedUserId]);

  useEffect(() => {
    try {
      localStorage.setItem('signcraft_seals', JSON.stringify(seals));
    } catch {}
  }, [seals]);

  useEffect(() => {
    try {
      const compactDocs = documents.map((d) => prepareDocumentForPersistence(d).localStorageDoc);
      localStorage.setItem('signcraft_docs', JSON.stringify(compactDocs));
    } catch {}
  }, [documents]);

  useEffect(() => {
    try {
      localStorage.setItem('signcraft_audit_logs', JSON.stringify(auditLogs));
    } catch {}
  }, [auditLogs]);

  // Hydrate rawFileBase64 from IndexedDB / Express folder (/api/files/documents/...)
  const hydrateDocumentBinary = async (docId: string): Promise<string | null> => {
    const existing = documentsRef.current.find((d) => d.id === docId);
    if (existing?.rawFileBase64) return existing.rawFileBase64;
    if (!existing) return null;

    const base64 = await hydrateDocumentBinaryFromServer(existing);
    if (base64) {
      setDocuments((prev) =>
        prev.map((d) => (d.id === docId ? { ...d, rawFileBase64: base64 } : d))
      );
    }
    return base64;
  };

  useEffect(() => {
    const activeDoc = documents.find((d) => d.id === currentDocId);
    if (
      !activeDoc ||
      activeDoc.rawFileBase64 ||
      (!activeDoc.hasExternalBinary && !activeDoc.fileUrl && !activeDoc.storedFileName) ||
      activeDoc.id === 'doc-benyun' ||
      activeDoc.id === 'doc-1794308633541' ||
      activeDoc.id === 'doc-001'
    ) {
      return;
    }
    hydrateDocumentBinary(activeDoc.id).catch(console.error);
  }, [currentDocId, documents.length]);

  useEffect(() => {
    if (!authenticatedUserId) {
      try {
        localStorage.removeItem('signcraft_current_user_id');
      } catch {}
    }
  }, [authenticatedUserId]);

  // Audit Log helper
  const addAuditRecord = (record: Omit<AuditRecord, 'id' | 'timestamp'>) => {
    const newRecord = stripUndefinedFields({
      ...record,
      id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toLocaleString(),
    }) as unknown as AuditRecord;
    setAuditLogs((prev) => [newRecord, ...prev]);

    void apiCreateAuditRecord(newRecord).catch((err) => {
      console.error('Failed persisting audit record to SQLite:', err);
    });
  };

  // Authentication Handlers
  const handleLogin = async (
    account: string,
    password: string
  ): Promise<{ ok: true } | { ok: false; message: string }> => {
    const trimmedAccount = account.trim();
    if (!trimmedAccount || !password) {
      return { ok: false, message: '请输入登录账号和登录密码' };
    }

    let authedUser: User | null = null;
    try {
      const serverRes = await apiLogin(trimmedAccount, password);
      setIsServerSynced(true);
      setServerLoaded(true);
      if (!serverRes.ok) {
        return { ok: false, message: serverRes.message };
      }
      authedUser = serverRes.user;
    } catch {
      setIsServerSynced(false);
      // Graceful offline fallback only if server cannot be reached
      const localRes = authenticateUser(usersRef.current, trimmedAccount, password);
      if (!localRes.ok) {
        return { ok: false, message: localRes.message };
      }
      authedUser = localRes.user;
    }

    const nowIso = new Date().toISOString();
    const session = createAuthSessionRecord(authedUser, nowIso);
    try {
      localStorage.setItem(AUTH_SESSION_STORAGE_KEY, JSON.stringify(session));
    } catch {}

    const updatedUser: User = sanitizeUserForFirestore({ ...authedUser, lastLoginAt: nowIso });
    commitUsersUpdate((prev) => {
      const exists = prev.some((u) => u.id === updatedUser.id);
      return exists
        ? prev.map((u) => (u.id === updatedUser.id ? updatedUser : u))
        : [...prev, updatedUser];
    });
    setAuthenticatedUserId(updatedUser.id);
    setActiveTab('workspace');

    addAuditRecord({
      docId: '',
      docTitle: '平台身份认证',
      action: 'user_login',
      operatorId: updatedUser.id,
      operatorName: updatedUser.name,
      details: `账号【${updatedUser.username || updatedUser.name}】通过密码校验登录平台`,
      ipAddress: '124.64.18.23',
      deviceInfo: 'Web Console',
      hash: Math.random().toString(36).slice(2, 14),
    });

    return { ok: true };
  };

  const handleLogout = () => {
    if (currentUser) {
      addAuditRecord({
        docId: '',
        docTitle: '平台身份认证',
        action: 'user_logout',
        operatorId: currentUser.id,
        operatorName: currentUser.name,
        details: `账号【${currentUser.username || currentUser.name}】安全退出登录会话`,
        ipAddress: '124.64.18.23',
        deviceInfo: 'Web Console',
        hash: Math.random().toString(36).slice(2, 14),
      });
    }
    try {
      localStorage.removeItem(AUTH_SESSION_STORAGE_KEY);
      localStorage.removeItem('signcraft_current_user_id');
    } catch {}
    setShowChangePasswordModal(false);
    setAuthenticatedUserId(null);
    setActiveTab('workspace');
  };

  const handleChangeOwnPassword = async (
    currentPassword: string,
    newPassword: string,
    confirmPassword: string
  ): Promise<{ valid: true } | { valid: false; error: string }> => {
    if (!currentUser) {
      return { valid: false, error: '当前未登录' };
    }

    try {
      const serverRes = await apiChangeOwnPassword({
        userId: currentUser.id,
        currentPassword,
        newPassword,
        confirmPassword,
      });
      setIsServerSynced(true);
      if (!serverRes.valid) {
        return serverRes;
      }
    } catch {
      const validation = validatePasswordChange({
        user: currentUser,
        currentPassword,
        newPassword,
        confirmPassword,
      });
      if (!validation.valid) {
        return validation;
      }
      const updatedUser: User = sanitizeUserForFirestore({
        ...currentUser,
        passwordHash: validation.newHash,
      });
      commitUsersUpdate((prev) =>
        prev.map((u) => (u.id === currentUser.id ? updatedUser : u))
      );
      markPendingUserUpsert(updatedUser);
      refreshPendingSyncIds();
      setIsServerSynced(false);
    }

    addAuditRecord({
      docId: '',
      docTitle: '账号密码安全',
      action: 'change_password',
      operatorId: currentUser.id,
      operatorName: currentUser.name,
      details: `用户【${currentUser.name}】修改了本人登录密码`,
      ipAddress: '124.64.18.23',
      deviceInfo: 'Web Console',
      hash: Math.random().toString(36).slice(2, 14),
    });

    return { valid: true };
  };

  // User Actions
  const handleAddUser = (newUserData: Omit<User, 'id' | 'createdAt'>) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    const newUser: User = sanitizeUserForFirestore({
      ...newUserData,
      status: newUserData.status || 'active',
      id: `user-${Date.now()}`,
      createdAt: new Date().toISOString().slice(0, 10),
    });
    commitUsersUpdate((prev) => [...prev, newUser]);

    void apiUpsertUser(newUser)
      .then((saved) => {
        setIsServerSynced(true);
        clearPendingUserUpsert(saved.id);
        refreshPendingSyncIds();
        commitUsersUpdate((prev) => prev.map((u) => (u.id === saved.id ? saved : u)));
      })
      .catch((err) => {
        console.error('Failed saving user to SQLite:', err);
        setIsServerSynced(false);
        markPendingUserUpsert(newUser);
        refreshPendingSyncIds();
      });

    addAuditRecord({
      docId: '',
      docTitle: '系统用户管理',
      action: 'authorize_user',
      operatorId: currentUser.id,
      operatorName: currentUser.name,
      details: `创建了新用户【${newUser.name}】(账号: ${newUser.username || newUser.name} · ${newUser.department}) 并配置印章权限`,
      ipAddress: '124.64.18.23',
      deviceInfo: 'Web Console',
      hash: Math.random().toString(36).slice(2, 14),
    });
  };

  const handleResetUserPassword = (userId: string, newPassword: string) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    const targetUser = usersRef.current.find((u) => u.id === userId);
    if (!targetUser) return;
    const nextHash = hashPassword(newPassword);
    const updatedUser: User = sanitizeUserForFirestore({ ...targetUser, passwordHash: nextHash });

    commitUsersUpdate((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, lastLoginAt: u.lastLoginAt } : u))
    );

    void apiResetUserPassword(userId, newPassword)
      .then((res) => {
        setIsServerSynced(true);
        if (res.ok) {
          clearPendingUserUpsert(userId);
          refreshPendingSyncIds();
        }
      })
      .catch((err) => {
        console.error('Failed resetting user password in SQLite:', err);
        setIsServerSynced(false);
        markPendingUserUpsert(updatedUser);
        refreshPendingSyncIds();
      });

    addAuditRecord({
      docId: '',
      docTitle: '账号密码安全',
      action: 'change_password',
      operatorId: currentUser.id,
      operatorName: currentUser.name,
      details: `管理员【${currentUser.name}】重置了账号【${targetUser.username || targetUser.name}】的登录密码`,
      ipAddress: '124.64.18.23',
      deviceInfo: 'Web Admin',
      hash: Math.random().toString(36).slice(2, 14),
    });
  };

  const handleToggleUserStatus = (userId: string) => {
    if (!currentUser || currentUser.role !== 'admin' || userId === currentUser.id) return;
    const targetUser = usersRef.current.find((u) => u.id === userId);
    if (!targetUser || targetUser.role === 'admin') return;
    const nextStatus = targetUser.status === 'disabled' ? 'active' : 'disabled';
    const updatedUser: User = sanitizeUserForFirestore({ ...targetUser, status: nextStatus });

    commitUsersUpdate((prev) => prev.map((u) => (u.id === userId ? updatedUser : u)));

    void apiUpsertUser(updatedUser)
      .then((saved) => {
        setIsServerSynced(true);
        clearPendingUserUpsert(saved.id);
        refreshPendingSyncIds();
      })
      .catch((err) => {
        console.error('Failed toggling user status in SQLite:', err);
        setIsServerSynced(false);
        markPendingUserUpsert(updatedUser);
        refreshPendingSyncIds();
      });

    addAuditRecord({
      docId: '',
      docTitle: '系统用户管理',
      action: 'authorize_user',
      operatorId: currentUser.id,
      operatorName: currentUser.name,
      details: `${nextStatus === 'disabled' ? '停用' : '启用'}了用户【${targetUser.name}】的平台登录权限`,
      ipAddress: '124.64.18.23',
      deviceInfo: 'Web Admin',
      hash: Math.random().toString(36).slice(2, 14),
    });
  };

  const handleUpdateUserPermissions = (userId: string, sealIds: string[]) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    const targetUser = usersRef.current.find((u) => u.id === userId);
    const updatedUser = targetUser
      ? sanitizeUserForFirestore({ ...targetUser, authorizedSealIds: sealIds })
      : null;
    commitUsersUpdate((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, authorizedSealIds: sealIds } : u))
    );
    if (updatedUser) {
      void apiUpsertUser(updatedUser)
        .then(() => {
          setIsServerSynced(true);
          clearPendingUserUpsert(userId);
          refreshPendingSyncIds();
        })
        .catch((err) => {
          console.error('Failed updating user permissions in SQLite:', err);
          setIsServerSynced(false);
          markPendingUserUpsert(updatedUser);
          refreshPendingSyncIds();
        });
    }

    addAuditRecord({
      docId: '',
      docTitle: '印章权限授权',
      action: 'authorize_user',
      operatorId: currentUser.id,
      operatorName: currentUser.name,
      details: `更新了用户【${targetUser?.name || userId}】的可用印章权限列表 (${sealIds.length} 枚印章)`,
      ipAddress: '124.64.18.23',
      deviceInfo: 'Web Console',
      hash: Math.random().toString(36).slice(2, 14),
    });
  };

  const handleDeleteUser = (userId: string) => {
    if (!currentUser || currentUser.role !== 'admin' || userId === currentUser.id) return;
    commitUsersUpdate((prev) => prev.filter((u) => u.id !== userId));
    void apiDeleteUser(userId)
      .then(() => {
        setIsServerSynced(true);
        clearPendingUserDelete(userId);
        refreshPendingSyncIds();
      })
      .catch((err) => {
        console.error('Failed deleting user in SQLite:', err);
        setIsServerSynced(false);
        markPendingUserDelete(userId);
        refreshPendingSyncIds();
      });
  };

  // Seal Actions (images persisted to uploads/seals folder, metadata in SQLite)
  const handleAddSeal = (newSealData: Omit<Seal, 'id' | 'createdAt' | 'usageCount'>) => {
    const newSeal: Seal = {
      ...newSealData,
      id: `seal-${Date.now()}`,
      createdAt: new Date().toISOString().slice(0, 10),
      usageCount: 0,
    };
    commitSealsUpdate((prev) => [newSeal, ...prev]);

    void apiUpsertSeal(newSeal)
      .then((savedSeal) => {
        setIsServerSynced(true);
        clearPendingSealUpsert(savedSeal.id);
        refreshPendingSealSyncIds();
        commitSealsUpdate((prev) => {
          const next = prev.map((s) => (s.id === savedSeal.id ? savedSeal : s));
          commitDocumentsUpdate((docPrev) =>
            docPrev.map((docItem) => ({
              ...docItem,
              stamps: rehydrateStampsWithSeals(docItem.stamps || [], next),
            }))
          );
          return next;
        });
      })
      .catch((err) => {
        console.error('Failed saving seal to server folder/SQLite:', err);
        setIsServerSynced(false);
        markPendingSealUpsert(newSeal);
        refreshPendingSealSyncIds();
      });

    if (newSeal.authorizedUserIds && newSeal.authorizedUserIds.length > 0) {
      const usersToPatch = usersRef.current
        .filter((u) => newSeal.authorizedUserIds.includes(u.id) && !u.authorizedSealIds.includes(newSeal.id))
        .map((u) => ({ ...u, authorizedSealIds: [...u.authorizedSealIds, newSeal.id] }));

      if (usersToPatch.length > 0) {
        const patchMap = new Map(usersToPatch.map((u) => [u.id, u.authorizedSealIds]));
        commitUsersUpdate((prev) =>
          prev.map((u) => {
            const nextIds = patchMap.get(u.id);
            return nextIds ? { ...u, authorizedSealIds: nextIds } : u;
          })
        );
        usersToPatch.forEach((u) => {
          const safeUser = sanitizeUserForFirestore(u);
          void apiUpsertUser(safeUser)
            .then(() => {
              clearPendingUserUpsert(safeUser.id);
              refreshPendingSyncIds();
            })
            .catch(() => {
              markPendingUserUpsert(safeUser);
              refreshPendingSyncIds();
            });
        });
      }
    }

    addAuditRecord({
      docId: '',
      docTitle: '电子印章库',
      action: 'upload_seal',
      operatorId: currentUser?.id || '',
      operatorName: currentUser?.name || '',
      sealName: newSeal.name,
      details: `由管理员添加了新电子印章【${newSeal.name}】(备案号: ${newSeal.securityCode}) 并授权了 ${newSeal.authorizedUserIds.length} 位用户`,
      ipAddress: '124.64.18.23',
      deviceInfo: 'Web Admin',
      hash: Math.random().toString(36).slice(2, 14),
    });
  };

  const handleUpdateSeal = (rawUpdatedSeal: Seal) => {
    commitSealsUpdate((prev) => prev.map((s) => (s.id === rawUpdatedSeal.id ? rawUpdatedSeal : s)));

    void apiUpsertSeal(rawUpdatedSeal)
      .then((savedSeal) => {
        setIsServerSynced(true);
        clearPendingSealUpsert(savedSeal.id);
        refreshPendingSealSyncIds();
        commitSealsUpdate((prev) => {
          const next = prev.map((s) => (s.id === savedSeal.id ? savedSeal : s));
          commitDocumentsUpdate((docPrev) =>
            docPrev.map((docItem) => ({
              ...docItem,
              stamps: rehydrateStampsWithSeals(docItem.stamps || [], next),
            }))
          );
          return next;
        });
      })
      .catch((err) => {
        console.error('Failed updating seal in SQLite:', err);
        setIsServerSynced(false);
        markPendingSealUpsert(rawUpdatedSeal);
        refreshPendingSealSyncIds();
      });
  };

  const handleDeleteSeal = (sealId: string) => {
    commitSealsUpdate((prev) => prev.filter((s) => s.id !== sealId));
    void apiDeleteSeal(sealId)
      .then(() => {
        setIsServerSynced(true);
        clearPendingSealDelete(sealId);
        refreshPendingSealSyncIds();
      })
      .catch((err) => {
        console.error('Failed deleting seal in SQLite:', err);
        setIsServerSynced(false);
        markPendingSealDelete(sealId);
        refreshPendingSealSyncIds();
      });
  };

  // Document Actions (binaries persisted to uploads/documents folder, metadata in SQLite)
  const handleUpdateDocumentStamps = (
    docId: string,
    stamps: PlacedStamp[],
    status: DocumentItem['status'],
    auditHash: string
  ) => {
    const targetDoc = documentsRef.current.find((d) => d.id === docId);
    if (!targetDoc) return;

    const wasSigned = targetDoc.status === 'signed';
    const nextUpdatedAt = new Date().toISOString().slice(0, 10);
    const updatedDoc: DocumentItem = {
      ...targetDoc,
      stamps,
      status,
      auditHash,
      updatedAt: nextUpdatedAt,
    };

    commitDocumentsUpdate((prev) => prev.map((d) => (d.id === docId ? updatedDoc : d)));
    markPendingDocDirtyStamps(docId, stamps, status, auditHash, nextUpdatedAt);
    refreshPendingDocSyncIds();

    const flushStampPatch = () => {
      stampSyncTimersRef.current.delete(docId);
      const latest = documentsRef.current.find((d) => d.id === docId);
      if (!latest) return;
      void apiUpdateDocumentStamps(
        docId,
        latest.stamps || [],
        latest.status,
        latest.auditHash || ''
      )
        .then((savedDoc) => {
          setIsServerSynced(true);
          clearPendingDocDirtyStamps(docId);
          refreshPendingDocSyncIds();
          commitDocumentsUpdate((prev) =>
            prev.map((d) =>
              d.id === docId
                ? {
                    ...d,
                    stamps: rehydrateStampsWithSeals(savedDoc.stamps || d.stamps, sealsRef.current),
                    status: savedDoc.status,
                    auditHash: savedDoc.auditHash,
                    updatedAt: savedDoc.updatedAt,
                  }
                : d
            )
          );
        })
        .catch((err) => {
          console.error('Failed updating document stamps in SQLite:', err);
          setIsServerSynced(false);
        });
    };

    const existingTimer = stampSyncTimersRef.current.get(docId);
    if (existingTimer) {
      window.clearTimeout(existingTimer);
    }

    if (status === 'signed' && !wasSigned) {
      flushStampPatch();
    } else {
      const timerId = window.setTimeout(flushStampPatch, 600);
      stampSyncTimersRef.current.set(docId, timerId);
    }

    // Increment seal usageCount once on finalization
    if (status === 'signed' && !wasSigned && stamps.length > 0) {
      const uniqueUsedSealIds = Array.from(new Set(stamps.map((s) => s.sealId)));
      const updatedSealsToSync: Seal[] = [];
      commitSealsUpdate((prev) =>
        prev.map((seal) => {
          if (uniqueUsedSealIds.includes(seal.id)) {
            const nextSeal: Seal = {
              ...seal,
              usageCount: (seal.usageCount || 0) + 1,
            };
            updatedSealsToSync.push(nextSeal);
            return nextSeal;
          }
          return seal;
        })
      );
      updatedSealsToSync.forEach((s) => {
        void apiUpsertSeal(s)
          .then(() => {
            clearPendingSealUpsert(s.id);
            refreshPendingSealSyncIds();
          })
          .catch(() => {
            markPendingSealUpsert(s);
            refreshPendingSealSyncIds();
          });
      });
    }
  };

  const handleCreateDocument = (
    newDocData: Omit<DocumentItem, 'id' | 'createdAt' | 'updatedAt' | 'stamps'>
  ) => {
    const newDoc: DocumentItem = {
      ...newDocData,
      id: `doc-${Date.now()}`,
      createdAt: new Date().toISOString().slice(0, 10),
      updatedAt: new Date().toISOString().slice(0, 10),
      stamps: [],
    };
    pendingUploadIdsRef.current.add(newDoc.id);
    currentDocIdRef.current = newDoc.id;

    commitDocumentsUpdate((prev) => [newDoc, ...prev]);
    setCurrentDocId(newDoc.id);
    setActiveTab('workspace');

    void apiSaveDocument(newDoc)
      .then((savedDoc) => {
        pendingUploadIdsRef.current.delete(newDoc.id);
        setIsServerSynced(true);
        clearPendingDocUpsert(newDoc.id);
        refreshPendingDocSyncIds();
        commitDocumentsUpdate((prev) =>
          prev.map((d) =>
            d.id === savedDoc.id
              ? {
                  ...savedDoc,
                  rawFileBase64: d.rawFileBase64 || newDoc.rawFileBase64,
                }
              : d
          )
        );
      })
      .catch((err) => {
        pendingUploadIdsRef.current.delete(newDoc.id);
        console.error('Failed persisting created document to server folder/SQLite:', err);
        setIsServerSynced(false);
        markPendingDocUpsert(newDoc.id);
        refreshPendingDocSyncIds();
      });

    addAuditRecord({
      docId: newDoc.id,
      docTitle: newDoc.title,
      action: 'create',
      operatorId: currentUser?.id || '',
      operatorName: currentUser?.name || '',
      details: `创建了待签约文件【${newDoc.title}】`,
      ipAddress: '124.64.18.23',
      deviceInfo: 'Web Console',
      hash: Math.random().toString(36).slice(2, 14),
    });
  };

  const handleDeleteDocument = (docId: string) => {
    deletingDocIdsRef.current.add(docId);
    pendingUploadIdsRef.current.delete(docId);
    const existingTimer = stampSyncTimersRef.current.get(docId);
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      stampSyncTimersRef.current.delete(docId);
    }

    commitDocumentsUpdate((prev) => prev.filter((d) => d.id !== docId));

    void apiDeleteDocument(docId)
      .then(() => {
        setIsServerSynced(true);
        clearPendingDocDelete(docId);
        deletingDocIdsRef.current.delete(docId);
        refreshPendingDocSyncIds();
      })
      .catch((err) => {
        console.error('Failed deleting document from server/SQLite:', err);
        setIsServerSynced(false);
        markPendingDocDelete(docId);
        refreshPendingDocSyncIds();
      });

    if (currentDocId === docId && documentsRef.current.length > 0) {
      setCurrentDocId(documentsRef.current[0].id);
    }
  };

  const handleSelectDocForStamping = (docId: string) => {
    currentDocIdRef.current = docId;
    setCurrentDocId(docId);
    setActiveTab('workspace');
  };

  const pendingDocsCount = documents.filter((d) => d.status === 'pending').length;

  // Enforce mandatory password login before rendering platform workspace
  if (!currentUser) {
    return (
      <LoginScreen
        onLogin={handleLogin}
        isCloudSynced={isServerSynced}
        cloudUsersLoaded={serverLoaded}
      />
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col font-sans text-gray-900 pb-16 md:pb-0">
      {/* Top Header */}
      <Header
        currentUser={currentUser}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        isMobilePreview={isMobilePreview}
        onToggleMobilePreview={() => setIsMobilePreview(!isMobilePreview)}
        isCloudSynced={isServerSynced}
        pendingSyncCount={pendingSyncUserIds.length + pendingSyncSealIds.length + pendingSyncDocIds.length}
        isSyncingCloud={isSyncingUsers || isSyncingSeals || isSyncingDocs}
        onRetryAllCloudSync={flushAllPendingServerSync}
        onLogout={handleLogout}
        onOpenChangePassword={() => setShowChangePasswordModal(true)}
      />

      {/* Main Content Area */}
      <div className={`flex-1 flex flex-col ${isMobilePreview ? 'items-center justify-start py-6' : ''}`}>
        <div
          className={`w-full transition-all ${
            isMobilePreview
              ? 'max-w-[400px] min-h-[780px] bg-white rounded-3xl shadow-2xl border-8 border-gray-900 overflow-hidden relative'
              : 'max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6'
          }`}
        >
          {/* Active Tab View */}
          {activeTab === 'workspace' && (
            <ErrorBoundary
              scopeLabel="盖章工作台"
              resetKeys={[activeTab, currentDocId]}
              onResetToSafe={() => setActiveTab('documents')}
              safeActionLabel="前往合同文档列表"
            >
              <StampingWorkspace
                documents={documents}
                currentDocId={currentDocId}
                onSelectDoc={setCurrentDocId}
                currentUser={currentUser}
                allSeals={seals}
                onUpdateDocumentStamps={handleUpdateDocumentStamps}
                onAddAuditRecord={addAuditRecord}
                onSwitchToSealsTab={() => setActiveTab('seals')}
                onHydrateDocumentBinary={hydrateDocumentBinary}
                isMobilePreview={isMobilePreview}
              />
            </ErrorBoundary>
          )}

          {activeTab !== 'workspace' && (
            <ErrorBoundary
              scopeLabel={
                activeTab === 'documents'
                  ? '合同文档中枢'
                  : activeTab === 'seals'
                    ? '印章库管理'
                    : activeTab === 'users'
                      ? '用户与授权管理'
                      : '存证审计日志'
              }
              resetKeys={[activeTab]}
              onResetToSafe={() => setActiveTab('workspace')}
              safeActionLabel="返回盖章工作台"
            >
              <Suspense
                fallback={
                  <div className="bg-white rounded-2xl border border-gray-200 p-10 flex items-center justify-center gap-2 text-xs text-gray-500">
                    <div className="w-4 h-4 border-2 border-red-600 border-t-transparent rounded-full animate-spin" />
                    <span>正在加载模块...</span>
                  </div>
                }
              >
                {activeTab === 'documents' && (
                  <DocumentListView
                    documents={documents}
                    currentUser={currentUser}
                    onSelectDocumentForStamping={handleSelectDocForStamping}
                    onCreateDocument={handleCreateDocument}
                    onDeleteDocument={handleDeleteDocument}
                    isCloudSynced={isServerSynced}
                    pendingSyncDocIds={pendingSyncDocIds}
                    onRetryCloudSync={flushPendingDocSyncToServer}
                    isSyncingCloud={isSyncingDocs}
                  />
                )}

                {activeTab === 'seals' && (
                  <SealManagementView
                    seals={seals}
                    users={users}
                    currentUser={currentUser}
                    onAddSeal={handleAddSeal}
                    onUpdateSeal={handleUpdateSeal}
                    onDeleteSeal={handleDeleteSeal}
                    isCloudSynced={isServerSynced}
                    pendingSyncSealIds={pendingSyncSealIds}
                    onRetryCloudSync={flushPendingSealSyncToServer}
                    isSyncingCloud={isSyncingSeals}
                  />
                )}

                {activeTab === 'users' && (
                  <UserManagementModal
                    isOpen={true}
                    users={users}
                    seals={seals}
                    currentUser={currentUser}
                    onAddUser={handleAddUser}
                    onUpdateUserPermissions={handleUpdateUserPermissions}
                    onDeleteUser={handleDeleteUser}
                    onResetUserPassword={handleResetUserPassword}
                    onToggleUserStatus={handleToggleUserStatus}
                    isCloudSynced={isServerSynced}
                    pendingSyncUserIds={pendingSyncUserIds}
                    onRetryCloudSync={flushPendingUserSyncToServer}
                    isSyncingCloud={isSyncingUsers}
                  />
                )}

                {activeTab === 'audit' && <AuditLogView logs={auditLogs} />}
              </Suspense>
            </ErrorBoundary>
          )}
        </div>
      </div>

      {/* Mobile Bottom Navigation */}
      <MobileBottomNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        pendingCount={pendingDocsCount}
        forceVisible={isMobilePreview}
      />

      {/* Change Password Modal */}
      <ChangePasswordModal
        isOpen={showChangePasswordModal}
        username={currentUser.username || currentUser.name}
        onClose={() => setShowChangePasswordModal(false)}
        onSubmitChangePassword={handleChangeOwnPassword}
      />
    </div>
  );
}
