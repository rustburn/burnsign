import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  resolveSafeFileInFolder,
  SignCraftSqliteStore,
} from '../server/sqliteStore.ts';
import type { PlacedStamp } from '../types/index.ts';

function makeTempDataDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'signcraft-sqlite-test-'));
}

test('SQLite store seeds initial admin 黄微/abc123 and writes default seals to uploads/seals folder', () => {
  const dataDir = makeTempDataDir();
  const store = new SignCraftSqliteStore({ dataDir });
  try {
    const authOk = store.authenticate('黄微', 'abc123');
    assert.equal(authOk.ok, true);
    if (authOk.ok) {
      assert.equal(authOk.user.role, 'admin');
      assert.equal('passwordHash' in authOk.user, false);
    }

    const authBad = store.authenticate('黄微', 'wrongpass');
    assert.equal(authBad.ok, false);

    const seals = store.listSeals();
    assert.ok(seals.length >= 5);
    for (const s of seals) {
      assert.ok(s.imageUrl.startsWith('/api/files/seals/'), `Expected file URL, got ${s.imageUrl}`);
      assert.equal(s.imageUrl.startsWith('data:'), false);
      assert.ok(s.imageFileName);
      const diskPath = path.join(store.paths.sealsDir, s.imageFileName!);
      assert.equal(fs.existsSync(diskPath), true, `Expected seal file at ${diskPath}`);
    }
  } finally {
    store.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Uploaded seal image is saved to seals folder and NOT stored inside SQLite', () => {
  const dataDir = makeTempDataDir();
  const store = new SignCraftSqliteStore({ dataDir });
  const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
  const pngDataUrl = `data:image/png;base64,${pngBytes.toString('base64')}`;

  try {
    const saved = store.upsertSeal({
      id: 'seal-upload-test',
      name: '测试上传公章',
      type: 'company',
      imageUrl: pngDataUrl,
      securityCode: '1101089999001',
      ownerOrg: '测试公司',
      isTransparent: true,
      defaultWidth: 160,
      defaultHeight: 160,
      authorizedUserIds: ['user-admin'],
      createdBy: 'user-admin',
      createdAt: '2026-11-17',
      usageCount: 0,
      status: 'active',
    });

    assert.equal(saved.imageFileName, 'seal-upload-test.png');
    assert.ok(saved.imageUrl.startsWith('/api/files/seals/seal-upload-test.png'));

    const diskFile = path.join(store.paths.sealsDir, 'seal-upload-test.png');
    assert.equal(fs.existsSync(diskFile), true);
    assert.deepEqual(fs.readFileSync(diskFile), pngBytes);

    // Inspect raw SQLite row directly to verify zero base64 data URL stored inside SQLite
    const rawDb = new DatabaseSync(store.paths.dbPath);
    const row = rawDb.prepare('SELECT image_file, image_url FROM seals WHERE id = ?').get('seal-upload-test') as {
      image_file: string;
      image_url: string;
    };
    rawDb.close();
    assert.equal(row.image_file, 'seal-upload-test.png');
    assert.equal(row.image_url.includes('data:image'), false);

    // Deleting removes both SQLite row and physical file on disk
    assert.equal(store.deleteSeal('seal-upload-test'), true);
    assert.equal(fs.existsSync(diskFile), false);
    assert.equal(store.getSealById('seal-upload-test'), null);
  } finally {
    store.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Uploaded document binary & signature image are saved to folders and NOT stored inside SQLite', () => {
  const dataDir = makeTempDataDir();
  const store = new SignCraftSqliteStore({ dataDir });
  const fakePdfBytes = Buffer.from('%PDF-1.4\n%SignCraft test binary payload\n', 'utf8');
  const fakePdfBase64 = fakePdfBytes.toString('base64');
  const sigPngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  const sigDataUrl = `data:image/png;base64,${sigPngBytes.toString('base64')}`;

  try {
    const savedDoc = store.upsertDocument({
      id: 'doc-pdf-disk-1',
      title: '测试磁盘合同.pdf',
      fileName: '测试磁盘合同.pdf',
      fileType: 'pdf',
      docNumber: 'HT-TEST-001',
      category: '商务合同',
      content: '<div>fallback <img src="data:image/png;base64,HUGEINLINE" /></div>',
      rawFileBase64: fakePdfBase64,
      pageCount: 2,
      status: 'pending',
      createdAt: '2026-11-17',
      updatedAt: '2026-11-17',
      createdBy: 'user-admin',
      stamps: [],
    });

    assert.equal(savedDoc.storedFileName, 'doc-pdf-disk-1.pdf');
    assert.equal(savedDoc.fileUrl, '/api/files/documents/doc-pdf-disk-1.pdf');
    assert.equal(savedDoc.hasExternalBinary, true);
    assert.equal(savedDoc.rawFileBase64, undefined);

    const diskDocPath = path.join(store.paths.documentsDir, 'doc-pdf-disk-1.pdf');
    assert.equal(fs.existsSync(diskDocPath), true);
    assert.deepEqual(fs.readFileSync(diskDocPath), fakePdfBytes);

    // Place a handwritten signature stamp -> extracted into seals folder, not kept as base64 in SQLite
    const stamp: PlacedStamp = {
      id: 'sig-stamp-1',
      sealId: 'signature-1',
      sealName: '手写签名',
      sealType: 'personal',
      imageUrl: sigDataUrl,
      x: 100,
      y: 200,
      width: 120,
      height: 60,
      rotation: 0,
      opacity: 0.95,
      pageNumber: 1,
      placedByUserId: 'user-admin',
      placedByUserName: '黄微',
      placedAt: '2026-11-17 10:00:00',
      verificationCode: 'V-1234',
      isSignature: true,
    };

    const stamped = store.updateDocumentStamps('doc-pdf-disk-1', [stamp], 'signed', 'hash-abc');
    assert.ok(stamped);
    assert.equal(stamped.status, 'signed');
    assert.ok(stamped.stamps[0].imageUrl.startsWith('/api/files/seals/sig-sig-stamp-1.png'));

    const diskSigPath = path.join(store.paths.sealsDir, 'sig-sig-stamp-1.png');
    assert.equal(fs.existsSync(diskSigPath), true);
    assert.deepEqual(fs.readFileSync(diskSigPath), sigPngBytes);

    // Verify SQLite table contains NO base64 binary or data:image blobs
    const rawDb = new DatabaseSync(store.paths.dbPath);
    const docRow = rawDb
      .prepare('SELECT stored_file, file_url, content_html, stamps_json FROM documents WHERE id = ?')
      .get('doc-pdf-disk-1') as {
      stored_file: string;
      file_url: string;
      content_html: string;
      stamps_json: string;
    };
    rawDb.close();

    assert.equal(docRow.stored_file, 'doc-pdf-disk-1.pdf');
    assert.equal(docRow.file_url, '/api/files/documents/doc-pdf-disk-1.pdf');
    assert.equal(docRow.content_html.includes(fakePdfBase64), false);
    assert.equal(docRow.content_html.includes('data:image/'), false);
    assert.equal(docRow.stamps_json.includes('data:image/'), false);

    // Deleting removes both SQLite row and disk PDF file
    assert.equal(store.deleteDocument('doc-pdf-disk-1'), true);
    assert.equal(fs.existsSync(diskDocPath), false);
    assert.equal(store.getDocumentById('doc-pdf-disk-1'), null);
  } finally {
    store.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('SQLite data persists across store reopen and rejects path traversal filenames', () => {
  const dataDir = makeTempDataDir();
  const store1 = new SignCraftSqliteStore({ dataDir });
  try {
    store1.upsertUser({
      id: 'user-persist-1',
      username: 'zhangsan',
      password: 'secret123',
      status: 'active',
      name: '张三',
      role: 'signer',
      title: '签署员',
      department: '法务部',
      email: 'zs@example.com',
      phone: '13800138000',
      avatar: '🧑‍💼',
      authorizedSealIds: ['seal-company'],
      createdAt: '2026-11-17',
    });
    assert.equal(
      resolveSafeFileInFolder(store1.paths.documentsDir, '../signcraft.db'),
      null
    );
    assert.equal(
      resolveSafeFileInFolder(store1.paths.sealsDir, '../../etc/passwd'),
      null
    );
    assert.ok(
      resolveSafeFileInFolder(store1.paths.sealsDir, 'seal-company.svg')
    );
  } finally {
    store1.close();
  }

  const store2 = new SignCraftSqliteStore({ dataDir });
  try {
    const authRes = store2.authenticate('zhangsan', 'secret123');
    assert.equal(authRes.ok, true);
    if (authRes.ok) {
      assert.equal(authRes.user.name, '张三');
    }
  } finally {
    store2.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
