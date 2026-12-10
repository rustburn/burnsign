import React, { Suspense, useState, useEffect, useRef } from 'react';
import type {
  User,
  Seal,
  DocumentItem,
  AuditRecord,
  PlacedStamp,
} from './types/index.ts';
import { Header, type AppTab } from './components/Header.tsx';
import { MobileBottomNav } from './components/MobileBottomNav.tsx';
import {
  StampingWorkspace,
  clearStampingWorkspaceMemoryCaches,
} from './components/StampingWorkspace.tsx';
import { LoginScreen } from './components/LoginScreen.tsx';
import { ChangePasswordModal } from './components/ChangePasswordModal.tsx';
import {
  AUTH_SESSION_STORAGE_KEY,
  sanitizeUserForFirestore,
} from './utils/authCore.ts';

import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { lazyWithRetry } from './utils/lazyWithRetry.ts';
import {
  normalizeAuditRecord,
  normalizeDocumentRecord,
  normalizeSealRecord,
  normalizeUserRecord,
} from './utils/dataNormalization.ts';
import { clearAllIndexedDBCache } from './utils/idbCache.ts';
import {
  resolveActiveDocId,
  rehydrateStampsWithSeals,
  PENDING_DOC_SYNC_KEY,
  stripUndefinedFields,
} from './utils/documentStorageCore.ts';
import { PENDING_SEAL_SYNC_KEY } from './utils/sealSyncCore.ts';
import {
  apiChangeOwnPassword,
  apiCreateAuditRecord,
  apiDeleteDocument,
  apiDeleteSeal,
  apiDeleteUser,
  apiGetCurrentSession,
  apiLogin,
  apiLogout,
  apiResetUserPassword,
  apiSaveDocument,
  apiUpdateDocumentStamps,
  apiUpsertSeal,
  apiUpsertUser,
  fetchBootstrapData,
  hydrateDocumentBinaryFromServer,
  setOnUnauthorizedHandler,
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
const CompanyManagementView = lazyWithRetry(
  () =>
    import('./components/CompanyManagementView.tsx').then((m) => ({
      default: m.CompanyManagementView,
    })),
  '公司租户管理'
);

const PENDING_USER_SYNC_KEY = 'signcraft_pending_user_sync_v1';

const LEGACY_LOCAL_STORAGE_KEYS = [
  'signcraft_users',
  'signcraft_seals',
  'signcraft_docs',
  'signcraft_audit_logs',
  'signcraft_current_doc_id',
  'signcraft_current_user_id',
  AUTH_SESSION_STORAGE_KEY,
  PENDING_USER_SYNC_KEY,
  PENDING_DOC_SYNC_KEY,
  PENDING_SEAL_SYNC_KEY,
];

function purgeLegacyLocalStorage(): void {
  try {
    for (const key of LEGACY_LOCAL_STORAGE_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {
    // Non-fatal
  }
}

export default function App() {
  const [authChecked, setAuthChecked] = useState<boolean>(false);
  const [isServerSynced, setIsServerSynced] = useState<boolean>(true);
  const [serverLoaded, setServerLoaded] = useState<boolean>(false);

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [seals, setSeals] = useState<Seal[]>([]);
  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditRecord[]>([]);
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);

  const [activeTab, setActiveTab] = useState<AppTab>('workspace');
  const [currentDocId, setCurrentDocId] = useState<string>('');
  const [isMobilePreview, setIsMobilePreview] = useState<boolean>(false);

  const stampSyncTimersRef = useRef<Map<string, number>>(new Map());
  const usersRef = useRef<User[]>(users);
  usersRef.current = users;
  const documentsRef = useRef<DocumentItem[]>(documents);
  documentsRef.current = documents;
  const sealsRef = useRef<Seal[]>(seals);
  sealsRef.current = seals;
  const currentDocIdRef = useRef<string>(currentDocId);
  currentDocIdRef.current = currentDocId;
  const currentUserRef = useRef<User | null>(currentUser);
  currentUserRef.current = currentUser;

  const clearAllClientSessionData = () => {
    stampSyncTimersRef.current.forEach((timerId) => window.clearTimeout(timerId));
    stampSyncTimersRef.current.clear();
    purgeLegacyLocalStorage();
    clearStampingWorkspaceMemoryCaches();
    void clearAllIndexedDBCache();

    usersRef.current = [];
    sealsRef.current = [];
    documentsRef.current = [];
    currentDocIdRef.current = '';
    currentUserRef.current = null;

    setCurrentUser(null);
    setUsers([]);
    setSeals([]);
    setDocuments([]);
    setAuditLogs([]);
    setCurrentDocId('');
    setActiveTab('workspace');
    setShowChangePasswordModal(false);
  };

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

      if (payload.currentUser) {
        const normalizedMe = normalizeUserRecord(payload.currentUser);
        if (normalizedMe) {
          currentUserRef.current = normalizedMe;
          setCurrentUser(normalizedMe);
        }
      }

      const serverUsers = (payload.users || [])
        .map((u) => normalizeUserRecord(u))
        .filter((u): u is User => u !== null);
      usersRef.current = serverUsers;
      setUsers(serverUsers);

      const serverSeals = (payload.seals || [])
        .map((s) => normalizeSealRecord(s))
        .filter((s): s is Seal => s !== null);
      sealsRef.current = serverSeals;
      setSeals(serverSeals);

      const prevBinaryById = new Map<string, string>();
      for (const prevDoc of documentsRef.current) {
        if (prevDoc.rawFileBase64) {
          prevBinaryById.set(prevDoc.id, prevDoc.rawFileBase64);
        }
      }

      const serverDocs = (payload.documents || [])
        .map((d) => normalizeDocumentRecord(d))
        .filter((d): d is DocumentItem => d !== null)
        .map((d) => ({
          ...d,
          rawFileBase64: prevBinaryById.get(d.id),
          stamps: rehydrateStampsWithSeals(d.stamps || [], serverSeals),
        }));
      documentsRef.current = serverDocs;
      setDocuments(serverDocs);

      const nextActiveId = resolveActiveDocId(currentDocIdRef.current, serverDocs, '');
      if (nextActiveId !== currentDocIdRef.current) {
        currentDocIdRef.current = nextActiveId;
        setCurrentDocId(nextActiveId);
      }

      const normalizedAudit = (payload.auditRecords || [])
        .map((r, idx) => normalizeAuditRecord(r, idx))
        .filter((r): r is AuditRecord => r !== null);
      setAuditLogs(normalizedAudit);

      return true;
    } catch (err) {
      console.error('SQLite server bootstrap sync failed:', err);
      setServerLoaded(true);
      setIsServerSynced(false);
      return false;
    }
  };

  // Boot strictly via server-side HttpOnly session cookie (GET /api/db/auth/me)
  useEffect(() => {
    let cancelled = false;
    purgeLegacyLocalStorage();

    setOnUnauthorizedHandler(() => {
      if (!cancelled) {
        clearAllClientSessionData();
      }
    });

    const boot = async () => {
      const session = await apiGetCurrentSession();
      if (cancelled) return;
      if (session.ok) {
        const normalizedUser = normalizeUserRecord(session.user);
        if (normalizedUser) {
          currentUserRef.current = normalizedUser;
          setCurrentUser(normalizedUser);
          await syncFromSqliteServer();
        } else {
          clearAllClientSessionData();
        }
      } else {
        clearAllClientSessionData();
        setServerLoaded(true);
      }
      if (!cancelled) {
        setAuthChecked(true);
      }
    };
    void boot();

    return () => {
      cancelled = true;
      setOnUnauthorizedHandler(null);
    };
  }, []);

  // Hydrate rawFileBase64 from IndexedDB (scoped by companyId) or authenticated Express folder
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
    if (!currentUser) return;
    const activeDoc = documents.find((d) => d.id === currentDocId);
    if (
      !activeDoc ||
      activeDoc.rawFileBase64 ||
      (!activeDoc.hasExternalBinary && !activeDoc.fileUrl && !activeDoc.storedFileName)
    ) {
      return;
    }
    hydrateDocumentBinary(activeDoc.id).catch(console.error);
  }, [currentUser?.id, currentDocId, documents.length]);

  // Audit Log helper
  const addAuditRecord = (record: Omit<AuditRecord, 'id' | 'timestamp'>) => {
    if (!currentUserRef.current) return;
    const newRecord = stripUndefinedFields({
      ...record,
      companyId: currentUserRef.current.companyId,
      id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toLocaleString(),
    }) as unknown as AuditRecord;
    setAuditLogs((prev) => [newRecord, ...prev]);

    void apiCreateAuditRecord(newRecord).catch((err) => {
      console.error('Failed persisting audit record to SQLite:', err);
    });
  };

  // Authentication Handlers (server-side HttpOnly session cookie only, no offline bypass)
  const handleLogin = async (
    account: string,
    password: string
  ): Promise<{ ok: true } | { ok: false; message: string }> => {
    const trimmedAccount = account.trim();
    if (!trimmedAccount || !password) {
      return { ok: false, message: '请输入登录账号和登录密码' };
    }

    try {
      const serverRes = await apiLogin(trimmedAccount, password);
      setIsServerSynced(true);
      setServerLoaded(true);
      if (!serverRes.ok) {
        return { ok: false, message: serverRes.message };
      }

      // Clear any previous company caches before hydrating new session
      clearAllClientSessionData();

      const normalizedUser = normalizeUserRecord(serverRes.user);
      if (!normalizedUser) {
        return { ok: false, message: '账号信息解析异常，请重试' };
      }

      currentUserRef.current = normalizedUser;
      setCurrentUser(normalizedUser);
      setActiveTab('workspace');
      await syncFromSqliteServer();

      return { ok: true };
    } catch {
      setIsServerSynced(false);
      return { ok: false, message: '无法连接认证服务器，请检查网络后重试' };
    }
  };

  const handleLogout = () => {
    void apiLogout();
    clearAllClientSessionData();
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
        currentPassword,
        newPassword,
        confirmPassword,
      });
      setIsServerSynced(true);
      if (!serverRes.valid) {
        return serverRes;
      }
    } catch {
      setIsServerSynced(false);
      return { valid: false, error: '无法连接服务器，请稍后重试' };
    }

    addAuditRecord({
      docId: '',
      docTitle: '账号密码安全',
      action: 'change_password',
      operatorId: currentUser.id,
      operatorName: currentUser.name,
      details: `用户【${currentUser.name}】修改了本人登录密码`,
      ipAddress: '-',
      deviceInfo: 'Web Console',
      hash: Math.random().toString(36).slice(2, 14),
    });

    return { valid: true };
  };

  // User Actions (within current company)
  const handleAddUser = async (
    newUserData: Omit<User, 'id' | 'createdAt'> & { password?: string }
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    if (!currentUser || currentUser.role !== 'admin') {
      return { ok: false, error: '仅管理员可创建用户' };
    }
    const newUser: User & { password?: string } = {
      ...sanitizeUserForFirestore({
        ...newUserData,
        companyId: currentUser.companyId,
        isPlatformAdmin: false,
        status: newUserData.status || 'active',
        id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString().slice(0, 10),
      }),
      password: newUserData.password,
    };

    try {
      const saved = await apiUpsertUser(newUser);
      setIsServerSynced(true);
      setUsers((prev) => [...prev, saved]);
      addAuditRecord({
        docId: '',
        docTitle: '系统用户管理',
        action: 'authorize_user',
        operatorId: currentUser.id,
        operatorName: currentUser.name,
        details: `创建了新用户【${saved.name}】(账号: ${saved.username || saved.name} · ${saved.department}) 并配置印章权限`,
        ipAddress: '-',
        deviceInfo: 'Web Console',
        hash: Math.random().toString(36).slice(2, 14),
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message || '创建用户失败' };
    }
  };

  const handleResetUserPassword = (userId: string, newPassword: string) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    const targetUser = usersRef.current.find((u) => u.id === userId);
    if (!targetUser) return;

    void apiResetUserPassword(userId, newPassword)
      .then((res) => {
        if (res.ok) {
          setIsServerSynced(true);
          addAuditRecord({
            docId: '',
            docTitle: '账号密码安全',
            action: 'change_password',
            operatorId: currentUser.id,
            operatorName: currentUser.name,
            details: `管理员【${currentUser.name}】重置了账号【${targetUser.username || targetUser.name}】的登录密码`,
            ipAddress: '-',
            deviceInfo: 'Web Admin',
            hash: Math.random().toString(36).slice(2, 14),
          });
        }
      })
      .catch((err) => {
        console.error('Failed resetting user password in SQLite:', err);
        setIsServerSynced(false);
      });
  };

  const handleToggleUserStatus = (userId: string) => {
    if (!currentUser || currentUser.role !== 'admin' || userId === currentUser.id) return;
    const targetUser = usersRef.current.find((u) => u.id === userId);
    if (!targetUser || targetUser.role === 'admin') return;
    const nextStatus = targetUser.status === 'disabled' ? 'active' : 'disabled';
    const updatedUser: User = sanitizeUserForFirestore({ ...targetUser, status: nextStatus });

    setUsers((prev) => prev.map((u) => (u.id === userId ? updatedUser : u)));

    void apiUpsertUser(updatedUser)
      .then((saved) => {
        setIsServerSynced(true);
        setUsers((prev) => prev.map((u) => (u.id === saved.id ? saved : u)));
      })
      .catch((err) => {
        console.error('Failed toggling user status in SQLite:', err);
        void syncFromSqliteServer();
      });

    addAuditRecord({
      docId: '',
      docTitle: '系统用户管理',
      action: 'authorize_user',
      operatorId: currentUser.id,
      operatorName: currentUser.name,
      details: `${nextStatus === 'disabled' ? '停用' : '启用'}了用户【${targetUser.name}】的平台登录权限`,
      ipAddress: '-',
      deviceInfo: 'Web Admin',
      hash: Math.random().toString(36).slice(2, 14),
    });
  };

  const handleUpdateUserPermissions = (userId: string, sealIds: string[]) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    const targetUser = usersRef.current.find((u) => u.id === userId);
    if (!targetUser) return;
    const updatedUser = sanitizeUserForFirestore({ ...targetUser, authorizedSealIds: sealIds });

    setUsers((prev) => prev.map((u) => (u.id === userId ? updatedUser : u)));

    void apiUpsertUser(updatedUser)
      .then((saved) => {
        setIsServerSynced(true);
        setUsers((prev) => prev.map((u) => (u.id === saved.id ? saved : u)));
      })
      .catch((err) => {
        console.error('Failed updating user permissions in SQLite:', err);
        void syncFromSqliteServer();
      });

    addAuditRecord({
      docId: '',
      docTitle: '印章权限授权',
      action: 'authorize_user',
      operatorId: currentUser.id,
      operatorName: currentUser.name,
      details: `更新了用户【${targetUser.name}】的可用印章权限列表 (${sealIds.length} 枚印章)`,
      ipAddress: '-',
      deviceInfo: 'Web Console',
      hash: Math.random().toString(36).slice(2, 14),
    });
  };

  const handleDeleteUser = (userId: string) => {
    if (!currentUser || currentUser.role !== 'admin' || userId === currentUser.id) return;
    setUsers((prev) => prev.filter((u) => u.id !== userId));
    void apiDeleteUser(userId)
      .then(() => {
        setIsServerSynced(true);
      })
      .catch((err) => {
        console.error('Failed deleting user in SQLite:', err);
        void syncFromSqliteServer();
      });
  };

  // Seal Actions (within current company, admin only)
  const handleAddSeal = (newSealData: Omit<Seal, 'id' | 'createdAt' | 'usageCount'>) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    const newSeal: Seal = {
      ...newSealData,
      companyId: currentUser.companyId,
      id: `seal-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      createdAt: new Date().toISOString().slice(0, 10),
      usageCount: 0,
    };
    setSeals((prev) => [newSeal, ...prev]);

    void apiUpsertSeal(newSeal)
      .then((savedSeal) => {
        setIsServerSynced(true);
        setSeals((prev) => {
          const next = prev.map((s) => (s.id === savedSeal.id ? savedSeal : s));
          setDocuments((docPrev) =>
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
        void syncFromSqliteServer();
      });

    if (newSeal.authorizedUserIds && newSeal.authorizedUserIds.length > 0) {
      const usersToPatch = usersRef.current
        .filter(
          (u) =>
            newSeal.authorizedUserIds.includes(u.id) &&
            !u.authorizedSealIds.includes(newSeal.id)
        )
        .map((u) => ({ ...u, authorizedSealIds: [...u.authorizedSealIds, newSeal.id] }));

      if (usersToPatch.length > 0) {
        const patchMap = new Map(usersToPatch.map((u) => [u.id, u.authorizedSealIds]));
        setUsers((prev) =>
          prev.map((u) => {
            const nextIds = patchMap.get(u.id);
            return nextIds ? { ...u, authorizedSealIds: nextIds } : u;
          })
        );
        usersToPatch.forEach((u) => {
          const safeUser = sanitizeUserForFirestore(u);
          void apiUpsertUser(safeUser).catch(() => undefined);
        });
      }
    }

    addAuditRecord({
      docId: '',
      docTitle: '电子印章库',
      action: 'upload_seal',
      operatorId: currentUser.id,
      operatorName: currentUser.name,
      sealName: newSeal.name,
      details: `由管理员添加了新电子印章【${newSeal.name}】(备案号: ${newSeal.securityCode}) 并授权了 ${newSeal.authorizedUserIds.length} 位用户`,
      ipAddress: '-',
      deviceInfo: 'Web Admin',
      hash: Math.random().toString(36).slice(2, 14),
    });
  };

  const handleUpdateSeal = (rawUpdatedSeal: Seal) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    setSeals((prev) => prev.map((s) => (s.id === rawUpdatedSeal.id ? rawUpdatedSeal : s)));

    void apiUpsertSeal(rawUpdatedSeal)
      .then((savedSeal) => {
        setIsServerSynced(true);
        setSeals((prev) => {
          const next = prev.map((s) => (s.id === savedSeal.id ? savedSeal : s));
          setDocuments((docPrev) =>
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
        void syncFromSqliteServer();
      });
  };

  const handleDeleteSeal = (sealId: string) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    setSeals((prev) => prev.filter((s) => s.id !== sealId));
    void apiDeleteSeal(sealId)
      .then(() => {
        setIsServerSynced(true);
      })
      .catch((err) => {
        console.error('Failed deleting seal in SQLite:', err);
        void syncFromSqliteServer();
      });
  };

  // Document Actions (within current company)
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

    documentsRef.current = documentsRef.current.map((d) => (d.id === docId ? updatedDoc : d));
    setDocuments(documentsRef.current);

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
        .then(({ document: savedDoc, seals: serverSeals }) => {
          setIsServerSynced(true);
          const nextSeals =
            Array.isArray(serverSeals) && serverSeals.length > 0
              ? serverSeals
                  .map((s) => normalizeSealRecord(s))
                  .filter((s): s is Seal => s !== null)
              : sealsRef.current;
          if (Array.isArray(serverSeals) && serverSeals.length > 0) {
            sealsRef.current = nextSeals;
            setSeals(nextSeals);
          }
          setDocuments((prev) =>
            prev.map((d) =>
              d.id === docId
                ? {
                    ...d,
                    stamps: rehydrateStampsWithSeals(savedDoc.stamps || d.stamps, nextSeals),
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
  };

  const handleCreateDocument = (
    newDocData: Omit<DocumentItem, 'id' | 'createdAt' | 'updatedAt' | 'stamps'>
  ) => {
    if (!currentUser || currentUser.role === 'auditor') return;
    const newDoc: DocumentItem = {
      ...newDocData,
      companyId: currentUser.companyId,
      id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      createdAt: new Date().toISOString().slice(0, 10),
      updatedAt: new Date().toISOString().slice(0, 10),
      stamps: [],
    };
    currentDocIdRef.current = newDoc.id;

    setDocuments((prev) => [newDoc, ...prev]);
    setCurrentDocId(newDoc.id);
    setActiveTab('workspace');

    void apiSaveDocument(newDoc)
      .then((savedDoc) => {
        setIsServerSynced(true);
        setDocuments((prev) =>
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
        console.error('Failed persisting created document to server folder/SQLite:', err);
        setIsServerSynced(false);
      });

    addAuditRecord({
      docId: newDoc.id,
      docTitle: newDoc.title,
      action: 'create',
      operatorId: currentUser.id,
      operatorName: currentUser.name,
      details: `创建了待签约文件【${newDoc.title}】`,
      ipAddress: '-',
      deviceInfo: 'Web Console',
      hash: Math.random().toString(36).slice(2, 14),
    });
  };

  const handleDeleteDocument = (docId: string) => {
    if (!currentUser || currentUser.role === 'auditor') return;
    const existingTimer = stampSyncTimersRef.current.get(docId);
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      stampSyncTimersRef.current.delete(docId);
    }

    const nextDocs = documentsRef.current.filter((d) => d.id !== docId);
    documentsRef.current = nextDocs;
    setDocuments(nextDocs);

    void apiDeleteDocument(docId, currentUser.companyId)
      .then(() => {
        setIsServerSynced(true);
      })
      .catch((err) => {
        console.error('Failed deleting document from server/SQLite:', err);
        void syncFromSqliteServer();
      });

    if (currentDocId === docId) {
      setCurrentDocId(nextDocs[0]?.id || '');
    }
  };

  const handleSelectDocForStamping = (docId: string) => {
    currentDocIdRef.current = docId;
    setCurrentDocId(docId);
    setActiveTab('workspace');
  };

  const pendingDocsCount = documents.filter((d) => d.status === 'pending').length;

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm text-slate-600 bg-white px-5 py-3.5 rounded-2xl border border-slate-200 shadow-xs">
          <div className="w-4 h-4 border-2 border-red-600 border-t-transparent rounded-full animate-spin" />
          <span>正在校验登录会话...</span>
        </div>
      </div>
    );
  }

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
        pendingSyncCount={0}
        isSyncingCloud={false}
        onRetryAllCloudSync={async () => {
          await syncFromSqliteServer();
        }}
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
              resetKeys={[activeTab, currentDocId, currentUser.id]}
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
                      : activeTab === 'companies'
                        ? '公司租户管理'
                        : '存证审计日志'
              }
              resetKeys={[activeTab, currentUser.id]}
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
                    pendingSyncDocIds={[]}
                    onRetryCloudSync={async () => {
                      await syncFromSqliteServer();
                    }}
                    isSyncingCloud={false}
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
                    pendingSyncSealIds={[]}
                    onRetryCloudSync={async () => {
                      await syncFromSqliteServer();
                    }}
                    isSyncingCloud={false}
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
                    pendingSyncUserIds={[]}
                    onRetryCloudSync={async () => {
                      await syncFromSqliteServer();
                    }}
                    isSyncingCloud={false}
                  />
                )}

                {activeTab === 'audit' && <AuditLogView logs={auditLogs} />}

                {activeTab === 'companies' && currentUser.isPlatformAdmin && (
                  <CompanyManagementView currentUser={currentUser} />
                )}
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
        isPlatformAdmin={Boolean(currentUser.isPlatformAdmin)}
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
