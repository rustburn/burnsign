import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AuditRecord,
  Company,
  CompanyAdminSummary,
  CompanyStatus,
  CompanyWithAdmins,
  DocumentFileType,
  DocumentItem,
  PlacedStamp,
  Seal,
  User,
} from '../types/index.ts';
import {
  authenticateUser,
  buildDefaultAdminUser,
  DEFAULT_COMPANY_ID,
  DEFAULT_COMPANY_NAME,
  ensureBootstrapUsers,
  hashPassword,
  INITIAL_ADMIN_ID,
  MIN_PASSWORD_LENGTH,
  validatePasswordChange,
} from '../utils/authCore.ts';
import {
  compactFallbackHtml,
  dehydrateStampsForStorage,
} from '../utils/documentStorageCore.ts';
import {
  normalizeAuditRecord,
  normalizeDocumentRecord,
  normalizeSealRecord,
  normalizeUserRecord,
} from '../utils/dataNormalization.ts';

export interface SqliteStorePaths {
  dataDir: string;
  dbPath: string;
  uploadsDir: string;
  documentsDir: string;
  sealsDir: string;
}

export interface StorageStatusSnapshot {
  engine: 'sqlite';
  dbPath: string;
  documentsDir: string;
  sealsDir: string;
  counts: {
    users: number;
    seals: number;
    documents: number;
    auditRecords: number;
  };
}

export type StoreErrorCode = 'NOT_FOUND' | 'FORBIDDEN' | 'CONFLICT' | 'BAD_REQUEST';

export class StoreAccessError extends Error {
  public readonly code: StoreErrorCode;
  public readonly httpStatus: number;

  constructor(code: StoreErrorCode, message: string) {
    super(message);
    this.name = 'StoreAccessError';
    this.code = code;
    this.httpStatus =
      code === 'NOT_FOUND'
        ? 404
        : code === 'FORBIDDEN'
          ? 403
          : code === 'CONFLICT'
            ? 409
            : 400;
  }
}

export interface SessionContext {
  user: User;
  company: Company;
  expiresAt: string;
}

const SAFE_ID_RE = /[^a-zA-Z0-9_-]/g;
const SAFE_FILENAME_RE = /^[a-zA-Z0-9._-]+$/;
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function resolveStorePaths(customDataDir?: string, customDbPath?: string): SqliteStorePaths {
  const dataDir = path.resolve(
    customDataDir || process.env.SIGNCRAFT_DATA_DIR || path.join(process.cwd(), 'data')
  );
  const dbPath = path.resolve(
    customDbPath || process.env.SIGNCRAFT_DB_PATH || path.join(dataDir, 'signcraft.db')
  );
  const uploadsDir = path.join(dataDir, 'uploads');
  const documentsDir = path.join(uploadsDir, 'documents');
  const sealsDir = path.join(uploadsDir, 'seals');
  return {
    dataDir,
    dbPath,
    uploadsDir,
    documentsDir,
    sealsDir,
  };
}

function sanitizeIdForFilename(id: string, fallbackPrefix: string): string {
  const cleaned = String(id || '').replace(SAFE_ID_RE, '_').replace(/^_+|_+$/g, '');
  if (!cleaned) {
    return `${fallbackPrefix}-${Date.now()}`;
  }
  return cleaned.slice(0, 96);
}

export function resolveSafeFileInFolder(folderDir: string, rawFileName: string): string | null {
  if (!rawFileName || typeof rawFileName !== 'string') return null;
  const trimmed = rawFileName.trim();
  if (
    !trimmed ||
    trimmed === '.' ||
    trimmed === '..' ||
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.includes('..') ||
    !SAFE_FILENAME_RE.test(trimmed)
  ) {
    return null;
  }
  const resolvedFolder = path.resolve(folderDir);
  const resolvedTarget = path.resolve(resolvedFolder, trimmed);
  if (!resolvedTarget.startsWith(resolvedFolder + path.sep)) {
    return null;
  }
  return resolvedTarget;
}

export function getContentTypeForFile(fileName: string): string {
  const ext = path.extname(fileName || '').toLowerCase();
  switch (ext) {
    case '.png':
      return 'image/png';
    case '.svg':
      return 'image/svg+xml; charset=utf-8';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.gif':
      return 'image/gif';
    case '.pdf':
      return 'application/pdf';
    case '.docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case '.doc':
      return 'application/msword';
    case '.xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case '.xls':
      return 'application/vnd.ms-excel';
    default:
      return 'application/octet-stream';
  }
}

function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function decodeDataUrlToBuffer(
  dataUrl: string
): { buffer: Buffer; ext: string } | null {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
    return null;
  }
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx <= 5) return null;

  const meta = dataUrl.slice(5, commaIdx).toLowerCase();
  const payload = dataUrl.slice(commaIdx + 1);
  const isBase64 = meta.includes(';base64');

  let ext = 'png';
  if (meta.includes('image/svg+xml')) ext = 'svg';
  else if (meta.includes('image/jpeg') || meta.includes('image/jpg')) ext = 'jpg';
  else if (meta.includes('image/webp')) ext = 'webp';
  else if (meta.includes('image/gif')) ext = 'gif';
  else if (meta.includes('image/png')) ext = 'png';

  try {
    if (isBase64) {
      const buffer = Buffer.from(payload, 'base64');
      return buffer.length > 0 ? { buffer, ext } : null;
    }
    const decoded = decodeURIComponent(payload);
    const buffer = Buffer.from(decoded, 'utf8');
    return buffer.length > 0 ? { buffer, ext } : null;
  } catch {
    return null;
  }
}

function resolveDocumentExtension(
  fileName?: string,
  fileType?: DocumentFileType,
  rawBuffer?: Buffer
): string {
  if (rawBuffer && rawBuffer.length >= 4 && rawBuffer.subarray(0, 4).toString('ascii') === '%PDF') {
    return 'pdf';
  }
  const extFromName = path.extname(fileName || '').replace('.', '').toLowerCase();
  if (['pdf', 'docx', 'doc', 'xlsx', 'xls'].includes(extFromName)) {
    return extFromName;
  }
  if (fileType === 'pdf') return 'pdf';
  if (fileType === 'xlsx') return 'xlsx';
  if (fileType === 'docx') return 'docx';
  return 'bin';
}

function stripPasswordHashForClient(user: User): User {
  const { passwordHash: _omitted, ...safeUser } = user;
  return safeUser;
}

function extractFileNameFromSealUrl(url?: string): string {
  if (!url || typeof url !== 'string') return '';
  if (!url.startsWith('/api/files/seals/')) return '';
  const cleanPath = url.split('?')[0];
  return path.basename(cleanPath);
}

export class SignCraftSqliteStore {
  public readonly paths: SqliteStorePaths;
  private readonly db: DatabaseSync;

