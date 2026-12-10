import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  resolveSafeFileInFolder,
  SignCraftSqliteStore,
  StoreAccessError,
} from '../server/sqliteStore.ts';
import { DEFAULT_COMPANY_ID, DEFAULT_COMPANY_NAME, hashPassword } from './authCore.ts';
import type { PlacedStamp } from '../types/index.ts';

function makeTempDataDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'signcraft-sqlite-test-'));
}

test('SQLite store seeds initial admin 黄微/abc123 cleanly without mock business data', () => {
  const dataDir = makeTempDataDir();
  const store = new SignCraftSqliteStore({ dataDir });
  try {
    const authOk = store.authenticate('黄微', 'abc123');
    assert.equal(authOk.ok, true);
    if (authOk.ok) {
      assert.equal(authOk.user.role, 'admin');
      assert.equal(authOk.user.companyId, DEFAULT_COMPANY_ID);
      assert.equal(authOk.user.companyName, DEFAULT_COMPANY_NAME);
      assert.equal(authOk.user.isPlatformAdmin, true);
      assert.equal('passwordHash' in authOk.user, false);
    }

    const authBad = store.authenticate('黄微', 'wrongpass');
    assert.equal(authBad.ok, false);

    assert.equal(store.listUsers().length, 1);
    assert.equal(store.listSeals().length, 0);
    assert.equal(store.listDocuments().length, 0);
    assert.equal(store.listAuditRecords().length, 0);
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
      assert.equal(authRes.user.companyId, DEFAULT_COMPANY_ID);
      assert.equal(authRes.user.isPlatformAdmin, false);
    }
  } finally {
    store2.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Idempotent migration preserves all legacy pre-multi-company records & files under 广州奔云人工智能科技有限公司', () => {
  const dataDir = makeTempDataDir();
  const docsDir = path.join(dataDir, 'documents');
  const sealsDir = path.join(dataDir, 'seals');
  fs.mkdirSync(docsDir, { recursive: true });
  fs.mkdirSync(sealsDir, { recursive: true });
  fs.writeFileSync(path.join(docsDir, 'legacy-doc-1.pdf'), Buffer.from('%PDF-1.4\nlegacy\n'));
  fs.writeFileSync(path.join(sealsDir, 'legacy-seal-1.png'), Buffer.from([137, 80, 78, 71]));

  // Create legacy SQLite tables WITHOUT company_id / is_platform_admin / companies / sessions
  const dbPath = path.join(dataDir, 'signcraft.db');
  const legacyDb = new DatabaseSync(dbPath);
  legacyDb.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      avatar TEXT NOT NULL DEFAULT '👤',
      authorized_seal_ids TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      last_login_at TEXT
    );
    CREATE TABLE seals (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      image_file TEXT NOT NULL DEFAULT '',
      image_url TEXT NOT NULL,
      security_code TEXT NOT NULL DEFAULT '',
      owner_org TEXT NOT NULL DEFAULT '',
      is_transparent INTEGER NOT NULL DEFAULT 1,
      default_width INTEGER NOT NULL DEFAULT 150,
      default_height INTEGER NOT NULL DEFAULT 150,
      authorized_user_ids TEXT NOT NULL DEFAULT '[]',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      usage_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active'
    );
    CREATE TABLE documents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      file_name TEXT NOT NULL DEFAULT '',
      file_type TEXT NOT NULL DEFAULT 'docx',
      doc_number TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT '业务合同',
      stored_file TEXT NOT NULL DEFAULT '',
      file_url TEXT NOT NULL DEFAULT '',
      file_size INTEGER NOT NULL DEFAULT 0,
      content_html TEXT NOT NULL DEFAULT '',
      page_count INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'pending',
      stamps_json TEXT NOT NULL DEFAULT '[]',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      audit_hash TEXT
    );
    CREATE TABLE audit_records (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      doc_id TEXT NOT NULL,
      doc_title TEXT NOT NULL,
      action TEXT NOT NULL,
      operator_id TEXT NOT NULL,
      operator_name TEXT NOT NULL,
      seal_name TEXT,
      details TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '127.0.0.1',
      device_info TEXT NOT NULL DEFAULT '',
      hash TEXT NOT NULL DEFAULT '',
      created_seq INTEGER NOT NULL DEFAULT 0
    );
  `);

  legacyDb
    .prepare(
      `INSERT INTO users (id, username, password_hash, status, name, role, created_at)
       VALUES (?, ?, ?, 'active', ?, ?, '2026-01-01')`
    )
    .run('user-admin', '黄微', hashPassword('custom-pass-99'), '黄微', 'admin');
  legacyDb
    .prepare(
      `INSERT INTO users (id, username, password_hash, status, name, role, created_at)
       VALUES (?, ?, ?, 'active', ?, ?, '2026-01-02')`
    )
    .run('user-legacy-2', 'lisi', hashPassword('pass123'), '李四', 'signer');
  legacyDb
    .prepare(
      `INSERT INTO seals (id, name, type, image_file, image_url, created_at)
       VALUES ('legacy-seal-1', '奔云公章', 'company', 'legacy-seal-1.png', '/api/files/seals/legacy-seal-1.png', '2026-01-02')`
    )
    .run();
  legacyDb
    .prepare(
      `INSERT INTO documents (id, title, file_name, file_type, stored_file, file_url, created_at, updated_at)
       VALUES ('legacy-doc-1', '历史合同.pdf', '历史合同.pdf', 'pdf', 'legacy-doc-1.pdf', '/api/files/documents/legacy-doc-1.pdf', '2026-01-03', '2026-01-03')`
    )
    .run();
  legacyDb
    .prepare(
      `INSERT INTO audit_records (id, timestamp, doc_id, doc_title, action, operator_id, operator_name, details, created_seq)
       VALUES ('legacy-audit-1', '2026-01-03 10:00:00', 'legacy-doc-1', '历史合同.pdf', 'upload', 'user-admin', '黄微', '历史上传', 1)`
    )
    .run();
  legacyDb.close();

  // First open triggers migration
  const migrated1 = new SignCraftSqliteStore({ dataDir });
  try {
    const companies = migrated1.listCompaniesWithAdmins();
    assert.equal(companies.length, 1);
    assert.equal(companies[0].id, DEFAULT_COMPANY_ID);
    assert.equal(companies[0].name, DEFAULT_COMPANY_NAME);

    // Existing admin password preserved and ONLY user-admin is platform admin
    const adminAuth = migrated1.authenticate('黄微', 'custom-pass-99');
    assert.equal(adminAuth.ok, true);
    if (adminAuth.ok) {
      assert.equal(adminAuth.user.isPlatformAdmin, true);
      assert.equal(adminAuth.user.companyId, DEFAULT_COMPANY_ID);
    }

    const legacyUsers = migrated1.listUsers(DEFAULT_COMPANY_ID);
    assert.equal(legacyUsers.length, 2);
    const lisi = legacyUsers.find((u) => u.id === 'user-legacy-2');
    assert.ok(lisi);
    assert.equal(lisi.isPlatformAdmin, false);
    assert.equal(lisi.companyId, DEFAULT_COMPANY_ID);

    assert.equal(migrated1.listSeals(DEFAULT_COMPANY_ID).length, 1);
    assert.equal(migrated1.listDocuments(DEFAULT_COMPANY_ID).length, 1);
    assert.equal(migrated1.listAuditRecords(100, DEFAULT_COMPANY_ID).length, 1);
    assert.equal(migrated1.canCompanyAccessFile('documents', 'legacy-doc-1.pdf', DEFAULT_COMPANY_ID), true);
    assert.equal(migrated1.canCompanyAccessFile('seals', 'legacy-seal-1.png', DEFAULT_COMPANY_ID), true);
  } finally {
    migrated1.close();
  }

  // Second open confirms full idempotency
  const migrated2 = new SignCraftSqliteStore({ dataDir });
  try {
    assert.equal(migrated2.listCompaniesWithAdmins().length, 1);
    assert.equal(migrated2.listUsers(DEFAULT_COMPANY_ID).length, 2);
    assert.equal(migrated2.listSeals(DEFAULT_COMPANY_ID).length, 1);
    assert.equal(migrated2.listDocuments(DEFAULT_COMPANY_ID).length, 1);
    assert.equal(migrated2.listAuditRecords(100, DEFAULT_COMPANY_ID).length, 1);
  } finally {
    migrated2.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Multi-company isolation: tenants cannot read each other data/files, usernames are globally unique, disabling company invalidates sessions', () => {
  const dataDir = makeTempDataDir();
  const store = new SignCraftSqliteStore({ dataDir });
  const pngDataUrl = `data:image/png;base64,${Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 1]).toString('base64')}`;
  const pdfBase64 = Buffer.from('%PDF-1.4\n%Tenant isolation test\n').toString('base64');

  try {
    // Platform admin creates Company B and its first admin
    const compBRes = store.createCompany('朋友科技有限公司');
    if (!compBRes.ok) {
      assert.fail(compBRes.error);
    }
    const compB = compBRes.company;
    assert.equal(compB.status, 'active');

    const bAdminRes = store.createCompanyAdmin(compB.id, {
      username: 'friend_admin',
      password: 'Password123',
      name: '王总',
    });
    if (!bAdminRes.ok) {
      assert.fail(bAdminRes.error);
    }
    const bAdmin = bAdminRes.user;
    assert.equal(bAdmin.companyId, compB.id);
    assert.equal(bAdmin.role, 'admin');
    assert.equal(bAdmin.isPlatformAdmin, false);

    // Globally unique username across companies
    assert.throws(
      () =>
        store.upsertUser(
          {
            id: 'user-dup-1',
            username: '黄微',
            password: 'Password123',
            status: 'active',
            name: '重名用户',
            role: 'signer',
            title: '',
            department: '',
            email: '',
            phone: '',
            avatar: '👤',
            authorizedSealIds: [],
            createdAt: '2026-11-20',
          },
          compB.id
        ),
      (err: unknown) => err instanceof StoreAccessError && err.code === 'CONFLICT'
    );

    // Company A & Company B create their own seals, documents, and audit logs
    const sealA = store.upsertSeal(
      {
        id: 'seal-comp-a',
        name: '奔云合同章',
        type: 'contract',
        imageUrl: pngDataUrl,
        securityCode: 'A001',
        ownerOrg: DEFAULT_COMPANY_NAME,
        isTransparent: true,
        defaultWidth: 160,
        defaultHeight: 160,
        authorizedUserIds: ['user-admin'],
        createdBy: 'user-admin',
        createdAt: '2026-11-20',
        usageCount: 0,
        status: 'active',
      },
      DEFAULT_COMPANY_ID
    );
    const sealB = store.upsertSeal(
      {
        id: 'seal-comp-b',
        name: '朋友科技公章',
        type: 'company',
        imageUrl: pngDataUrl,
        securityCode: 'B001',
        ownerOrg: compB.name,
        isTransparent: true,
        defaultWidth: 160,
        defaultHeight: 160,
        authorizedUserIds: [bAdmin.id],
        createdBy: bAdmin.id,
        createdAt: '2026-11-20',
        usageCount: 0,
        status: 'active',
      },
      compB.id
    );

    const docA = store.upsertDocument(
      {
        id: 'doc-comp-a',
        title: '奔云机密合同.pdf',
        fileName: '奔云机密合同.pdf',
        fileType: 'pdf',
        docNumber: 'A-1',
        category: '商务合同',
        rawFileBase64: pdfBase64,
        content: '',
        pageCount: 1,
        status: 'pending',
        stamps: [],
        createdBy: 'user-admin',
        createdAt: '2026-11-20',
        updatedAt: '2026-11-20',
      },
      DEFAULT_COMPANY_ID
    );
    const docB = store.upsertDocument(
      {
        id: 'doc-comp-b',
        title: '朋友机密合同.pdf',
        fileName: '朋友机密合同.pdf',
        fileType: 'pdf',
        docNumber: 'B-1',
        category: '商务合同',
        rawFileBase64: pdfBase64,
        content: '',
        pageCount: 1,
        status: 'pending',
        stamps: [],
        createdBy: bAdmin.id,
        createdAt: '2026-11-20',
        updatedAt: '2026-11-20',
      },
      compB.id
    );

    // Strict tenant isolation on lists, direct getters, and file ownership
    assert.deepEqual(
      store.listDocuments(DEFAULT_COMPANY_ID).map((d) => d.id),
      ['doc-comp-a']
    );
    assert.deepEqual(
      store.listDocuments(compB.id).map((d) => d.id),
      ['doc-comp-b']
    );
    assert.equal(store.getDocumentById('doc-comp-b', DEFAULT_COMPANY_ID), null);
    assert.equal(store.getDocumentById('doc-comp-a', compB.id), null);
    assert.equal(store.getSealById('seal-comp-b', DEFAULT_COMPANY_ID), null);
    assert.equal(store.getSealById('seal-comp-a', compB.id), null);

    assert.equal(store.canCompanyAccessFile('documents', docA.storedFileName!, DEFAULT_COMPANY_ID), true);
    assert.equal(store.canCompanyAccessFile('documents', docA.storedFileName!, compB.id), false);
    assert.equal(store.canCompanyAccessFile('documents', docB.storedFileName!, DEFAULT_COMPANY_ID), false);
    assert.equal(store.canCompanyAccessFile('seals', sealB.imageFileName!, DEFAULT_COMPANY_ID), false);
    assert.equal(store.canCompanyAccessFile('seals', sealA.imageFileName!, compB.id), false);

    // Company B admin authenticates and gets a session
    const loginB = store.authenticate('friend_admin', 'Password123');
    assert.equal(loginB.ok, true);
    const sessionB = store.createSession(bAdmin.id, compB.id);
    assert.ok(store.getSessionContext(sessionB.token));

    // Disabling Company B immediately invalidates active sessions and blocks fresh logins
    store.updateCompanyStatus(compB.id, 'disabled');
    assert.equal(store.getSessionContext(sessionB.token), null);

    const loginBlocked = store.authenticate('friend_admin', 'Password123');
    assert.equal(loginBlocked.ok, false);
    if (!loginBlocked.ok) {
      assert.equal(loginBlocked.reason, 'company_disabled');
    }
  } finally {
    store.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
