import type { User } from '../types/index.ts';

export const AUTH_SESSION_STORAGE_KEY = 'signcraft_auth_session_v1';
export const DEFAULT_COMPANY_ID = 'company-benyun';
export const DEFAULT_COMPANY_NAME = '广州奔云人工智能科技有限公司';
export const INITIAL_ADMIN_USERNAME = '黄微';
export const INITIAL_ADMIN_ID = 'user-admin';
export const MIN_PASSWORD_LENGTH = 4;

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  const hash = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = hash;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }

  return Array.from(hash)
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

function generateSaltHex(byteLen = 8): string {
  const bytes = new Uint8Array(byteLen);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLen; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function hashPassword(password: string, explicitSalt?: string): string {
  const salt = explicitSalt || generateSaltHex(8);
  const digest = sha256Hex(`${salt}:signcraft-auth-v1:${password}`);
  return `sha256$${salt}$${digest}`;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function verifyPassword(password: string, storedHash?: string): boolean {
  if (!password || !storedHash) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'sha256' || !parts[1] || !parts[2]) {
    return false;
  }
  const expected = hashPassword(password, parts[1]);
  return constantTimeEqual(expected, storedHash);
}

export const INITIAL_ADMIN_PASSWORD_HASH = hashPassword('abc123', 'hc_admin_huangwei_v1');

export function buildDefaultAdminUser(
  authorizedSealIds: string[] = ['seal-company', 'seal-contract', 'seal-finance', 'seal-legal-zhang', 'seal-personal-li']
): User {
  return {
    id: INITIAL_ADMIN_ID,
    companyId: DEFAULT_COMPANY_ID,
    companyName: DEFAULT_COMPANY_NAME,
    isPlatformAdmin: true,
    username: INITIAL_ADMIN_USERNAME,
    passwordHash: INITIAL_ADMIN_PASSWORD_HASH,
    status: 'active',
    name: INITIAL_ADMIN_USERNAME,
    role: 'admin',
    title: '法定代表人 / 系统管理员',
    department: '总经办',
    email: 'burncloud.com@gmail.com',
    phone: '188 2508 6801',
    avatar: '👨‍💼',
    authorizedSealIds,
    createdAt: '2026-01-01',
  };
}

export function ensureBootstrapUsers(rawUsers: User[]): {
  users: User[];
  changed: boolean;
  adminUser: User;
} {
  let changed = false;
  const list: User[] = (Array.isArray(rawUsers) ? rawUsers : [])
    .filter((u): u is User => Boolean(u && typeof u === 'object' && u.id))
    .map((u) => {
      const normalizedUsername = (u.username || u.name || '').trim();
      const normalizedStatus = u.status || 'active';
      const normalizedCompanyId = (u.companyId || '').trim() || DEFAULT_COMPANY_ID;
      const normalizedIsPlatformAdmin = u.id === INITIAL_ADMIN_ID;
      const normalizedSealIds = Array.isArray(u.authorizedSealIds)
        ? u.authorizedSealIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : [];
      if (
        u.username !== normalizedUsername ||
        u.status !== normalizedStatus ||
        u.companyId !== normalizedCompanyId ||
        Boolean(u.isPlatformAdmin) !== normalizedIsPlatformAdmin ||
        !Array.isArray(u.authorizedSealIds)
      ) {
        changed = true;
      }
      return {
        ...u,
        companyId: normalizedCompanyId,
        isPlatformAdmin: normalizedIsPlatformAdmin,
        name: (u.name || normalizedUsername || '未命名用户').trim(),
        username: normalizedUsername,
        role: u.role === 'admin' || u.role === 'signer' || u.role === 'auditor' ? u.role : 'signer',
        status: normalizedStatus,
        department: u.department || '业务部',
        title: u.title || '',
        avatar: u.avatar || '🧑‍💼',
        authorizedSealIds: normalizedSealIds,
      };
    });

  // 1. Check if 'user-admin' or '黄微' already exists
  const huangWeiIdx = list.findIndex(
    (u) => u.id === INITIAL_ADMIN_ID || u.username === INITIAL_ADMIN_USERNAME || u.name === INITIAL_ADMIN_USERNAME
  );

  if (huangWeiIdx >= 0) {
    const existing = list[huangWeiIdx];
    const isLegacyPreAuthAdmin = existing.id === INITIAL_ADMIN_ID && !existing.passwordHash;
    const nextAdmin: User = {
      ...existing,
      companyId: existing.companyId || DEFAULT_COMPANY_ID,
      isPlatformAdmin: existing.id === INITIAL_ADMIN_ID,
      username: isLegacyPreAuthAdmin
        ? INITIAL_ADMIN_USERNAME
        : existing.username || INITIAL_ADMIN_USERNAME,
      name: isLegacyPreAuthAdmin
        ? INITIAL_ADMIN_USERNAME
        : existing.name || INITIAL_ADMIN_USERNAME,
      role: 'admin',
      status: 'active',
      passwordHash: existing.passwordHash || INITIAL_ADMIN_PASSWORD_HASH,
    };
    if (
      existing.username !== nextAdmin.username ||
      existing.name !== nextAdmin.name ||
      existing.role !== nextAdmin.role ||
      existing.status !== nextAdmin.status ||
      existing.passwordHash !== nextAdmin.passwordHash ||
      existing.companyId !== nextAdmin.companyId ||
      Boolean(existing.isPlatformAdmin) !== Boolean(nextAdmin.isPlatformAdmin)
    ) {
      list[huangWeiIdx] = nextAdmin;
      changed = true;
    }
    return { users: list, changed, adminUser: nextAdmin };
  }

  // 2. Otherwise prepend the initial admin account '黄微'
  const newAdmin = buildDefaultAdminUser();
  list.unshift(newAdmin);
  changed = true;
  return { users: list, changed, adminUser: newAdmin };
}

export type AuthFailureReason =
  | 'empty_fields'
  | 'user_not_found'
  | 'disabled'
  | 'company_disabled'
  | 'invalid_password';

export type AuthResult =
  | { ok: true; user: User }
  | { ok: false; reason: AuthFailureReason; message: string };

export function authenticateUser(users: User[], accountInput: string, passwordInput: string): AuthResult {
  const account = accountInput.trim();
  if (!account || !passwordInput) {
    return {
      ok: false,
      reason: 'empty_fields',
      message: '请输入登录账号和登录密码',
    };
  }

  const lowerAccount = account.toLowerCase();

  // 1. Exact case-insensitive globally unique username match first
  let matchedUser = users.find((u) => (u.username || '').trim().toLowerCase() === lowerAccount);

  // 2. Fall back to unambiguous display name or email match
  if (!matchedUser) {
    const byName = users.filter((u) => (u.name || '').trim() === account);
    if (byName.length === 1) {
      matchedUser = byName[0];
    } else if (account.includes('@')) {
      const byEmail = users.filter((u) => (u.email || '').trim().toLowerCase() === lowerAccount);
      if (byEmail.length === 1) {
        matchedUser = byEmail[0];
      }
    }
  }

  if (!matchedUser) {
    return {
      ok: false,
      reason: 'user_not_found',
      message: '账号或密码错误，请核对后重试',
    };
  }

  if (matchedUser.status === 'disabled') {
    return {
      ok: false,
      reason: 'disabled',
      message: '该账号已被系统管理员停用，请联系管理员处理',
    };
  }

  if (!verifyPassword(passwordInput, matchedUser.passwordHash)) {
    return {
      ok: false,
      reason: 'invalid_password',
      message: '账号或密码错误，请核对后重试',
    };
  }

  return { ok: true, user: matchedUser };
}

export function validateNewUserCredentials(params: {
  name: string;
  username: string;
  password: string;
  existingUsers: User[];
}): { valid: true; cleanUsername: string } | { valid: false; error: string } {
  const cleanName = params.name.trim();
  const cleanUsername = params.username.trim();
  if (!cleanName) {
    return { valid: false, error: '请输入用户真实姓名' };
  }
  if (!cleanUsername) {
    return { valid: false, error: '请设置登录账号' };
  }
  if (cleanUsername.length < 2) {
    return { valid: false, error: '登录账号至少需要 2 个字符' };
  }
  const duplicate = params.existingUsers.some(
    (u) => (u.username || u.name || '').trim().toLowerCase() === cleanUsername.toLowerCase()
  );
  if (duplicate) {
    return { valid: false, error: `登录账号「${cleanUsername}」已存在，请更换其他账号` };
  }
  if (!params.password || params.password.length < MIN_PASSWORD_LENGTH) {
    return { valid: false, error: `初始登录密码长度至少为 ${MIN_PASSWORD_LENGTH} 位` };
  }
  return { valid: true, cleanUsername };
}

export function validatePasswordChange(params: {
  user: User;
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}): { valid: true; newHash: string } | { valid: false; error: string } {
  if (!params.currentPassword) {
    return { valid: false, error: '请输入当前登录密码' };
  }
  if (!verifyPassword(params.currentPassword, params.user.passwordHash)) {
    return { valid: false, error: '当前登录密码不正确' };
  }
  if (!params.newPassword || params.newPassword.length < MIN_PASSWORD_LENGTH) {
    return { valid: false, error: `新密码长度至少为 ${MIN_PASSWORD_LENGTH} 位` };
  }
  if (params.newPassword !== params.confirmPassword) {
    return { valid: false, error: '两次输入的新密码不一致' };
  }
  if (params.newPassword === params.currentPassword) {
    return { valid: false, error: '新密码不能与当前密码相同' };
  }
  return { valid: true, newHash: hashPassword(params.newPassword) };
}

export interface AuthSessionRecord {
  userId: string;
  username: string;
  loggedInAt: string;
  sig: string;
}

function computeSessionSignature(userId: string, username: string, loggedInAt: string): string {
  return sha256Hex(`${userId}|${username}|${loggedInAt}|signcraft-session-v1`);
}

export function createAuthSessionRecord(user: User, nowIso = new Date().toISOString()): AuthSessionRecord {
  const username = (user.username || user.name || '').trim();
  return {
    userId: user.id,
    username,
    loggedInAt: nowIso,
    sig: computeSessionSignature(user.id, username, nowIso),
  };
}

export function resolveAuthenticatedUserFromSession(
  rawSessionJson: string | null,
  users: User[]
): User | null {
  if (!rawSessionJson) return null;
  try {
    const parsed = JSON.parse(rawSessionJson) as Partial<AuthSessionRecord>;
    if (!parsed.userId || !parsed.username || !parsed.loggedInAt || !parsed.sig) {
      return null;
    }
    const expectedSig = computeSessionSignature(parsed.userId, parsed.username, parsed.loggedInAt);
    if (!constantTimeEqual(parsed.sig, expectedSig)) {
      return null;
    }
    const matched = users.find((u) => u.id === parsed.userId);
    if (!matched || matched.status === 'disabled') {
      return null;
    }
    return matched;
  } catch {
    return null;
  }
}

export interface PendingUserSyncState {
  upserts: Record<string, User>;
  deletes: string[];
}

export function sanitizeUserForFirestore(user: User): User {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(user)) {
    if (value !== undefined) {
      sanitized[key] = value;
    }
  }
  return sanitized as unknown as User;
}