  constructor(options?: { dataDir?: string; dbPath?: string }) {
    this.paths = resolveStorePaths(options?.dataDir, options?.dbPath);
    fs.mkdirSync(this.paths.dataDir, { recursive: true });
    fs.mkdirSync(path.dirname(this.paths.dbPath), { recursive: true });
    fs.mkdirSync(this.paths.documentsDir, { recursive: true });
    fs.mkdirSync(this.paths.sealsDir, { recursive: true });

    this.db = new DatabaseSync(this.paths.dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
    `);
    this.initSchema();
    this.migrateSchema();
    this.seedDefaultsIfEmpty();
    this.backfillFileOwnership();
  }

  public close(): void {
    this.db.close();
  }

  private getTableColumns(tableName: string): Set<string> {
    const rows = this.db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
    return new Set(rows.map((r) => String(r.name)));
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS companies (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL DEFAULT '${DEFAULT_COMPANY_ID}',
        is_platform_admin INTEGER NOT NULL DEFAULT 0,
        username TEXT UNIQUE,
        password_hash TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        department TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        avatar TEXT NOT NULL DEFAULT '🧑‍💼',
        authorized_seal_ids_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        last_login_at TEXT
      );

      CREATE TABLE IF NOT EXISTS seals (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL DEFAULT '${DEFAULT_COMPANY_ID}',
        name TEXT NOT NULL,
        type TEXT NOT NULL,
        image_file TEXT NOT NULL DEFAULT '',
        image_url TEXT NOT NULL DEFAULT '',
        security_code TEXT NOT NULL DEFAULT '',
        owner_org TEXT NOT NULL DEFAULT '',
        is_transparent INTEGER NOT NULL DEFAULT 1,
        default_width INTEGER NOT NULL DEFAULT 155,
        default_height INTEGER NOT NULL DEFAULT 155,
        authorized_user_ids_json TEXT NOT NULL DEFAULT '[]',
        created_by TEXT NOT NULL DEFAULT 'user-admin',
        created_at TEXT NOT NULL,
        usage_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active'
      );

      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        company_id TEXT NOT NULL DEFAULT '${DEFAULT_COMPANY_ID}',
        title TEXT NOT NULL,
        file_name TEXT NOT NULL DEFAULT '',
        file_type TEXT NOT NULL DEFAULT 'docx',
        doc_number TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT '',
        stored_file TEXT NOT NULL DEFAULT '',
        file_url TEXT NOT NULL DEFAULT '',
        file_size INTEGER NOT NULL DEFAULT 0,
        content_html TEXT NOT NULL DEFAULT '',
        page_count INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'pending',
        stamps_json TEXT NOT NULL DEFAULT '[]',
        created_by TEXT NOT NULL DEFAULT 'user-admin',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        audit_hash TEXT
      );

      CREATE TABLE IF NOT EXISTS audit_records (
        id TEXT UNIQUE NOT NULL,
        company_id TEXT NOT NULL DEFAULT '${DEFAULT_COMPANY_ID}',
        timestamp TEXT NOT NULL,
        doc_id TEXT NOT NULL DEFAULT '',
        doc_title TEXT NOT NULL DEFAULT '',
        action TEXT NOT NULL,
        operator_id TEXT NOT NULL DEFAULT '',
        operator_name TEXT NOT NULL DEFAULT '',
        seal_name TEXT,
        details TEXT NOT NULL DEFAULT '',
        ip_address TEXT NOT NULL DEFAULT '',
        device_info TEXT NOT NULL DEFAULT '',
        hash TEXT NOT NULL DEFAULT '',
        created_seq INTEGER PRIMARY KEY AUTOINCREMENT
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        company_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS file_ownership (
        folder TEXT NOT NULL,
        file_name TEXT NOT NULL,
        company_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (folder, file_name)
      );
    `);
  }

