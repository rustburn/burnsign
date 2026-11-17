import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AuditRecord,
  DocumentFileType,
  DocumentItem,
  PlacedStamp,
  Seal,
  User,
} from '../types/index.ts';
import {
  INITIAL_AUDIT_LOGS,
  INITIAL_DOCUMENTS,
  INITIAL_SEALS,
  INITIAL_USERS,
} from '../data/mockData.ts';
import {
  authenticateUser,
  ensureBootstrapUsers,
  hashPassword,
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

const SAFE_ID_RE = /[^a-zA-Z0-9_-]/g;
const SAFE_FILENAME_RE = /^[a-zA-Z0-9._-]+$/;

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
    this.seedDefaultsIfEmpty();
  }

  public close(): void {
    this.db.close();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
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
        id TEXT PRIMARY KEY,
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
    `.replace('id TEXT PRIMARY KEY,\n        timestamp TEXT NOT NULL,', 'id TEXT UNIQUE NOT NULL,\n        timestamp TEXT NOT NULL,'));
  }

  private getCount(table: 'users' | 'seals' | 'documents' | 'audit_records'): number {
    const row = this.db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as { cnt: number };
    return Number(row?.cnt || 0);
  }

  private seedDefaultsIfEmpty(): void {
    // 1. Seed & ensure bootstrap admin user (黄微 / abc123)
    const userCount = this.getCount('users');
    if (userCount === 0) {
      for (const u of INITIAL_USERS) {
        this.upsertUserInternal(u);
      }
    } else {
      const existing = this.listUsersWithHash();
      const ensured = ensureBootstrapUsers(existing);
      if (ensured.changed) {
        for (const u of ensured.users) {
          this.upsertUserInternal(u);
        }
      }
    }

    // 2. Seed initial seals (decoding SVG data URLs to physical files in uploads/seals/)
    if (this.getCount('seals') === 0) {
      for (const s of INITIAL_SEALS) {
        this.upsertSeal(s);
      }
    }

    // 3. Seed initial documents
    if (this.getCount('documents') === 0) {
      for (const d of INITIAL_DOCUMENTS) {
        this.upsertDocument(d);
      }
    }

    // 4. Seed initial audit logs
    if (this.getCount('audit_records') === 0) {
      for (const rec of INITIAL_AUDIT_LOGS) {
        this.addAuditRecord(rec);
      }
    }
  }

  public getStatus(): StorageStatusSnapshot {
    return {
      engine: 'sqlite',
      dbPath: this.paths.dbPath,
      documentsDir: this.paths.documentsDir,
      sealsDir: this.paths.sealsDir,
      counts: {
        users: this.getCount('users'),
        seals: this.getCount('seals'),
        documents: this.getCount('documents'),
        auditRecords: this.getCount('audit_records'),
      },
    };
  }

  // -------------------- Users & Auth --------------------

  private rowToUser(row: Record<string, unknown>): User | null {
    let sealIds: string[] = [];
    try {
      const parsed = JSON.parse(String(row.authorized_seal_ids_json || '[]'));
      if (Array.isArray(parsed)) sealIds = parsed;
    } catch {
      sealIds = [];
    }
    return normalizeUserRecord({
      id: row.id,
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

  private listUsersWithHash(): User[] {
    const rows = this.db
      .prepare('SELECT * FROM users ORDER BY created_at ASC, rowid ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToUser(r)).filter((u): u is User => u !== null);
  }

  public listUsers(): User[] {
    return this.listUsersWithHash().map(stripPasswordHashForClient);
  }

  public getUserById(userId: string): User | null {
    const row = this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;
    const u = this.rowToUser(row);
    return u ? stripPasswordHashForClient(u) : null;
  }

  private upsertUserInternal(userInput: User & { password?: string }): User {
    const existingRow = this.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userInput.id) as
      | { password_hash?: string }
      | undefined;
    const resolvedHash =
      userInput.password && userInput.password.length >= MIN_PASSWORD_LENGTH
        ? hashPassword(userInput.password)
        : userInput.passwordHash || existingRow?.password_hash || undefined;

    const normalized = normalizeUserRecord({
      ...userInput,
      passwordHash: resolvedHash,
    });
    if (!normalized) {
      throw new Error('Invalid user payload');
    }

    this.db
      .prepare(
        `INSERT INTO users (
          id, username, password_hash, status, name, role, title, department,
          email, phone, avatar, authorized_seal_ids_json, created_at, last_login_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        normalized.username || normalized.name,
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

    return this.getUserById(normalized.id)!;
  }

  public upsertUser(userInput: User & { password?: string }): User {
    return this.upsertUserInternal(userInput);
  }

  public updateUserPermissions(userId: string, sealIds: string[]): User | null {
    const cleanIds = Array.isArray(sealIds)
      ? sealIds.filter((s): s is string => typeof s === 'string' && s.length > 0)
      : [];
    const info = this.db
      .prepare('UPDATE users SET authorized_seal_ids_json = ? WHERE id = ?')
      .run(JSON.stringify(cleanIds), userId);
    if (info.changes === 0) return null;
    return this.getUserById(userId);
  }

  public updateUserStatus(userId: string, status: 'active' | 'disabled'): User | null {
    const safeStatus = status === 'disabled' ? 'disabled' : 'active';
    const info = this.db.prepare('UPDATE users SET status = ? WHERE id = ?').run(safeStatus, userId);
    if (info.changes === 0) return null;
    return this.getUserById(userId);
  }

  public authenticate(account: string, password: string):
    | { ok: true; user: User }
    | { ok: false; reason: string; message: string } {
    const allUsers = this.listUsersWithHash();
    const res = authenticateUser(allUsers, account, password);
    if (!res.ok) {
      return { ok: false, reason: res.reason, message: res.message };
    }
    const nowIso = new Date().toISOString();
    this.db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso, res.user.id);
    const refreshed = this.getUserById(res.user.id) || stripPasswordHashForClient(res.user);
    return { ok: true, user: { ...refreshed, lastLoginAt: nowIso } };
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
    newPassword: string
  ): { ok: true } | { ok: false; error: string } {
    if (!newPassword || newPassword.length < MIN_PASSWORD_LENGTH) {
      return { ok: false, error: `新密码长度至少需要 ${MIN_PASSWORD_LENGTH} 位字符` };
    }
    const nextHash = hashPassword(newPassword);
    const info = this.db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, userId);
    if (info.changes === 0) {
      return { ok: false, error: '目标用户不存在' };
    }
    return { ok: true };
  }

  public deleteUser(userId: string): boolean {
    const info = this.db.prepare('DELETE FROM users WHERE id = ?').run(userId);
    return Number(info.changes) > 0;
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
        }
      }
    } catch {
      // Non-fatal cleanup error
    }
  }

  private saveImageDataUrlToSealsFolder(
    fileBasePrefix: string,
    imageUrl: string,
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
      return {
        imageFileName: fileName,
        imageUrl: `/api/files/seals/${fileName}?v=${Date.now()}`,
      };
    }

    if (imageUrl && imageUrl.startsWith('/api/files/seals/')) {
      const urlPath = imageUrl.split('?')[0];
      const base = path.basename(urlPath);
      return {
        imageFileName: existingFileName || base,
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

  public listSeals(): Seal[] {
    const rows = this.db
      .prepare('SELECT * FROM seals ORDER BY rowid DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToSeal(r)).filter((s): s is Seal => s !== null);
  }

  public getSealById(sealId: string): Seal | null {
    const row = this.db.prepare('SELECT * FROM seals WHERE id = ?').get(sealId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToSeal(row) : null;
  }

  public upsertSeal(sealInput: Seal): Seal {
    const existing = this.getSealById(sealInput.id);
    const persistedImage = this.saveImageDataUrlToSealsFolder(
      sealInput.id,
      sealInput.imageUrl || existing?.imageUrl || '',
      sealInput.imageFileName || existing?.imageFileName
    );

    const normalized = normalizeSealRecord({
      ...existing,
      ...sealInput,
      imageFileName: persistedImage.imageFileName,
      imageUrl: persistedImage.imageUrl,
    });
    if (!normalized) {
      throw new Error('Invalid seal payload');
    }

    // Strict assertion: never store data: URLs in SQLite
    if (normalized.imageUrl.startsWith('data:')) {
      throw new Error('Seal image data URL must be written to folder, not SQLite');
    }

    this.db
      .prepare(
        `INSERT INTO seals (
          id, name, type, image_file, image_url, security_code, owner_org,
          is_transparent, default_width, default_height, authorized_user_ids_json,
          created_by, created_at, usage_count, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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

    return this.getSealById(normalized.id)!;
  }

  public deleteSeal(sealId: string): boolean {
    const existing = this.getSealById(sealId);
    const info = this.db.prepare('DELETE FROM seals WHERE id = ?').run(sealId);
    if (existing?.imageFileName) {
      const targetPath = resolveSafeFileInFolder(this.paths.sealsDir, existing.imageFileName);
      if (targetPath) {
        fs.rmSync(targetPath, { force: true });
      }
    } else {
      this.removeExistingSealFilesExcept(sanitizeIdForFilename(sealId, 'seal'), '');
    }
    return Number(info.changes) > 0;
  }

  // -------------------- Documents (binaries stored strictly in uploads/documents/) --------------------

  private persistStampImagesToFolder(stamps: PlacedStamp[] = []): PlacedStamp[] {
    if (!Array.isArray(stamps) || stamps.length === 0) return [];
    const sealUrlById = new Map<string, string>();
    const rows = this.db.prepare('SELECT id, image_url FROM seals').all() as Array<{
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
        const saved = this.saveImageDataUrlToSealsFolder(
          `sig-${s.id || Date.now()}`,
          s.imageUrl
        );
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

  public listDocuments(): DocumentItem[] {
    const rows = this.db
      .prepare('SELECT * FROM documents ORDER BY rowid DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.rowToDocument(r)).filter((d): d is DocumentItem => d !== null);
  }

  public getDocumentById(docId: string): DocumentItem | null {
    const row = this.db.prepare('SELECT * FROM documents WHERE id = ?').get(docId) as
      | Record<string, unknown>
      | undefined;
    return row ? this.rowToDocument(row) : null;
  }

  public upsertDocument(docInput: DocumentItem): DocumentItem {
    const existing = this.getDocumentById(docInput.id);
    let storedFileName = docInput.storedFileName || existing?.storedFileName || '';
    let fileUrl = docInput.fileUrl || existing?.fileUrl || '';
    let fileSize = Number(docInput.fileSize || existing?.fileSize || 0);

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
        storedFileName = nextFileName;
        fileUrl = `/api/files/documents/${nextFileName}`;
        fileSize = rawBuffer.length;
      }
    }

    const rawContent = String(docInput.content || existing?.content || '');
    const compactContent = storedFileName
      ? compactFallbackHtml(rawContent)
      : rawContent.length > 250_000
        ? compactFallbackHtml(rawContent, 250_000)
        : rawContent;

    const cleanStamps = this.persistStampImagesToFolder(docInput.stamps || existing?.stamps || []);

    const normalized = normalizeDocumentRecord({
      ...existing,
      ...docInput,
      rawFileBase64: undefined,
      storedFileName: storedFileName || undefined,
      fileUrl: fileUrl || undefined,
      fileSize: fileSize > 0 ? fileSize : undefined,
      hasExternalBinary: Boolean(storedFileName),
      content: compactContent,
      stamps: cleanStamps,
    });
    if (!normalized) {
      throw new Error('Invalid document payload');
    }

    this.db
      .prepare(
        `INSERT INTO documents (
          id, title, file_name, file_type, doc_number, category,
          stored_file, file_url, file_size, content_html, page_count,
          status, stamps_json, created_by, created_at, updated_at, audit_hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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

    return this.getDocumentById(normalized.id)!;
  }

  public updateDocumentStamps(
    docId: string,
    stamps: PlacedStamp[],
    status: DocumentItem['status'],
    auditHash: string,
    updatedAt: string = new Date().toISOString().slice(0, 10)
  ): DocumentItem | null {
    const existing = this.getDocumentById(docId);
    if (!existing) return null;

    const cleanStamps = this.persistStampImagesToFolder(stamps || []);
    const safeStatus: DocumentItem['status'] =
      status === 'signed' || status === 'archived' || status === 'draft' ? status : 'pending';

    this.db
      .prepare(
        `UPDATE documents
         SET stamps_json = ?, status = ?, audit_hash = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        JSON.stringify(cleanStamps),
        safeStatus,
        auditHash || '',
        updatedAt,
        docId
      );

    return this.getDocumentById(docId);
  }

  public deleteDocument(docId: string): boolean {
    const existing = this.getDocumentById(docId);
    const info = this.db.prepare('DELETE FROM documents WHERE id = ?').run(docId);
    if (existing?.storedFileName) {
      const targetPath = resolveSafeFileInFolder(this.paths.documentsDir, existing.storedFileName);
      if (targetPath) {
        fs.rmSync(targetPath, { force: true });
      }
    } else {
      this.removeExistingDocFilesExcept(sanitizeIdForFilename(docId, 'doc'), '');
    }
    return Number(info.changes) > 0;
  }

  // -------------------- Audit Records --------------------

  private rowToAudit(row: Record<string, unknown>, idx: number): AuditRecord | null {
    return normalizeAuditRecord(
      {
        id: row.id,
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

  public listAuditRecords(limitCount: number = 250): AuditRecord[] {
    const safeLimit = Math.max(1, Math.min(1000, Math.round(limitCount)));
    const rows = this.db
      .prepare('SELECT * FROM audit_records ORDER BY created_seq DESC LIMIT ?')
      .all(safeLimit) as Array<Record<string, unknown>>;
    return rows.map((r, idx) => this.rowToAudit(r, idx)).filter((a): a is AuditRecord => a !== null);
  }

  public addAuditRecord(recordInput: Partial<AuditRecord>): AuditRecord {
    const normalized = normalizeAuditRecord({
      ...recordInput,
      id: recordInput.id || `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: recordInput.timestamp || new Date().toLocaleString(),
    });
    if (!normalized) {
      throw new Error('Invalid audit record payload');
    }

    this.db
      .prepare(
        `INSERT INTO audit_records (
          id, timestamp, doc_id, doc_title, action, operator_id, operator_name,
          seal_name, details, ip_address, device_info, hash
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING`
      )
      .run(
        normalized.id,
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
