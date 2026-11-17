import {
  Firestore,
  collection,
  doc,
  getDocs,
  setDoc,
  deleteDoc,
} from 'firebase/firestore';
import type { DocumentItem } from '../types/index.ts';
import { handleFirestoreError, OperationType } from '../firebase.ts';
import {
  prepareDocumentForPersistence,
  reassembleBase64Chunks,
} from './documentStorageCore.ts';

import {
  saveBinaryToIndexedDB,
  loadBinaryFromIndexedDB,
  deleteBinaryFromIndexedDB,
} from './idbCache.ts';

export {
  saveConvertedPdfToIndexedDB,
  loadConvertedPdfFromIndexedDB,
  saveBinaryToIndexedDB,
  loadBinaryFromIndexedDB,
  deleteBinaryFromIndexedDB,
} from './idbCache.ts';

/**
 * Persists a DocumentItem safely across IndexedDB (full binary), Firestore /documents/{docId} (< 1 MiB),
 * and Firestore /documents/{docId}/chunks/{chunk_i} (if binary > 350 KB).
 */
export async function persistDocumentToCloudAndCache(
  firestoreDb: Firestore,
  docItem: DocumentItem
): Promise<void> {
  if (docItem.rawFileBase64) {
    await saveBinaryToIndexedDB(docItem.id, docItem.rawFileBase64);
  }

  const { firestoreDoc, chunks } = prepareDocumentForPersistence(docItem);

  // Write chunks first so any listener sees metadata only after chunks are available (or concurrently)
  if (chunks.length > 0) {
    await Promise.all(
      chunks.map((chunk) =>
        setDoc(doc(firestoreDb, 'documents', docItem.id, 'chunks', `chunk_${chunk.index}`), chunk).catch((err) =>
          handleFirestoreError(err, OperationType.WRITE, `documents/${docItem.id}/chunks/chunk_${chunk.index}`)
        )
      )
    );
  }

  await setDoc(doc(firestoreDb, 'documents', docItem.id), firestoreDoc).catch((err) =>
    handleFirestoreError(err, OperationType.WRITE, `documents/${docItem.id}`)
  );
}

/**
 * Hydrates a document's rawFileBase64 from IndexedDB cache or Firestore chunks subcollection.
 */
export async function fetchAndHydrateDocumentBinary(
  firestoreDb: Firestore,
  docId: string
): Promise<string | null> {
  const localCached = await loadBinaryFromIndexedDB(docId);
  if (localCached) return localCached;

  try {
    const snap = await getDocs(collection(firestoreDb, 'documents', docId, 'chunks'));
    if (snap.empty) return null;
    const chunks = snap.docs.map((d) => {
      const data = d.data() as { index: number; data: string };
      return { index: data.index, data: data.data };
    });
    const fullBase64 = reassembleBase64Chunks(chunks);
    if (fullBase64) {
      await saveBinaryToIndexedDB(docId, fullBase64);
    }
    return fullBase64 || null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `documents/${docId}/chunks`);
    return null;
  }
}

/**
 * Deletes a document, its IndexedDB binary, and any Firestore binary chunks.
 */
export async function deleteDocumentFromCloudAndCache(
  firestoreDb: Firestore,
  docId: string,
  chunkCount: number = 0
): Promise<void> {
  await deleteBinaryFromIndexedDB(docId);

  if (chunkCount > 0) {
    const deletePromises: Promise<void>[] = [];
    for (let i = 0; i < chunkCount; i++) {
      deletePromises.push(
        deleteDoc(doc(firestoreDb, 'documents', docId, 'chunks', `chunk_${i}`)).catch(() => undefined)
      );
    }
    await Promise.all(deletePromises);
  }

  await deleteDoc(doc(firestoreDb, 'documents', docId)).catch((err) =>
    handleFirestoreError(err, OperationType.DELETE, `documents/${docId}`)
  );
}
