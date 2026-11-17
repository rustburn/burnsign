import React, { Suspense, lazy, useState, useEffect, useRef } from 'react';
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
import { cleanDocumentContent } from './utils/binaryUtils.ts';

const DocumentListView = lazy(() =>
  import('./components/DocumentListView.tsx').then((m) => ({ default: m.DocumentListView }))
);
const SealManagementView = lazy(() =>
  import('./components/SealManagementView.tsx').then((m) => ({ default: m.SealManagementView }))
);
const UserManagementModal = lazy(() =>
  import('./components/UserManagementModal.tsx').then((m) => ({ default: m.UserManagementModal }))
);
const AuditLogView = lazy(() =>
  import('./components/AuditLogView.tsx').then((m) => ({ default: m.AuditLogView }))
);
import { inferDocumentFileType } from './utils/nativePdfEngine.ts';
import { loadBinaryFromIndexedDB } from './utils/idbCache.ts';
import {
  prepareDocumentForPersistence,
  mergeCloudAndLocalDocuments,
  resolveActiveDocId,
  rehydrateStampsWithSeals,
} from './utils/documentStorageCore.ts';

type FirebaseBundle = {
  firebase: typeof import('./firebase.ts');
  firestore: typeof import('firebase/firestore');
  storage: typeof import('./utils/documentStorage.ts');
};

let firebaseBundlePromise: Promise<FirebaseBundle> | null = null;
function loadFirebaseBundle(): Promise<FirebaseBundle> {
  if (!firebaseBundlePromise) {
    firebaseBundlePromise = Promise.all([
      import('./firebase.ts'),
      import('firebase/firestore'),
      import('./utils/documentStorage.ts'),
    ]).then(([firebase, firestore, storage]) => ({
      firebase,
      firestore,
      storage,
    }));
  }
  return firebaseBundlePromise;
}