  /**
   * Idempotent non-destructive migration for pre-multi-company SQLite databases.
   * Assigns all existing users, seals, documents, and audit records to default company
   * "广州奔云人工智能科技有限公司" and marks only user-admin as platform admin.
   */
  private migrateSchema(): void {
    // 1. Ensure default company exists
    this.db
      .prepare(
        `INSERT OR IGNORE INTO companies (id, name, status, created_at)
         VALUES (?, ?, 'active', '2026-01-01')`
      )
      .run(DEFAULT_COMPANY_ID, DEFAULT_COMPANY_NAME);

    // 2. Add missing multi-tenant columns on existing tables
    const userCols = this.getTableColumns('users');
    if (!userCols.has('company_id')) {
      this.db.exec(
        `ALTER TABLE users ADD COLUMN company_id TEXT NOT NULL DEFAULT '${DEFAULT_COMPANY_ID}'`
      );
    }
    if (!userCols.has('is_platform_admin')) {
      this.db.exec(`ALTER TABLE users ADD COLUMN is_platform_admin INTEGER NOT NULL DEFAULT 0`);
    }

    const sealCols = this.getTableColumns('seals');
    if (!sealCols.has('company_id')) {
      this.db.exec(
        `ALTER TABLE seals ADD COLUMN company_id TEXT NOT NULL DEFAULT '${DEFAULT_COMPANY_ID}'`
      );
    }

    const docCols = this.getTableColumns('documents');
    if (!docCols.has('company_id')) {
      this.db.exec(
        `ALTER TABLE documents ADD COLUMN company_id TEXT NOT NULL DEFAULT '${DEFAULT_COMPANY_ID}'`
      );
    }

    const auditCols = this.getTableColumns('audit_records');
    if (!auditCols.has('company_id')) {
      this.db.exec(
        `ALTER TABLE audit_records ADD COLUMN company_id TEXT NOT NULL DEFAULT '${DEFAULT_COMPANY_ID}'`
      );
    }

    // 3. Backfill any blank/null company_id rows to the default company
    for (const table of ['users', 'seals', 'documents', 'audit_records'] as const) {
      this.db
        .prepare(
          `UPDATE ${table} SET company_id = ? WHERE company_id IS NULL OR TRIM(company_id) = ''`
        )
        .run(DEFAULT_COMPANY_ID);
    }

    // 4. Enforce ONLY user-admin (黄微) as platform admin
    this.db
      .prepare(
        `UPDATE users SET is_platform_admin = CASE WHEN id = ? THEN 1 ELSE 0 END`
      )
      .run(INITIAL_ADMIN_ID);

    // 5. Indexes for tenant-scoped lookups and session management
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_users_company ON users(company_id);
      CREATE INDEX IF NOT EXISTS idx_seals_company ON seals(company_id);
      CREATE INDEX IF NOT EXISTS idx_documents_company ON documents(company_id);
      CREATE INDEX IF NOT EXISTS idx_audit_company ON audit_records(company_id, created_seq DESC);
      CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_company ON sessions(company_id);
      CREATE INDEX IF NOT EXISTS idx_file_ownership_company ON file_ownership(company_id);
    `);

    try {
      this.db.exec(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users(LOWER(TRIM(username))) WHERE username IS NOT NULL AND TRIM(username) != ''`
      );
    } catch {
      // Existing legacy database may contain case-colliding usernames; application-level checks still enforce uniqueness on writes
    }
  }

  private backfillFileOwnership(): void {
    const nowIso = new Date().toISOString();
    const insertStmt = this.db.prepare(
      `INSERT OR IGNORE INTO file_ownership (folder, file_name, company_id, created_at)
       VALUES (?, ?, ?, ?)`
    );

    const docRows = this.db
      .prepare(`SELECT company_id, stored_file, stamps_json FROM documents`)
      .all() as Array<{ company_id: string; stored_file: string; stamps_json: string }>;
    for (const row of docRows) {
      const companyId = (row.company_id || '').trim() || DEFAULT_COMPANY_ID;
      if (row.stored_file) {
        insertStmt.run('documents', row.stored_file, companyId, nowIso);
      }
      if (row.stamps_json) {
        try {
          const stamps = JSON.parse(row.stamps_json);
          if (Array.isArray(stamps)) {
            for (const st of stamps) {
              const fileName = extractFileNameFromSealUrl(st?.imageUrl);
              if (fileName) {
                insertStmt.run('seals', fileName, companyId, nowIso);
              }
            }
          }
        } catch {
          // Ignore malformed legacy stamps JSON
        }
      }
    }

    const sealRows = this.db
      .prepare(`SELECT company_id, image_file, image_url FROM seals`)
      .all() as Array<{ company_id: string; image_file: string; image_url: string }>;
    for (const row of sealRows) {
      const companyId = (row.company_id || '').trim() || DEFAULT_COMPANY_ID;
      const fileName = row.image_file || extractFileNameFromSealUrl(row.image_url);
      if (fileName) {
        insertStmt.run('seals', fileName, companyId, nowIso);
      }
    }

    // Any remaining legacy files on disk without ownership record belong to the default company
    for (const [folder, dirPath] of [
      ['documents', this.paths.documentsDir],
      ['seals', this.paths.sealsDir],
    ] as const) {
      try {
        const entries = fs.readdirSync(dirPath);
        for (const entry of entries) {
          if (SAFE_FILENAME_RE.test(entry)) {
            insertStmt.run(folder, entry, DEFAULT_COMPANY_ID, nowIso);
          }
        }
      } catch {
        // Non-fatal
      }
    }
  }

  private recordFileOwnership(
    folder: 'documents' | 'seals',
    fileName: string,
    companyId: string
  ): void {
    if (!fileName || !SAFE_FILENAME_RE.test(fileName)) return;
    this.db
      .prepare(
        `INSERT INTO file_ownership (folder, file_name, company_id, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(folder, file_name) DO UPDATE SET company_id = excluded.company_id`
      )
      .run(folder, fileName, companyId, new Date().toISOString());
  }

  private removeFileOwnership(folder: 'documents' | 'seals', fileName: string): void {
    if (!fileName) return;
    this.db
      .prepare(`DELETE FROM file_ownership WHERE folder = ? AND file_name = ?`)
      .run(folder, fileName);
  }

  public canCompanyAccessFile(
    folder: 'documents' | 'seals',
    fileName: string,
    companyId: string
  ): boolean {
    if (!fileName || !companyId) return false;
    const row = this.db
      .prepare(`SELECT company_id FROM file_ownership WHERE folder = ? AND file_name = ?`)
      .get(folder, fileName) as { company_id?: string } | undefined;
    if (row?.company_id) {
      return row.company_id === companyId;
    }

    // Fallback check against active DB records in case of legacy external file
    if (folder === 'documents') {
      const doc = this.db
        .prepare(`SELECT company_id FROM documents WHERE stored_file = ? LIMIT 1`)
        .get(fileName) as { company_id?: string } | undefined;
      return doc?.company_id === companyId;
    }
    const seal = this.db
      .prepare(`SELECT company_id FROM seals WHERE image_file = ? LIMIT 1`)
      .get(fileName) as { company_id?: string } | undefined;
    return seal?.company_id === companyId;
  }

  private getCount(
    table: 'users' | 'seals' | 'documents' | 'audit_records',
    companyId?: string
  ): number {
    if (companyId) {
      const row = this.db
        .prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE company_id = ?`)
        .get(companyId) as { cnt: number };
      return Number(row?.cnt || 0);
    }
    const row = this.db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as { cnt: number };
    return Number(row?.cnt || 0);
  }

  private seedDefaultsIfEmpty(): void {
    const userCount = this.getCount('users');
    if (userCount === 0) {
      this.upsertUserInternal(buildDefaultAdminUser([]), DEFAULT_COMPANY_ID, {
        allowPlatformAdminFlag: true,
        skipUsernameConflictCheck: true,
      });
    } else {
      const existing = this.listUsersWithHash();
      const ensured = ensureBootstrapUsers(existing);
      if (ensured.changed) {
        for (const u of ensured.users) {
          this.upsertUserInternal(u, u.companyId || DEFAULT_COMPANY_ID, {
            allowPlatformAdminFlag: u.id === INITIAL_ADMIN_ID,
            skipUsernameConflictCheck: true,
          });
        }
      }
    }
  }

  public getStatus(companyId?: string): StorageStatusSnapshot {
    return {
      engine: 'sqlite',
      dbPath: this.paths.dbPath,
      documentsDir: this.paths.documentsDir,
      sealsDir: this.paths.sealsDir,
      counts: {
        users: this.getCount('users', companyId),
        seals: this.getCount('seals', companyId),
        documents: this.getCount('documents', companyId),
        auditRecords: this.getCount('audit_records', companyId),
      },
    };
  }

  // -------------------- Companies (Platform Admin Only) --------------------

  private rowToCompany(row: Record<string, unknown>): Company {
    return {
      id: String(row.id),
      name: String(row.name),
      status: row.status === 'disabled' ? 'disabled' : 'active',
      createdAt: String(row.created_at || '2026-01-01'),
    };
  }

  public getCompanyById(companyId: string): Company | null {
    const row = this.db.prepare(`SELECT * FROM companies WHERE id = ?`).get(companyId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToCompany(row) : null;
  }

  /**
   * Returns ONLY company metadata (id, name, status, createdAt) and company admin login accounts.
   * Never exposes documents, seals, files, or audit logs of any company.
   */
  public listCompaniesWithAdmins(): CompanyWithAdmins[] {
    const companyRows = this.db
      .prepare(`SELECT id, name, status, created_at FROM companies ORDER BY created_at ASC, rowid ASC`)
      .all() as Array<Record<string, unknown>>;

    const adminRows = this.db
      .prepare(
        `SELECT id, company_id, username, name, status, created_at
         FROM users
         WHERE role = 'admin'
         ORDER BY created_at ASC, rowid ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const adminsByCompany = new Map<string, CompanyAdminSummary[]>();
    for (const r of adminRows) {
      const cid = String(r.company_id || DEFAULT_COMPANY_ID);
      const list = adminsByCompany.get(cid) || [];
      list.push({
        id: String(r.id),
        username: String(r.username || r.name || ''),
        name: String(r.name || r.username || ''),
        status: r.status === 'disabled' ? 'disabled' : 'active',
        createdAt: String(r.created_at || ''),
      });
      adminsByCompany.set(cid, list);
    }

    return companyRows.map((row) => {
      const company = this.rowToCompany(row);
      return {
        ...company,
        adminAccounts: adminsByCompany.get(company.id) || [],
      };
    });
  }

  public createCompany(nameInput: string):
    | { ok: true; company: Company }
    | { ok: false; error: string; httpStatus: number } {
    const cleanName = String(nameInput || '').trim();
    if (cleanName.length < 2) {
      return { ok: false, error: '公司名称至少需要 2 个字符', httpStatus: 400 };
    }
    if (cleanName.length > 100) {
      return { ok: false, error: '公司名称不能超过 100 个字符', httpStatus: 400 };
    }

    const dup = this.db
      .prepare(`SELECT id FROM companies WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1`)
      .get(cleanName) as { id?: string } | undefined;
    if (dup) {
      return { ok: false, error: `公司「${cleanName}」已存在`, httpStatus: 409 };
    }

    const id = `company-${Date.now()}-${randomBytes(3).toString('hex')}`;
    const createdAt = new Date().toISOString().slice(0, 10);
    this.db
      .prepare(
        `INSERT INTO companies (id, name, status, created_at) VALUES (?, ?, 'active', ?)`
      )
      .run(id, cleanName, createdAt);

    return {
      ok: true,
      company: { id, name: cleanName, status: 'active', createdAt },
    };
  }

  public updateCompanyStatus(
    companyId: string,
    status: CompanyStatus
  ): { ok: true; company: Company } | { ok: false; error: string; httpStatus: number } {
    const existing = this.getCompanyById(companyId);
    if (!existing) {
      return { ok: false, error: '目标公司不存在', httpStatus: 404 };
    }
    const safeStatus: CompanyStatus = status === 'disabled' ? 'disabled' : 'active';
    if (companyId === DEFAULT_COMPANY_ID && safeStatus === 'disabled') {
      return { ok: false, error: '不能停用平台默认主体公司', httpStatus: 400 };
    }

    this.db
      .prepare(`UPDATE companies SET status = ? WHERE id = ?`)
      .run(safeStatus, companyId);

    if (safeStatus === 'disabled') {
      this.deleteSessionsForCompany(companyId);
    }

    return {
      ok: true,
      company: { ...existing, status: safeStatus },
    };
  }

  public createCompanyAdmin(
    companyId: string,
    input: {
      name: string;
      username: string;
      password: string;
      phone?: string;
      email?: string;
      title?: string;
      department?: string;
    }
  ): { ok: true; user: User } | { ok: false; error: string; httpStatus: number } {
    const company = this.getCompanyById(companyId);
    if (!company) {
      return { ok: false, error: '目标公司不存在', httpStatus: 404 };
    }

    const cleanName = String(input.name || '').trim();
    const cleanUsername = String(input.username || '').trim();
    const password = String(input.password || '');

    if (!cleanName) {
      return { ok: false, error: '请输入管理员姓名', httpStatus: 400 };
    }
    if (cleanUsername.length < 2) {
      return { ok: false, error: '登录账号至少需要 2 个字符', httpStatus: 400 };
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      return {
        ok: false,
        error: `初始登录密码长度至少为 ${MIN_PASSWORD_LENGTH} 位`,
        httpStatus: 400,
      };
    }
    if (this.isUsernameTaken(cleanUsername)) {
      return {
        ok: false,
        error: `登录账号「${cleanUsername}」已被占用，请更换其他全局唯一账号`,
        httpStatus: 409,
      };
    }

    const newAdminId = `user-admin-${Date.now()}-${randomBytes(3).toString('hex')}`;
    const createdAt = new Date().toISOString().slice(0, 10);

    const created = this.upsertUserInternal(
      {
        id: newAdminId,
        companyId,
        isPlatformAdmin: false,
        username: cleanUsername,
        password,
        status: 'active',
        name: cleanName,
        role: 'admin',
        title: (input.title || '').trim() || '公司管理员',
        department: (input.department || '').trim() || '管理部',
        email: (input.email || '').trim(),
        phone: (input.phone || '').trim(),
        avatar: '👨‍💼',
        authorizedSealIds: [],
        createdAt,
      },
      companyId,
      { allowPlatformAdminFlag: false }
    );

    return { ok: true, user: created };
  }

  public resetCompanyAdminPassword(
    companyId: string,
    adminUserId: string,
    newPassword: string
  ): { ok: true } | { ok: false; error: string; httpStatus: number } {
    const company = this.getCompanyById(companyId);
    if (!company) {
      return { ok: false, error: '目标公司不存在', httpStatus: 404 };
    }
    if (!newPassword || newPassword.length < MIN_PASSWORD_LENGTH) {
      return {
        ok: false,
        error: `新密码长度至少需要 ${MIN_PASSWORD_LENGTH} 位字符`,
        httpStatus: 400,
      };
    }

    const target = this.db
      .prepare(`SELECT id, company_id, role FROM users WHERE id = ? AND company_id = ?`)
      .get(adminUserId, companyId) as { id?: string; company_id?: string; role?: string } | undefined;

    if (!target || target.role !== 'admin') {
      return { ok: false, error: '该公司下未找到对应的公司管理员账号', httpStatus: 404 };
    }

    const nextHash = hashPassword(newPassword);
    this.db
      .prepare(`UPDATE users SET password_hash = ? WHERE id = ? AND company_id = ?`)
      .run(nextHash, adminUserId, companyId);
    this.deleteSessionsForUser(adminUserId);
    return { ok: true };
  }

  // -------------------- Server-Side Sessions --------------------

  public createSession(
    userId: string,
    companyId: string,
    ttlMs: number = DEFAULT_SESSION_TTL_MS
  ): { token: string; expiresAt: string } {
    const token = randomBytes(32).toString('hex');
    const tokenHash = hashSessionToken(token);
    const now = Date.now();
    const createdAt = new Date(now).toISOString();
    const expiresAt = new Date(now + ttlMs).toISOString();

    // Opportunistically clean expired sessions
    this.db.prepare(`DELETE FROM sessions WHERE expires_at <= ?`).run(createdAt);

    this.db
      .prepare(
        `INSERT INTO sessions (token_hash, user_id, company_id, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(tokenHash, userId, companyId, createdAt, expiresAt);

    return { token, expiresAt };
  }

  public getSessionContext(token: string): SessionContext | null {
    if (!token || typeof token !== 'string') return null;
    const tokenHash = hashSessionToken(token);
    const sessionRow = this.db
      .prepare(`SELECT token_hash, user_id, company_id, expires_at FROM sessions WHERE token_hash = ?`)
      .get(tokenHash) as
      | { token_hash: string; user_id: string; company_id: string; expires_at: string }
      | undefined;

    if (!sessionRow) return null;

    if (Date.parse(sessionRow.expires_at) <= Date.now()) {
      this.db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
      return null;
    }

    const userRow = this.db
      .prepare(`SELECT * FROM users WHERE id = ?`)
      .get(sessionRow.user_id) as Record<string, unknown> | undefined;
    if (!userRow) {
      this.db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
      return null;
    }

    const fullUser = this.rowToUser(userRow);
    if (!fullUser || fullUser.status === 'disabled') {
      this.db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
      return null;
    }

    const companyId = fullUser.companyId || DEFAULT_COMPANY_ID;
    const company = this.getCompanyById(companyId);
    if (!company || company.status === 'disabled') {
      this.db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
      return null;
    }

    return {
      user: {
        ...stripPasswordHashForClient(fullUser),
        companyId: company.id,
        companyName: company.name,
        isPlatformAdmin: fullUser.id === INITIAL_ADMIN_ID,
      },
      company,
      expiresAt: sessionRow.expires_at,
    };
  }

  public deleteSession(token: string): void {
    if (!token) return;
    this.db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(hashSessionToken(token));
  }

  public deleteSessionsForUser(userId: string): void {
    this.db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
  }

  public deleteSessionsForCompany(companyId: string): void {
    this.db.prepare(`DELETE FROM sessions WHERE company_id = ?`).run(companyId);
  }

  // -------------------- Users & Auth --------------------

  public isUsernameTaken(username: string, excludeUserId?: string): boolean {
    const clean = String(username || '').trim();
    if (!clean) return false;
    const row = excludeUserId
      ? (this.db
          .prepare(
            `SELECT id FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM(?)) AND id != ? LIMIT 1`
          )
          .get(clean, excludeUserId) as { id?: string } | undefined)
      : (this.db
          .prepare(`SELECT id FROM users WHERE LOWER(TRIM(username)) = LOWER(TRIM(?)) LIMIT 1`)
          .get(clean) as { id?: string } | undefined);
    return Boolean(row?.id);
  }

  private rowToUser(row: Record<string, unknown>, companyNameMap?: Map<string, string>): User | null {
    let sealIds: string[] = [];
    try {
      const parsed = JSON.parse(String(row.authorized_seal_ids_json || '[]'));
      if (Array.isArray(parsed)) sealIds = parsed;
    } catch {
      sealIds = [];
    }
    const companyId = String(row.company_id || DEFAULT_COMPANY_ID).trim() || DEFAULT_COMPANY_ID;
    const companyName = companyNameMap?.get(companyId);

    return normalizeUserRecord({
      id: row.id,
      companyId,
      companyName,
      isPlatformAdmin: String(row.id) === INITIAL_ADMIN_ID && Boolean(row.is_platform_admin),
      username: row.username || undefined,
      passwordHash: row.password_hash || undefined,
      status: row.status,
      name: row.name,
      role: row.role,
      title: row.title,
      department: row.department,
      email: row.email,
      phone: row.phone,
      avatar: row.avatar,
      authorizedSealIds: sealIds,
      createdAt: row.created_at,
      lastLoginAt: row.last_login_at || undefined,
    });
  }

  private buildCompanyNameMap(): Map<string, string> {
    const rows = this.db.prepare(`SELECT id, name FROM companies`).all() as Array<{
      id: string;
      name: string;
    }>;
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  private listUsersWithHash(companyId?: string): User[] {
    const companyNames = this.buildCompanyNameMap();
    const rows = companyId
      ? (this.db
          .prepare('SELECT * FROM users WHERE company_id = ? ORDER BY created_at ASC, rowid ASC')
          .all(companyId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM users ORDER BY created_at ASC, rowid ASC')
          .all() as Array<Record<string, unknown>>);
    return rows.map((r) => this.rowToUser(r, companyNames)).filter((u): u is User => u !== null);
  }

  public listUsers(companyId?: string): User[] {
    return this.listUsersWithHash(companyId).map(stripPasswordHashForClient);
  }

  public getUserById(userId: string, companyId?: string): User | null {
    const row = companyId
      ? (this.db
          .prepare('SELECT * FROM users WHERE id = ? AND company_id = ?')
          .get(userId, companyId) as Record<string, unknown> | undefined)
      : (this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
          | Record<string, unknown>
          | undefined);
    if (!row) return null;
    const companyNames = this.buildCompanyNameMap();
    const u = this.rowToUser(row, companyNames);
    return u ? stripPasswordHashForClient(u) : null;
  }

  private validateSealIdsBelongToCompany(sealIds: string[], companyId: string): void {
    if (!Array.isArray(sealIds) || sealIds.length === 0) return;
    const uniqueIds = Array.from(new Set(sealIds.filter((s) => typeof s === 'string' && s.trim().length > 0)));
    for (const sealId of uniqueIds) {
      const row = this.db
        .prepare(`SELECT company_id FROM seals WHERE id = ?`)
        .get(sealId) as { company_id?: string } | undefined;
      if (row && row.company_id !== companyId) {
        throw new StoreAccessError('NOT_FOUND', '无法授权其他公司的印章');
      }
    }
  }

  private validateUserIdsBelongToCompany(userIds: string[], companyId: string): void {
    if (!Array.isArray(userIds) || userIds.length === 0) return;
    const uniqueIds = Array.from(new Set(userIds.filter((s) => typeof s === 'string' && s.trim().length > 0)));
    for (const userId of uniqueIds) {
      const row = this.db
        .prepare(`SELECT company_id FROM users WHERE id = ?`)
        .get(userId) as { company_id?: string } | undefined;
      if (row && row.company_id !== companyId) {
        throw new StoreAccessError('NOT_FOUND', '无法授权其他公司的用户');
      }
    }
  }

  private upsertUserInternal(
    userInput: User & { password?: string },
    targetCompanyId?: string,
    options?: { allowPlatformAdminFlag?: boolean; skipUsernameConflictCheck?: boolean }
  ): User {
    const existingRow = this.db
      .prepare('SELECT id, company_id, is_platform_admin, password_hash FROM users WHERE id = ?')
      .get(userInput.id) as
      | { id: string; company_id: string; is_platform_admin: number; password_hash?: string }
      | undefined;

    const resolvedCompanyId =
      targetCompanyId || existingRow?.company_id || userInput.companyId || DEFAULT_COMPANY_ID;

    // Strict cross-company protection: cannot overwrite a user belonging to another company
    if (existingRow && existingRow.company_id !== resolvedCompanyId) {
      throw new StoreAccessError('NOT_FOUND', '目标用户不存在');
    }

    const resolvedHash =
      userInput.password && userInput.password.length >= MIN_PASSWORD_LENGTH
        ? hashPassword(userInput.password)
        : userInput.passwordHash || existingRow?.password_hash || undefined;

    const cleanUsername = (userInput.username || userInput.name || '').trim();
    if (!cleanUsername) {
      throw new StoreAccessError('BAD_REQUEST', '登录账号不能为空');
    }

    if (!options?.skipUsernameConflictCheck && this.isUsernameTaken(cleanUsername, userInput.id)) {
      throw new StoreAccessError(
        'CONFLICT',
        `登录账号「${cleanUsername}」已被占用，请更换其他账号`
      );
    }

    const authorizedSealIds = Array.isArray(userInput.authorizedSealIds)
      ? userInput.authorizedSealIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    this.validateSealIdsBelongToCompany(authorizedSealIds, resolvedCompanyId);

    const isPlatformAdmin =
      userInput.id === INITIAL_ADMIN_ID &&
      (options?.allowPlatformAdminFlag || Boolean(existingRow?.is_platform_admin));

    // Platform admin account cannot be disabled or demoted
    const nextStatus =
      userInput.id === INITIAL_ADMIN_ID
        ? 'active'
        : userInput.status === 'disabled'
          ? 'disabled'
          : 'active';
    const nextRole = userInput.id === INITIAL_ADMIN_ID ? 'admin' : userInput.role;

    const normalized = normalizeUserRecord({
      ...userInput,
      companyId: resolvedCompanyId,
      isPlatformAdmin,
      username: cleanUsername,
      role: nextRole,
      status: nextStatus,
      authorizedSealIds,
      passwordHash: resolvedHash,
    });
    if (!normalized) {
      throw new StoreAccessError('BAD_REQUEST', '用户数据格式无效');
    }

    this.db
      .prepare(
        `INSERT INTO users (
          id, company_id, is_platform_admin, username, password_hash, status, name, role, title, department,
          email, phone, avatar, authorized_seal_ids_json, created_at, last_login_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          username = excluded.username,
          password_hash = COALESCE(excluded.password_hash, users.password_hash),
          status = excluded.status,
          name = excluded.name,
          role = excluded.role,
          title = excluded.title,
          department = excluded.department,
          email = excluded.email,
          phone = excluded.phone,
          avatar = excluded.avatar,
          authorized_seal_ids_json = excluded.authorized_seal_ids_json,
          last_login_at = COALESCE(excluded.last_login_at, users.last_login_at)`
      )
      .run(
        normalized.id,
        resolvedCompanyId,
        isPlatformAdmin ? 1 : 0,
        cleanUsername,
        normalized.passwordHash || null,
        normalized.status || 'active',
        normalized.name,
        normalized.role,
        normalized.title || '',
        normalized.department || '',
        normalized.email || '',
        normalized.phone || '',
        normalized.avatar || '🧑‍💼',
        JSON.stringify(normalized.authorizedSealIds || []),
        normalized.createdAt || new Date().toISOString().slice(0, 10),
        normalized.lastLoginAt || null
      );

    if (normalized.status === 'disabled') {
      this.deleteSessionsForUser(normalized.id);
    }

    return this.getUserById(normalized.id, resolvedCompanyId)!;
  }

  public upsertUser(userInput: User & { password?: string }, companyId?: string): User {
    return this.upsertUserInternal(userInput, companyId);
  }

  public updateUserPermissions(
    userId: string,
    sealIds: string[],
    companyId?: string
  ): User | null {
    const existing = this.getUserById(userId, companyId);
    if (!existing) return null;
    const effectiveCompanyId = companyId || existing.companyId || DEFAULT_COMPANY_ID;
    const cleanIds = Array.isArray(sealIds)
      ? sealIds.filter((s): s is string => typeof s === 'string' && s.length > 0)
      : [];
    this.validateSealIdsBelongToCompany(cleanIds, effectiveCompanyId);
    const info = this.db
      .prepare('UPDATE users SET authorized_seal_ids_json = ? WHERE id = ? AND company_id = ?')
      .run(JSON.stringify(cleanIds), userId, effectiveCompanyId);
    if (info.changes === 0) return null;
    return this.getUserById(userId, effectiveCompanyId);
  }

  public updateUserStatus(
    userId: string,
    status: 'active' | 'disabled',
    companyId?: string
  ): User | null {
    if (userId === INITIAL_ADMIN_ID && status === 'disabled') {
      throw new StoreAccessError('FORBIDDEN', '不能停用平台管理员账号');
    }
    const safeStatus = status === 'disabled' ? 'disabled' : 'active';
    const info = companyId
      ? this.db
          .prepare('UPDATE users SET status = ? WHERE id = ? AND company_id = ?')
          .run(safeStatus, userId, companyId)
      : this.db.prepare('UPDATE users SET status = ? WHERE id = ?').run(safeStatus, userId);
    if (info.changes === 0) return null;
    if (safeStatus === 'disabled') {
      this.deleteSessionsForUser(userId);
    }
    return this.getUserById(userId, companyId);
  }

  public authenticate(account: string, password: string):
    | { ok: true; user: User; company: Company }
    | { ok: false; reason: string; message: string } {
    const allUsers = this.listUsersWithHash();
    const res = authenticateUser(allUsers, account, password);
    if (!res.ok) {
      return { ok: false, reason: res.reason, message: res.message };
    }

    const companyId = res.user.companyId || DEFAULT_COMPANY_ID;
    const company = this.getCompanyById(companyId);
    if (!company || company.status === 'disabled') {
      return {
        ok: false,
        reason: 'company_disabled',
        message: '所属公司已被停用，请联系平台管理员',
      };
    }

    const nowIso = new Date().toISOString();
    this.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso, res.user.id);
    const refreshed =
      this.getUserById(res.user.id, company.id) || stripPasswordHashForClient(res.user);
    return {
      ok: true,
      user: {
        ...refreshed,
        companyId: company.id,
        companyName: company.name,
        isPlatformAdmin: res.user.id === INITIAL_ADMIN_ID,
        lastLoginAt: nowIso,
      },
      company,
    };
  }

  public changeOwnPassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    confirmPassword: string
  ): { valid: true } | { valid: false; error: string } {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      return { valid: false, error: '当前账号不存在' };
    }
    const user = this.rowToUser(row);
    if (!user) {
      return { valid: false, error: '当前账号数据异常' };
    }
    const validation = validatePasswordChange({
      user,
      currentPassword,
      newPassword,
      confirmPassword,
    });
    if (!validation.valid) {
      return validation;
    }
    this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(validation.newHash, userId);
    return { valid: true };
  }

  public resetUserPassword(
    userId: string,
    newPassword: string,
    companyId?: string
  ): { ok: true } | { ok: false; error: string; httpStatus?: number } {
    if (!newPassword || newPassword.length < MIN_PASSWORD_LENGTH) {
      return {
        ok: false,
        error: `新密码长度至少需要 ${MIN_PASSWORD_LENGTH} 位字符`,
        httpStatus: 400,
      };
    }
    const nextHash = hashPassword(newPassword);
    const info = companyId
      ? this.db
          .prepare('UPDATE users SET password_hash = ? WHERE id = ? AND company_id = ?')
          .run(nextHash, userId, companyId)
      : this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, userId);
    if (info.changes === 0) {
      return { ok: false, error: '目标用户不存在', httpStatus: 404 };
    }
    this.deleteSessionsForUser(userId);
    return { ok: true };
  }

  public deleteUser(userId: string, companyId?: string): boolean {
    if (userId === INITIAL_ADMIN_ID) {
      throw new StoreAccessError('FORBIDDEN', '不能删除平台管理员账号');
    }
    const info = companyId
      ? this.db.prepare('DELETE FROM users WHERE id = ? AND company_id = ?').run(userId, companyId)
      : this.db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    if (Number(info.changes) > 0) {
      this.deleteSessionsForUser(userId);
      return true;
    }
    return false;
  }

  // -------------------- Seals (images stored strictly in uploads/seals/) --------------------

  private removeExistingSealFilesExcept(safePrefix: string, keepFileName: string): void {
    try {
      const entries = fs.readdirSync(this.paths.sealsDir);
      for (const entry of entries) {
        if (entry === keepFileName) continue;
        if (entry.startsWith(`${safePrefix}.`)) {
          const target = resolveSafeFileInFolder(this.paths.sealsDir, entry);
          if (target) fs.rmSync(target, { force: true });
          this.removeFileOwnership('seals', entry);
        }
      }
    } catch {
      // Non-fatal cleanup error
    }
  }

  private saveImageDataUrlToSealsFolder(
    fileBasePrefix: string,
    imageUrl: string,
    companyId: string,
    existingFileName?: string
  ): { imageFileName: string; imageUrl: string } {
    const decoded = decodeDataUrlToBuffer(imageUrl);
    if (decoded) {
      const safePrefix = sanitizeIdForFilename(fileBasePrefix, 'seal');
      const fileName = `${safePrefix}.${decoded.ext}`;
      const targetPath = resolveSafeFileInFolder(this.paths.sealsDir, fileName);
      if (!targetPath) {
        throw new Error('Invalid seal image target filename');
      }
      fs.writeFileSync(targetPath, decoded.buffer);
      this.removeExistingSealFilesExcept(safePrefix, fileName);
      this.recordFileOwnership('seals', fileName, companyId);
      return {
        imageFileName: fileName,
        imageUrl: `/api/files/seals/${fileName}?v=${Date.now()}`,
      };
    }

    if (imageUrl && imageUrl.startsWith('/api/files/seals/')) {
      const base = extractFileNameFromSealUrl(imageUrl);
      const resolvedFile = existingFileName || base;
      if (resolvedFile && !this.canCompanyAccessFile('seals', resolvedFile, companyId)) {
        // Ensure a company cannot reference another company's seal image URL
        const ownerRow = this.db
          .prepare(`SELECT company_id FROM file_ownership WHERE folder = 'seals' AND file_name = ?`)
          .get(resolvedFile) as { company_id?: string } | undefined;
        if (ownerRow && ownerRow.company_id !== companyId) {
          throw new StoreAccessError('NOT_FOUND', '引用的印章图片不存在');
        }
      }
      if (resolvedFile) {
        this.recordFileOwnership('seals', resolvedFile, companyId);
      }
      return {
        imageFileName: resolvedFile,
        imageUrl,
      };
    }

    return {
      imageFileName: existingFileName || '',
      imageUrl: existingFileName ? `/api/files/seals/${existingFileName}` : '',
    };
  }

  private rowToSeal(row: Record<string, unknown>): Seal | null {
    let authIds: string[] = [];
    try {
      const parsed = JSON.parse(String(row.authorized_user_ids_json || '[]'));
      if (Array.isArray(parsed)) authIds = parsed;
    } catch {
      authIds = [];
    }
    const imageFileName = typeof row.image_file === 'string' ? row.image_file : '';
    const imageUrl =
      typeof row.image_url === 'string' && row.image_url
        ? row.image_url
        : imageFileName
          ? `/api/files/seals/${imageFileName}`
          : '';

    return normalizeSealRecord({
      id: row.id,
      companyId: String(row.company_id || DEFAULT_COMPANY_ID),
      name: row.name,
      type: row.type,
      imageFileName: imageFileName || undefined,
      imageUrl,
      securityCode: row.security_code,
      ownerOrg: row.owner_org,
      isTransparent: Boolean(row.is_transparent),
      defaultWidth: row.default_width,
      defaultHeight: row.default_height,
      authorizedUserIds: authIds,
      createdBy: row.created_by,
      createdAt: row.created_at,
      usageCount: row.usage_count,
      status: row.status,
    });
  }

  public listSeals(companyId?: string): Seal[] {
    const rows = companyId
      ? (this.db
          .prepare('SELECT * FROM seals WHERE company_id = ? ORDER BY rowid DESC')
          .all(companyId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM seals ORDER BY rowid DESC')
          .all() as Array<Record<string, unknown>>);
    return rows.map((r) => this.rowToSeal(r)).filter((s): s is Seal => s !== null);
  }

  public getSealById(sealId: string, companyId?: string): Seal | null {
    const row = companyId
      ? (this.db
          .prepare('SELECT * FROM seals WHERE id = ? AND company_id = ?')
          .get(sealId, companyId) as Record<string, unknown> | undefined)
      : (this.db.prepare('SELECT * FROM seals WHERE id = ?').get(sealId) as
          | Record<string, unknown>
          | undefined);
    return row ? this.rowToSeal(row) : null;
  }

  public upsertSeal(sealInput: Seal, companyId?: string): Seal {
    const existingAny = this.getSealById(sealInput.id);
    const resolvedCompanyId =
      companyId || existingAny?.companyId || sealInput.companyId || DEFAULT_COMPANY_ID;

    if (existingAny && existingAny.companyId !== resolvedCompanyId) {
      throw new StoreAccessError('NOT_FOUND', '目标印章不存在');
    }

    const authorizedUserIds = Array.isArray(sealInput.authorizedUserIds)
      ? sealInput.authorizedUserIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : existingAny?.authorizedUserIds || [];
    this.validateUserIdsBelongToCompany(authorizedUserIds, resolvedCompanyId);

    const persistedImage = this.saveImageDataUrlToSealsFolder(
      sealInput.id,
      sealInput.imageUrl || existingAny?.imageUrl || '',
      resolvedCompanyId,
      sealInput.imageFileName || existingAny?.imageFileName
    );

    const normalized = normalizeSealRecord({
      ...existingAny,
      ...sealInput,
      companyId: resolvedCompanyId,
      authorizedUserIds,
      imageFileName: persistedImage.imageFileName,
      imageUrl: persistedImage.imageUrl,
    });
    if (!normalized) {
      throw new StoreAccessError('BAD_REQUEST', '印章数据格式无效');
    }

    // Strict assertion: never store data: URLs in SQLite
    if (normalized.imageUrl.startsWith('data:')) {
      throw new Error('Seal image data URL must be written to folder, not SQLite');
    }

    this.db
      .prepare(
        `INSERT INTO seals (
          id, company_id, name, type, image_file, image_url, security_code, owner_org,
          is_transparent, default_width, default_height, authorized_user_ids_json,
          created_by, created_at, usage_count, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          type = excluded.type,
          image_file = CASE WHEN excluded.image_file != '' THEN excluded.image_file ELSE seals.image_file END,
          image_url = CASE WHEN excluded.image_url != '' THEN excluded.image_url ELSE seals.image_url END,
          security_code = excluded.security_code,
          owner_org = excluded.owner_org,
          is_transparent = excluded.is_transparent,
          default_width = excluded.default_width,
          default_height = excluded.default_height,
          authorized_user_ids_json = excluded.authorized_user_ids_json,
          usage_count = excluded.usage_count,
          status = excluded.status`
      )
      .run(
        normalized.id,
        resolvedCompanyId,
        normalized.name,
        normalized.type,
        persistedImage.imageFileName,
        normalized.imageUrl,
        normalized.securityCode || '',
        normalized.ownerOrg || '',
        normalized.isTransparent ? 1 : 0,
        Math.round(normalized.defaultWidth || 155),
        Math.round(normalized.defaultHeight || 155),
        JSON.stringify(normalized.authorizedUserIds || []),
        normalized.createdBy || 'user-admin',
        normalized.createdAt || new Date().toISOString().slice(0, 10),
        Math.max(0, Math.round(normalized.usageCount || 0)),
        normalized.status === 'suspended' ? 'suspended' : 'active'
      );

    return this.getSealById(normalized.id, resolvedCompanyId)!;
  }

  public deleteSeal(sealId: string, companyId?: string): boolean {
    const existing = this.getSealById(sealId, companyId);
    if (!existing) return false;
    const info = companyId
      ? this.db.prepare('DELETE FROM seals WHERE id = ? AND company_id = ?').run(sealId, companyId)
      : this.db.prepare('DELETE FROM seals WHERE id = ?').run(sealId);
    if (Number(info.changes) > 0) {
      if (existing.imageFileName) {
        const targetPath = resolveSafeFileInFolder(this.paths.sealsDir, existing.imageFileName);
        if (targetPath) {
          fs.rmSync(targetPath, { force: true });
        }
        this.removeFileOwnership('seals', existing.imageFileName);
      } else {
        this.removeExistingSealFilesExcept(sanitizeIdForFilename(sealId, 'seal'), '');
      }
      return true;
    }
    return false;
  }

  // -------------------- Documents (binaries stored strictly in uploads/documents/) --------------------

  private persistStampImagesToFolder(
    stamps: PlacedStamp[] = [],
    companyId: string
  ): PlacedStamp[] {
    if (!Array.isArray(stamps) || stamps.length === 0) return [];
    const sealUrlById = new Map<string, string>();
    const rows = this.db
      .prepare('SELECT id, image_url FROM seals WHERE company_id = ?')
      .all(companyId) as Array<{
      id: string;
      image_url: string;
    }>;
    for (const r of rows) {
      if (r.id && r.image_url) {
        sealUrlById.set(r.id, r.image_url);
      }
    }

    const sanitized = stamps.map((s) => {
      if (typeof s.imageUrl === 'string' && s.imageUrl.startsWith('data:')) {
        if (!s.isSignature && s.sealId && sealUrlById.has(s.sealId)) {
          return { ...s, imageUrl: sealUrlById.get(s.sealId)! };
        }
        const baseSigName = s.id ? `sig-${s.id}` : `sig-${Date.now()}-${randomUUID().slice(0, 6)}`;
        const collisionRow = s.id
          ? (this.db
              .prepare(
                `SELECT company_id FROM file_ownership WHERE folder = 'seals' AND file_name LIKE ? AND company_id != ? LIMIT 1`
              )
              .get(`${sanitizeIdForFilename(baseSigName, 'sig')}.%`, companyId) as
              | { company_id?: string }
              | undefined)
          : undefined;
        const targetSigName = collisionRow
          ? `${baseSigName}-${randomUUID().slice(0, 6)}`
          : baseSigName;
        const saved = this.saveImageDataUrlToSealsFolder(targetSigName, s.imageUrl, companyId);
        return { ...s, imageUrl: saved.imageUrl };
      }
      if (!s.imageUrl && s.sealId && sealUrlById.has(s.sealId)) {
        return { ...s, imageUrl: sealUrlById.get(s.sealId)! };
      }
      return s;
    });

    return dehydrateStampsForStorage(sanitized);
  }

  private removeExistingDocFilesExcept(safePrefix: string, keepFileName: string): void {
    try {
      const entries = fs.readdirSync(this.paths.documentsDir);
      for (const entry of entries) {
        if (entry === keepFileName) continue;
        if (entry.startsWith(`${safePrefix}.`)) {
          const target = resolveSafeFileInFolder(this.paths.documentsDir, entry);
          if (target) fs.rmSync(target, { force: true });
          this.removeFileOwnership('documents', entry);
        }
      }
    } catch {
      // Non-fatal
    }
  }

  private rowToDocument(row: Record<string, unknown>): DocumentItem | null {
    let stamps: PlacedStamp[] = [];
    try {
      const parsed = JSON.parse(String(row.stamps_json || '[]'));
      if (Array.isArray(parsed)) stamps = parsed;
    } catch {
      stamps = [];
    }
    const storedFileName = typeof row.stored_file === 'string' ? row.stored_file : '';
    const fileUrl =
      typeof row.file_url === 'string' && row.file_url
        ? row.file_url
        : storedFileName
          ? `/api/files/documents/${storedFileName}`
          : undefined;
    const fileSize = Number(row.file_size || 0);

    return normalizeDocumentRecord({
      id: row.id,
      companyId: String(row.company_id || DEFAULT_COMPANY_ID),
      title: row.title,
      fileName: row.file_name || row.title,
      fileType: row.file_type,
      docNumber: row.doc_number,
      category: row.category,
      storedFileName: storedFileName || undefined,
      fileUrl,
      fileSize: fileSize > 0 ? fileSize : undefined,
      hasExternalBinary: Boolean(storedFileName),
      content: row.content_html,
      pageCount: row.page_count,
      status: row.status,
      stamps,
      createdBy: row.created_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      auditHash: row.audit_hash || undefined,
    });
  }

  public listDocuments(companyId?: string): DocumentItem[] {
    const rows = companyId
      ? (this.db
          .prepare('SELECT * FROM documents WHERE company_id = ? ORDER BY rowid DESC')
          .all(companyId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM documents ORDER BY rowid DESC')
          .all() as Array<Record<string, unknown>>);
    return rows.map((r) => this.rowToDocument(r)).filter((d): d is DocumentItem => d !== null);
  }

  public getDocumentById(docId: string, companyId?: string): DocumentItem | null {
    const row = companyId
      ? (this.db
          .prepare('SELECT * FROM documents WHERE id = ? AND company_id = ?')
          .get(docId, companyId) as Record<string, unknown> | undefined)
      : (this.db.prepare('SELECT * FROM documents WHERE id = ?').get(docId) as
          | Record<string, unknown>
          | undefined);
    return row ? this.rowToDocument(row) : null;
  }

  public upsertDocument(docInput: DocumentItem, companyId?: string): DocumentItem {
    const existingAny = this.getDocumentById(docInput.id);
    const resolvedCompanyId =
      companyId || existingAny?.companyId || docInput.companyId || DEFAULT_COMPANY_ID;

    if (existingAny && existingAny.companyId !== resolvedCompanyId) {
      throw new StoreAccessError('NOT_FOUND', '目标文档不存在');
    }

    let storedFileName = docInput.storedFileName || existingAny?.storedFileName || '';
    let fileUrl = docInput.fileUrl || existingAny?.fileUrl || '';
    let fileSize = Number(docInput.fileSize || existingAny?.fileSize || 0);

    // If rawFileBase64 is provided, write binary strictly to documentsDir folder and NEVER put it in SQLite
    if (typeof docInput.rawFileBase64 === 'string' && docInput.rawFileBase64.trim().length > 0) {
      const cleanBase64 = docInput.rawFileBase64.includes(',')
        ? docInput.rawFileBase64.split(',')[1]
        : docInput.rawFileBase64;
      const rawBuffer = Buffer.from(cleanBase64, 'base64');
      if (rawBuffer.length > 0) {
        const ext = resolveDocumentExtension(
          docInput.fileName || docInput.title,
          docInput.fileType,
          rawBuffer
        );
        const safePrefix = sanitizeIdForFilename(docInput.id, 'doc');
        const nextFileName = `${safePrefix}.${ext}`;
        const targetPath = resolveSafeFileInFolder(this.paths.documentsDir, nextFileName);
        if (!targetPath) {
          throw new Error('Invalid document target filename');
        }
        fs.writeFileSync(targetPath, rawBuffer);
        this.removeExistingDocFilesExcept(safePrefix, nextFileName);
        this.recordFileOwnership('documents', nextFileName, resolvedCompanyId);
        storedFileName = nextFileName;
        fileUrl = `/api/files/documents/${nextFileName}`;
        fileSize = rawBuffer.length;
      }
    } else if (storedFileName) {
      const ownerRow = this.db
        .prepare(`SELECT company_id FROM file_ownership WHERE folder = 'documents' AND file_name = ?`)
        .get(storedFileName) as { company_id?: string } | undefined;
      if (ownerRow && ownerRow.company_id !== resolvedCompanyId) {
        throw new StoreAccessError('NOT_FOUND', '引用的文档原文件不存在');
      }
      this.recordFileOwnership('documents', storedFileName, resolvedCompanyId);
    }

    const rawContent = String(docInput.content || existingAny?.content || '');
    const compactContent = storedFileName
      ? compactFallbackHtml(rawContent)
      : rawContent.length > 250_000
        ? compactFallbackHtml(rawContent, 250_000)
        : rawContent;

    const cleanStamps = this.persistStampImagesToFolder(
      docInput.stamps || existingAny?.stamps || [],
      resolvedCompanyId
    );

    const normalized = normalizeDocumentRecord({
      ...existingAny,
      ...docInput,
      companyId: resolvedCompanyId,
      rawFileBase64: undefined,
      storedFileName: storedFileName || undefined,
      fileUrl: fileUrl || undefined,
      fileSize: fileSize > 0 ? fileSize : undefined,
      hasExternalBinary: Boolean(storedFileName),
      content: compactContent,
      stamps: cleanStamps,
    });
    if (!normalized) {
      throw new StoreAccessError('BAD_REQUEST', '文档数据格式无效');
    }

    this.db
      .prepare(
        `INSERT INTO documents (
          id, company_id, title, file_name, file_type, doc_number, category,
          stored_file, file_url, file_size, content_html, page_count,
          status, stamps_json, created_by, created_at, updated_at, audit_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          file_name = excluded.file_name,
          file_type = excluded.file_type,
          doc_number = excluded.doc_number,
          category = excluded.category,
          stored_file = CASE WHEN excluded.stored_file != '' THEN excluded.stored_file ELSE documents.stored_file END,
          file_url = CASE WHEN excluded.file_url != '' THEN excluded.file_url ELSE documents.file_url END,
          file_size = CASE WHEN excluded.file_size > 0 THEN excluded.file_size ELSE documents.file_size END,
          content_html = CASE WHEN excluded.content_html != '' THEN excluded.content_html ELSE documents.content_html END,
          page_count = excluded.page_count,
          status = excluded.status,
          stamps_json = excluded.stamps_json,
          updated_at = excluded.updated_at,
          audit_hash = excluded.audit_hash`
      )
      .run(
        normalized.id,
        resolvedCompanyId,
        normalized.title,
        normalized.fileName || normalized.title,
        normalized.fileType || 'docx',
        normalized.docNumber || normalized.id,
        normalized.category || '业务合同',
        storedFileName,
        fileUrl,
        fileSize,
        normalized.content || '',
        Math.max(1, Math.round(normalized.pageCount || 1)),
        normalized.status,
        JSON.stringify(cleanStamps),
        normalized.createdBy || 'user-admin',
        normalized.createdAt || new Date().toISOString().slice(0, 10),
        normalized.updatedAt || new Date().toISOString().slice(0, 10),
        normalized.auditHash || null
      );

    return this.getDocumentById(normalized.id, resolvedCompanyId)!;
  }

  public updateDocumentStamps(
    docId: string,
    stamps: PlacedStamp[],
    status: DocumentItem['status'],
    auditHash: string,
    updatedAt: string = new Date().toISOString().slice(0, 10),
    companyId?: string
  ): DocumentItem | null {
    const existing = this.getDocumentById(docId, companyId);
    if (!existing) return null;

    const effectiveCompanyId = companyId || existing.companyId || DEFAULT_COMPANY_ID;
    const cleanStamps = this.persistStampImagesToFolder(stamps || [], effectiveCompanyId);
    const safeStatus: DocumentItem['status'] =
      status === 'signed' || status === 'archived' || status === 'draft' ? status : 'pending';

    this.db
      .prepare(
        `UPDATE documents
         SET stamps_json = ?, status = ?, audit_hash = ?, updated_at = ?
         WHERE id = ? AND company_id = ?`
      )
      .run(
        JSON.stringify(cleanStamps),
        safeStatus,
        auditHash || '',
        updatedAt,
        docId,
        effectiveCompanyId
      );

    // Atomically increment seal usage_count on the server when document transitions to 'signed'
    if (safeStatus === 'signed' && existing.status !== 'signed') {
      const countsBySeal = new Map<string, number>();
      const countedPagingGroups = new Set<string>();
      for (const st of cleanStamps) {
        if (st.isSignature || !st.sealId) continue;
        if (st.pagingGroupId) {
          if (countedPagingGroups.has(st.pagingGroupId)) continue;
          countedPagingGroups.add(st.pagingGroupId);
        }
        countsBySeal.set(st.sealId, (countsBySeal.get(st.sealId) || 0) + 1);
      }
      const incStmt = this.db.prepare(
        `UPDATE seals SET usage_count = usage_count + ? WHERE id = ? AND company_id = ?`
      );
      for (const [sealId, delta] of countsBySeal.entries()) {
        incStmt.run(delta, sealId, effectiveCompanyId);
      }
    }

    return this.getDocumentById(docId, effectiveCompanyId);
  }

  public deleteDocument(docId: string, companyId?: string): boolean {
    const existing = this.getDocumentById(docId, companyId);
    if (!existing) return false;
    const info = companyId
      ? this.db
          .prepare('DELETE FROM documents WHERE id = ? AND company_id = ?')
          .run(docId, companyId)
      : this.db.prepare('DELETE FROM documents WHERE id = ?').run(docId);
    if (Number(info.changes) > 0) {
      if (existing.storedFileName) {
        const targetPath = resolveSafeFileInFolder(this.paths.documentsDir, existing.storedFileName);
        if (targetPath) {
          fs.rmSync(targetPath, { force: true });
        }
        this.removeFileOwnership('documents', existing.storedFileName);
      } else {
        this.removeExistingDocFilesExcept(sanitizeIdForFilename(docId, 'doc'), '');
      }
      return true;
    }
    return false;
  }

  // -------------------- Audit Records --------------------

  private rowToAudit(row: Record<string, unknown>, idx: number): AuditRecord | null {
    return normalizeAuditRecord(
      {
        id: row.id,
        companyId: String(row.company_id || DEFAULT_COMPANY_ID),
        timestamp: row.timestamp,
        docId: row.doc_id,
        docTitle: row.doc_title,
        action: row.action,
        operatorId: row.operator_id,
        operatorName: row.operator_name,
        sealName: row.seal_name || undefined,
        details: row.details,
        ipAddress: row.ip_address,
        deviceInfo: row.device_info,
        hash: row.hash,
      },
      idx
    );
  }

  public listAuditRecords(limitCount: number = 250, companyId?: string): AuditRecord[] {
    const safeLimit = Math.max(1, Math.min(1000, Math.round(limitCount)));
    const rows = companyId
      ? (this.db
          .prepare(
            'SELECT * FROM audit_records WHERE company_id = ? ORDER BY created_seq DESC LIMIT ?'
          )
          .all(companyId, safeLimit) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM audit_records ORDER BY created_seq DESC LIMIT ?')
          .all(safeLimit) as Array<Record<string, unknown>>);
    return rows.map((r, idx) => this.rowToAudit(r, idx)).filter((a): a is AuditRecord => a !== null);
  }

  public addAuditRecord(recordInput: Partial<AuditRecord>, companyId?: string): AuditRecord {
    const resolvedCompanyId = companyId || recordInput.companyId || DEFAULT_COMPANY_ID;
    const normalized = normalizeAuditRecord({
      ...recordInput,
      companyId: resolvedCompanyId,
      id: recordInput.id || `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: recordInput.timestamp || new Date().toLocaleString(),
    });
    if (!normalized) {
      throw new StoreAccessError('BAD_REQUEST', '审计记录格式无效');
    }

    this.db
      .prepare(
        `INSERT INTO audit_records (
          id, company_id, timestamp, doc_id, doc_title, action, operator_id, operator_name,
          seal_name, details, ip_address, device_info, hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING`
      )
      .run(
        normalized.id,
        resolvedCompanyId,
        normalized.timestamp,
        normalized.docId || '',
        normalized.docTitle || '',
        normalized.action || 'create',
        normalized.operatorId || '',
        normalized.operatorName || '',
        normalized.sealName || null,
        normalized.details || '',
        normalized.ipAddress || '',
        normalized.deviceInfo || '',
        normalized.hash || ''
      );

    return normalized;
  }
}