export function reconcilePendingUserSyncWithCloud(
  cloudUsers: User[],
  pending: PendingUserSyncState
): PendingUserSyncState {
  const cloudById = new Map(cloudUsers.map((u) => [u.id, u]));
  const nextUpserts: Record<string, User> = {};

  for (const [id, pendingUser] of Object.entries(pending.upserts || {})) {
    const cloudUser = cloudById.get(id);
    const alreadySynced =
      cloudUser &&
      (cloudUser.username || cloudUser.name) === (pendingUser.username || pendingUser.name) &&
      cloudUser.passwordHash === pendingUser.passwordHash &&
      (cloudUser.status || 'active') === (pendingUser.status || 'active') &&
      cloudUser.role === pendingUser.role &&
      cloudUser.name === pendingUser.name &&
      [...(cloudUser.authorizedSealIds || [])].sort().join(',') ===
        [...(pendingUser.authorizedSealIds || [])].sort().join(',');
    if (!alreadySynced) {
      nextUpserts[id] = pendingUser;
    }
  }

  const nextDeletes = (pending.deletes || []).filter((id) => cloudById.has(id));
  return {
    upserts: nextUpserts,
    deletes: nextDeletes,
  };
}

export function mergeCloudAndLocalUsers(
  cloudUsers: User[],
  localUsers: User[],
  pending: PendingUserSyncState = { upserts: {}, deletes: [] }
): { users: User[]; changed: boolean; adminUser: User } {
  const deletedSet = new Set(pending.deletes || []);
  const pendingUpserts = pending.upserts || {};
  const localById = new Map(localUsers.map((u) => [u.id, u]));
  const mergedMap = new Map<string, User>();

  for (const cloudUser of cloudUsers) {
    if (deletedSet.has(cloudUser.id)) continue;
    const pendingOverride = pendingUpserts[cloudUser.id];
    if (pendingOverride) {
      mergedMap.set(cloudUser.id, sanitizeUserForFirestore(pendingOverride));
      continue;
    }
    const localUser = localById.get(cloudUser.id);
    const resolvedPasswordHash = cloudUser.passwordHash || localUser?.passwordHash;
    const resolvedLastLoginAt = cloudUser.lastLoginAt || localUser?.lastLoginAt;
    const resolvedSealIds = Array.isArray(cloudUser.authorizedSealIds)
      ? cloudUser.authorizedSealIds
      : Array.isArray(localUser?.authorizedSealIds)
        ? localUser.authorizedSealIds
        : [];
    // Preserve credential fields if cloud record lacks passwordHash/username without introducing undefined keys
    const mergedUser: User = {
      ...cloudUser,
      name: cloudUser.name || cloudUser.username || localUser?.name || '未命名用户',
      username: cloudUser.username || localUser?.username || cloudUser.name,
      status: cloudUser.status || localUser?.status || 'active',
      authorizedSealIds: resolvedSealIds,
      ...(resolvedPasswordHash ? { passwordHash: resolvedPasswordHash } : {}),
      ...(resolvedLastLoginAt ? { lastLoginAt: resolvedLastLoginAt } : {}),
    };
    mergedMap.set(cloudUser.id, sanitizeUserForFirestore(mergedUser));
  }

  for (const [id, pendingUser] of Object.entries(pendingUpserts)) {
    if (!deletedSet.has(id) && !mergedMap.has(id)) {
      mergedMap.set(id, sanitizeUserForFirestore(pendingUser));
    }
  }

  return ensureBootstrapUsers(Array.from(mergedMap.values()));
}