export default function App() {
  const [isCloudSynced, setIsCloudSynced] = useState<boolean>(true);

  // Users state
  const [users, setUsers] = useState<User[]>(() => {
    const saved = localStorage.getItem('signcraft_users');
    return saved ? JSON.parse(saved) : INITIAL_USERS;
  });

  const [currentUser, setCurrentUser] = useState<User>(() => {
    const savedId = localStorage.getItem('signcraft_current_user_id');
    const found = users.find((u) => u.id === savedId);
    return found || users[0] || INITIAL_USERS[0];
  });

  // Seals state
  const [seals, setSeals] = useState<Seal[]>(() => {
    const saved = localStorage.getItem('signcraft_seals');
    return saved ? JSON.parse(saved) : INITIAL_SEALS;
  });

  // Documents state
  const [documents, setDocuments] = useState<DocumentItem[]>(() => {
    try {
      const saved = localStorage.getItem('signcraft_docs');
      if (saved) {
        const parsed: DocumentItem[] = JSON.parse(saved);
        const hasBenyun = parsed.some((d) => d.id === 'doc-benyun');
        const list = hasBenyun ? parsed : [INITIAL_DOCUMENTS[0], ...parsed];
        return list.map((d) => {
          let content = cleanDocumentContent(d.content);
          if (d.id === 'doc-benyun' && !content.includes('广州奔云')) {
            content = INITIAL_DOCUMENTS[0].content;
          }
          if (d.id === 'doc-001' && (content.includes('border-dashed') || content.includes('sign-dropzone-party-a'))) {
            content = INITIAL_DOCUMENTS[1]?.content || d.content;
          }
          return {
            ...d,
            stamps: rehydrateStampsWithSeals(d.stamps || [], seals),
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
    const saved = localStorage.getItem('signcraft_audit_logs');
    return saved ? JSON.parse(saved) : INITIAL_AUDIT_LOGS;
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
  const sealsRef = useRef<Seal[]>(seals);
  useEffect(() => {
    sealsRef.current = seals;
  }, [seals]);
  const currentDocIdRef = useRef<string>(currentDocId);
  useEffect(() => {
    currentDocIdRef.current = currentDocId;
    try {
      if (currentDocId) {
        localStorage.setItem('signcraft_current_doc_id', currentDocId);
      }
    } catch {}
  }, [currentDocId]);

  // 1 & 2. Deferred Connection Validation & Firestore Real-time Sync (runs right after Page 1 renders, or 1500ms fallback)
  useEffect(() => {
    let cancelled = false;
    let started = false;
    const unsubs: Array<() => void> = [];

    const startSync = () => {
      if (cancelled || started) return;
      started = true;
      window.clearTimeout(fallbackTimer);
      window.removeEventListener('signcraft:first-page-rendered', startSync);
      loadFirebaseBundle()
        .then(({ firebase, firestore, storage }) => {
          if (cancelled) return;
          const { db, handleFirestoreError, OperationType, testConnection } = firebase;
          const { collection, onSnapshot, doc, setDoc } = firestore;
          const { persistDocumentToCloudAndCache } = storage;

          testConnection().then((connected) => {
            if (!cancelled) setIsCloudSynced(connected);
          });

          // A. Users collection listener
          unsubs.push(
            onSnapshot(
              collection(db, 'users'),
              (snapshot) => {
                if (snapshot.empty) {
                  INITIAL_USERS.forEach((u) => {
                    setDoc(doc(db, 'users', u.id), u).catch((err) =>
                      handleFirestoreError(err, OperationType.WRITE, `users/${u.id}`)
                    );
                  });
                } else {
                  const cloudUsers = snapshot.docs.map((d) => d.data() as User);
                  setUsers(cloudUsers);
                }
              },
              (error) => {
                handleFirestoreError(error, OperationType.GET, 'users');
              }
            )
          );

          // B. Seals collection listener
          unsubs.push(
            onSnapshot(
              collection(db, 'seals'),
              (snapshot) => {
                if (snapshot.empty) {
                  INITIAL_SEALS.forEach((s) => {
                    setDoc(doc(db, 'seals', s.id), s).catch((err) =>
                      handleFirestoreError(err, OperationType.WRITE, `seals/${s.id}`)
                    );
                  });
                } else {
                  const cloudSeals = snapshot.docs.map((d) => d.data() as Seal);
                  sealsRef.current = cloudSeals;
                  setSeals(cloudSeals);
                  setDocuments((prev) =>
                    prev.map((docItem) => ({
                      ...docItem,
                      stamps: rehydrateStampsWithSeals(docItem.stamps || [], cloudSeals),
                    }))
                  );
                }
              },
              (error) => {
                handleFirestoreError(error, OperationType.GET, 'seals');
              }
            )
          );

          // C. Documents collection listener
          unsubs.push(
            onSnapshot(
              collection(db, 'documents'),
              (snapshot) => {
                if (snapshot.empty) {
                  INITIAL_DOCUMENTS.forEach((docItem) => {
                    persistDocumentToCloudAndCache(db, docItem).catch((err) =>
                      console.error('Failed seeding initial document:', err)
                    );
                  });
                  return;
                }

                const cloudDocs: DocumentItem[] = snapshot.docs.map((d) => {
                  const data = d.data() as DocumentItem;
                  let content = cleanDocumentContent(data.content);
                  if (data.id === 'doc-benyun' && !content.includes('广州奔云')) {
                    content = INITIAL_DOCUMENTS[0].content;
                  }
                  if (data.id === 'doc-001' && (content.includes('border-dashed') || content.includes('sign-dropzone-party-a'))) {
                    content = INITIAL_DOCUMENTS[1]?.content || data.content;
                  }
                  if (data.id === 'doc-003' && (content.includes('border-dashed') || content.includes('审批确认单'))) {
                    content = INITIAL_DOCUMENTS[3]?.content || data.content;
                  }
                  return {
                    ...data,
                    stamps: rehydrateStampsWithSeals(data.stamps || [], sealsRef.current),
                    content,
                    fileType: inferDocumentFileType(data.fileType, data.title),
                    fileName: data.fileName || data.title,
                  };
                });

                for (const cd of cloudDocs) {
                  pendingUploadIdsRef.current.delete(cd.id);
                }

                const hasBenyun = cloudDocs.some((d) => d.id === 'doc-benyun');
                if (!hasBenyun && !deletingDocIdsRef.current.has('doc-benyun')) {
                  cloudDocs.unshift(INITIAL_DOCUMENTS[0]);
                  persistDocumentToCloudAndCache(db, INITIAL_DOCUMENTS[0]).catch((err) =>
                    console.error('Failed ensuring doc-benyun:', err)
                  );
                }

                setDocuments((prev) => {
                  const merged = mergeCloudAndLocalDocuments(
                    cloudDocs,
                    prev,
                    pendingUploadIdsRef.current,
                    deletingDocIdsRef.current
                  ).map((docItem) => ({
                    ...docItem,
                    stamps: rehydrateStampsWithSeals(docItem.stamps || [], sealsRef.current),
                  }));
                  const nextActiveId = resolveActiveDocId(
                    currentDocIdRef.current,
                    merged,
                    'doc-benyun'
                  );
                  if (nextActiveId && nextActiveId !== currentDocIdRef.current) {
                    setCurrentDocId(nextActiveId);
                  }
                  return merged;
                });
              },
              (error) => {
                handleFirestoreError(error, OperationType.GET, 'documents');
              }
            )
          );

          // D. Audit Records collection listener
          unsubs.push(
            onSnapshot(
              collection(db, 'auditRecords'),
              (snapshot) => {
                if (snapshot.empty) {
                  INITIAL_AUDIT_LOGS.forEach((rec) => {
                    setDoc(doc(db, 'auditRecords', rec.id), rec).catch((err) =>
                      handleFirestoreError(err, OperationType.WRITE, `auditRecords/${rec.id}`)
                    );
                  });
                } else {
                  const cloudRecords = snapshot.docs.map((d) => d.data() as AuditRecord);
                  cloudRecords.sort((a, b) => (b.timestamp > a.timestamp ? 1 : -1));
                  setAuditLogs(cloudRecords);
                }
              },
              (error) => {
                handleFirestoreError(error, OperationType.GET, 'auditRecords');
              }
            )
          );
        })
        .catch((err) => {
          console.error('Failed initializing Firestore background sync:', err);
          if (!cancelled) setIsCloudSynced(false);
        });
    };

    const fallbackTimer = window.setTimeout(startSync, 1500);
    window.addEventListener('signcraft:first-page-rendered', startSync, { once: true });

    return () => {
      cancelled = true;
      window.clearTimeout(fallbackTimer);
      window.removeEventListener('signcraft:first-page-rendered', startSync);
      unsubs.forEach((unsub) => {
        try {
          unsub();
        } catch {}
      });
    };
  }, []);

  // Local storage caching for offline resilience
  useEffect(() => {
    try {
      localStorage.setItem('signcraft_users', JSON.stringify(users));
    } catch {}
  }, [users]);

  useEffect(() => {
    try {
      localStorage.setItem('signcraft_current_user_id', currentUser.id);
    } catch {}
  }, [currentUser]);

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

  // Hydrate rawFileBase64 from IndexedDB / Firestore chunks when active doc lacks in-memory binary
  const hydrateDocumentBinary = async (docId: string): Promise<string | null> => {
    const existing = documents.find((d) => d.id === docId);
    if (existing?.rawFileBase64) return existing.rawFileBase64;
    const localCached = await loadBinaryFromIndexedDB(docId);
    if (localCached) {
      setDocuments((prev) =>
        prev.map((d) => (d.id === docId ? { ...d, rawFileBase64: localCached } : d))
      );
      return localCached;
    }
    const { firebase, storage } = await loadFirebaseBundle();
    const base64 = await storage.fetchAndHydrateDocumentBinary(firebase.db, docId);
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
      activeDoc.id === 'doc-benyun' ||
      activeDoc.id === 'doc-1794308633541' ||
      activeDoc.id === 'doc-001'
    ) {
      return;
    }
    hydrateDocumentBinary(activeDoc.id).catch(console.error);
  }, [currentDocId, documents.length]);

  useEffect(() => {
    try {
      localStorage.setItem('signcraft_audit_logs', JSON.stringify(auditLogs));
    } catch {}
  }, [auditLogs]);

  // Keep currentUser synced if user state changes
  useEffect(() => {
    const refreshed = users.find((u) => u.id === currentUser.id);
    if (refreshed) {
      setCurrentUser(refreshed);
    }
  }, [users, currentUser.id]);

  // Audit Log helper
  const addAuditRecord = (record: Omit<AuditRecord, 'id' | 'timestamp'>) => {
    const newRecord: AuditRecord = {
      ...record,
      id: `audit-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
      timestamp: new Date().toLocaleString(),
    };
    setAuditLogs((prev) => [newRecord, ...prev]);

    void loadFirebaseBundle().then(({ firebase, firestore }) => {
      firestore
        .setDoc(firestore.doc(firebase.db, 'auditRecords', newRecord.id), newRecord)
        .catch((err) =>
          firebase.handleFirestoreError(err, firebase.OperationType.WRITE, `auditRecords/${newRecord.id}`)
        );
    });
  };

  // User Actions
  const handleAddUser = (newUserData: Omit<User, 'id' | 'createdAt'>) => {
    const newUser: User = {
      ...newUserData,
      id: `user-${Date.now()}`,
      createdAt: new Date().toISOString().slice(0, 10),
    };
    setUsers((prev) => [...prev, newUser]);

    void loadFirebaseBundle().then(({ firebase, firestore }) => {
      firestore
        .setDoc(firestore.doc(firebase.db, 'users', newUser.id), newUser)
        .catch((err) =>
          firebase.handleFirestoreError(err, firebase.OperationType.WRITE, `users/${newUser.id}`)
        );
    });

    addAuditRecord({
      docId: '',
      docTitle: '系统用户管理',
      action: 'authorize_user',
      operatorId: currentUser.id,
      operatorName: currentUser.name,
      details: `创建了新用户【${newUser.name}】(${newUser.department} · ${newUser.title}) 并配置印章权限`,
      ipAddress: '124.64.18.23',
      deviceInfo: 'Web Console',
      hash: Math.random().toString(36).substr(2, 12),
    });
  };

  const handleUpdateUserPermissions = (userId: string, sealIds: string[]) => {
    setUsers((prev) =>
      prev.map((u) => (u.id === userId ? { ...u, authorizedSealIds: sealIds } : u))
    );
    const targetUser = users.find((u) => u.id === userId);
    if (targetUser) {
      const updatedUser = { ...targetUser, authorizedSealIds: sealIds };
      void loadFirebaseBundle().then(({ firebase, firestore }) => {
        firestore
          .setDoc(firestore.doc(firebase.db, 'users', userId), updatedUser)
          .catch((err) =>
            firebase.handleFirestoreError(err, firebase.OperationType.WRITE, `users/${userId}`)
          );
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
      hash: Math.random().toString(36).substr(2, 12),
    });
  };

  const handleDeleteUser = (userId: string) => {
    setUsers((prev) => prev.filter((u) => u.id !== userId));
    void loadFirebaseBundle().then(({ firebase, firestore }) => {
      firestore
        .deleteDoc(firestore.doc(firebase.db, 'users', userId))
        .catch((err) =>
          firebase.handleFirestoreError(err, firebase.OperationType.DELETE, `users/${userId}`)
        );
    });
  };

  // Seal Actions
  const handleAddSeal = (newSealData: Omit<Seal, 'id' | 'createdAt' | 'usageCount'>) => {
    const newSeal: Seal = {
      ...newSealData,
      id: `seal-${Date.now()}`,
      createdAt: new Date().toISOString().slice(0, 10),
      usageCount: 0,
    };
    setSeals((prev) => [newSeal, ...prev]);

    void loadFirebaseBundle().then(({ firebase, firestore }) => {
      firestore
        .setDoc(firestore.doc(firebase.db, 'seals', newSeal.id), newSeal)
        .catch((err) =>
          firebase.handleFirestoreError(err, firebase.OperationType.WRITE, `seals/${newSeal.id}`)
        );
    });

    if (newSeal.authorizedUserIds && newSeal.authorizedUserIds.length > 0) {
      setUsers((prev) =>
        prev.map((u) => {
          if (newSeal.authorizedUserIds.includes(u.id) && !u.authorizedSealIds.includes(newSeal.id)) {
            const updated = { ...u, authorizedSealIds: [...u.authorizedSealIds, newSeal.id] };
            void loadFirebaseBundle().then(({ firebase, firestore }) => {
              firestore
                .setDoc(firestore.doc(firebase.db, 'users', u.id), updated)
                .catch((err) =>
                  firebase.handleFirestoreError(err, firebase.OperationType.WRITE, `users/${u.id}`)
                );
            });
            return updated;
          }
          return u;
        })
      );
    }

    addAuditRecord({
      docId: '',
      docTitle: '电子印章库',
      action: 'upload_seal',
      operatorId: currentUser.id,
      operatorName: currentUser.name,
      sealName: newSeal.name,
      details: `由管理员添加了新电子印章【${newSeal.name}】(备案号: ${newSeal.securityCode}) 并授权了 ${newSeal.authorizedUserIds.length} 位用户`,
      ipAddress: '124.64.18.23',
      deviceInfo: 'Web Admin',
      hash: Math.random().toString(36).substr(2, 12),
    });
  };

  const handleUpdateSeal = (updatedSeal: Seal) => {
    setSeals((prev) => prev.map((s) => (s.id === updatedSeal.id ? updatedSeal : s)));
    void loadFirebaseBundle().then(({ firebase, firestore }) => {
      firestore
        .setDoc(firestore.doc(firebase.db, 'seals', updatedSeal.id), updatedSeal)
        .catch((err) =>
          firebase.handleFirestoreError(err, firebase.OperationType.WRITE, `seals/${updatedSeal.id}`)
        );
    });
  };

  const handleDeleteSeal = (sealId: string) => {
    setSeals((prev) => prev.filter((s) => s.id !== sealId));
    void loadFirebaseBundle().then(({ firebase, firestore }) => {
      firestore
        .deleteDoc(firestore.doc(firebase.db, 'seals', sealId))
        .catch((err) =>
          firebase.handleFirestoreError(err, firebase.OperationType.DELETE, `seals/${sealId}`)
        );
    });
  };

  // Document Actions
  const handleUpdateDocumentStamps = (
    docId: string,
    stamps: PlacedStamp[],
    status: DocumentItem['status'],
    auditHash: string
  ) => {
    const targetDoc = documents.find((d) => d.id === docId);
    if (!targetDoc) return;

    const updatedDoc: DocumentItem = {
      ...targetDoc,
      stamps,
      status,
      auditHash,
      updatedAt: new Date().toISOString().slice(0, 10),
    };

    setDocuments((prev) =>
      prev.map((d) => (d.id === docId ? updatedDoc : d))
    );

    void loadFirebaseBundle().then(({ firebase, storage }) => {
      storage
        .persistDocumentToCloudAndCache(firebase.db, updatedDoc)
        .catch((err) => console.error('Failed persisting updated document stamps:', err));
    });

    const usedSealIds = stamps.map((s) => s.sealId);
    setSeals((prev) =>
      prev.map((seal) => {
        if (usedSealIds.includes(seal.id)) {
          const updated = { ...seal, usageCount: seal.usageCount + 1 };
          void loadFirebaseBundle().then(({ firebase, firestore }) => {
            firestore
              .setDoc(firestore.doc(firebase.db, 'seals', seal.id), updated)
              .catch((err) =>
                firebase.handleFirestoreError(err, firebase.OperationType.WRITE, `seals/${seal.id}`)
              );
          });
          return updated;
        }
        return seal;
      })
    );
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

    setDocuments((prev) => [newDoc, ...prev]);
    setCurrentDocId(newDoc.id);
    setActiveTab('workspace');

    void loadFirebaseBundle().then(({ firebase, storage }) => {
      storage
        .persistDocumentToCloudAndCache(firebase.db, newDoc)
        .catch((err) => console.error('Failed persisting created document:', err));
    });

    addAuditRecord({
      docId: newDoc.id,
      docTitle: newDoc.title,
      action: 'create',
      operatorId: currentUser.id,
      operatorName: currentUser.name,
      details: `创建了待签约文件【${newDoc.title}】`,
      ipAddress: '124.64.18.23',
      deviceInfo: 'Web Console',
      hash: Math.random().toString(36).substr(2, 12),
    });
  };

  const handleDeleteDocument = (docId: string) => {
    deletingDocIdsRef.current.add(docId);
    pendingUploadIdsRef.current.delete(docId);
    const targetDoc = documents.find((d) => d.id === docId);

    setDocuments((prev) => prev.filter((d) => d.id !== docId));
    void loadFirebaseBundle().then(({ firebase, storage }) => {
      storage
        .deleteDocumentFromCloudAndCache(firebase.db, docId, targetDoc?.binaryChunkCount || 0)
        .catch((err) => console.error('Failed deleting document:', err));
    });

    if (currentDocId === docId && documents.length > 1) {
      const remaining = documents.filter((d) => d.id !== docId);
      setCurrentDocId(remaining[0].id);
    }
  };

  const handleSelectDocForStamping = (docId: string) => {
    currentDocIdRef.current = docId;
    setCurrentDocId(docId);
    setActiveTab('workspace');
  };

  const pendingDocsCount = documents.filter((d) => d.status === 'pending').length;

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col font-sans text-gray-900 pb-16 md:pb-0">
      {/* Top Header */}
      <Header
        currentUser={currentUser}
        allUsers={users}
        onSelectUser={setCurrentUser}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        isMobilePreview={isMobilePreview}
        onToggleMobilePreview={() => setIsMobilePreview(!isMobilePreview)}
        isCloudSynced={isCloudSynced}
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
          )}

          {activeTab !== 'workspace' && (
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
                  onSwitchUser={setCurrentUser}
                />
              )}

              {activeTab === 'audit' && <AuditLogView logs={auditLogs} />}
            </Suspense>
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
    </div>
  );
}
