import test from 'node:test';
import assert from 'node:assert/strict';
import {
  authenticateUser,
  buildDefaultAdminUser,
  createAuthSessionRecord,
  ensureBootstrapUsers,
  hashPassword,
  mergeCloudAndLocalUsers,
  reconcilePendingUserSyncWithCloud,
  resolveAuthenticatedUserFromSession,
  sanitizeUserForFirestore,
  sha256Hex,
  validateNewUserCredentials,
  validatePasswordChange,
  verifyPassword,
} from './authCore';
import type { User } from '../types/index.ts';

test('sha256Hex matches standard NIST test vector for "abc"', () => {
  assert.equal(
    sha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  );
});

test('hashPassword and verifyPassword support salted verification and reject wrong passwords', () => {
  const hash = hashPassword('abc123', 'testsalt');
  assert.ok(hash.startsWith('sha256$testsalt$'));
  assert.equal(verifyPassword('abc123', hash), true);
  assert.equal(verifyPassword('abc124', hash), false);
  assert.equal(verifyPassword('', hash), false);
  assert.equal(verifyPassword('abc123', undefined), false);
});

test('ensureBootstrapUsers creates initial admin 黄微 with password abc123 on empty list', () => {
  const { users, changed, adminUser } = ensureBootstrapUsers([]);
  assert.equal(changed, true);
  assert.equal(users.length, 1);
  assert.equal(adminUser.username, '黄微');
  assert.equal(adminUser.role, 'admin');
  assert.equal(authenticateUser(users, '黄微', 'abc123').ok, true);
  assert.equal(authenticateUser(users, '黄微', 'wrong').ok, false);
});

test('ensureBootstrapUsers upgrades legacy pre-auth user-admin without passwordHash to 黄微', () => {
  const legacyAdmin: User = {
    id: 'user-admin',
    name: '张建国',
    role: 'admin',
    title: '总经理',
    department: '总经办',
    email: 'zhang@huachuang.com',
    phone: '13800138000',
    avatar: '👨‍💼',
    authorizedSealIds: ['seal-company'],
    createdAt: '2026-01-01',
  };
  const { users, changed } = ensureBootstrapUsers([legacyAdmin]);
  assert.equal(changed, true);
  assert.equal(users[0].username, '黄微');
  assert.equal(users[0].name, '黄微');
  assert.equal(authenticateUser(users, '黄微', 'abc123').ok, true);
});

test('ensureBootstrapUsers preserves updated passwordHash for 黄微 across reloads', () => {
  const customHash = hashPassword('MyNewPass99', 'customsalt');
  const existingAdmin: User = {
    ...buildDefaultAdminUser(),
    passwordHash: customHash,
  };
  const { users, changed } = ensureBootstrapUsers([existingAdmin]);
  assert.equal(changed, false);
  assert.equal(authenticateUser(users, '黄微', 'abc123').ok, false);
  assert.equal(authenticateUser(users, '黄微', 'MyNewPass99').ok, true);
});

test('authenticateUser blocks disabled accounts and reports clear failure reasons', () => {
  const disabledSigner: User = {
    id: 'user-signer-1',
    username: 'lisi',
    passwordHash: hashPassword('pass1234', 's1'),
    status: 'disabled',
    name: '李四',
    role: 'signer',
    title: '签署员',
    department: '法务部',
    email: 'lisi@test.com',
    phone: '13900000001',
    avatar: '👩‍💼',
    authorizedSealIds: [],
    createdAt: '2026-02-01',
  };
  const { users } = ensureBootstrapUsers([disabledSigner]);

  const emptyRes = authenticateUser(users, '', 'abc123');
  assert.equal(emptyRes.ok, false);
  if (!emptyRes.ok) assert.equal(emptyRes.reason, 'empty_fields');

  const disabledRes = authenticateUser(users, 'lisi', 'pass1234');
  assert.equal(disabledRes.ok, false);
  if (!disabledRes.ok) assert.equal(disabledRes.reason, 'disabled');

  const unknownRes = authenticateUser(users, 'unknown_user', 'abc123');
  assert.equal(unknownRes.ok, false);
  if (!unknownRes.ok) assert.equal(unknownRes.reason, 'user_not_found');
});

test('validateNewUserCredentials enforces unique username and minimum password length', () => {
  const { users } = ensureBootstrapUsers([]);
  const dup = validateNewUserCredentials({
    name: '黄微二号',
    username: '黄微',
    password: 'pass1234',
    existingUsers: users,
  });
  assert.equal(dup.valid, false);

  const shortPwd = validateNewUserCredentials({
    name: '周敏',
    username: 'zhoumin',
    password: '123',
    existingUsers: users,
  });
  assert.equal(shortPwd.valid, false);

  const ok = validateNewUserCredentials({
    name: '周敏',
    username: 'zhoumin',
    password: 'pass1234',
    existingUsers: users,
  });
  assert.equal(ok.valid, true);
});

test('validatePasswordChange verifies old password and rejects mismatches', () => {
  const admin = buildDefaultAdminUser();
  const wrongOld = validatePasswordChange({
    user: admin,
    currentPassword: 'wrong',
    newPassword: 'newpass1',
    confirmPassword: 'newpass1',
  });
  assert.equal(wrongOld.valid, false);

  const mismatch = validatePasswordChange({
    user: admin,
    currentPassword: 'abc123',
    newPassword: 'newpass1',
    confirmPassword: 'newpass2',
  });
  assert.equal(mismatch.valid, false);

  const valid = validatePasswordChange({
    user: admin,
    currentPassword: 'abc123',
    newPassword: 'newpass1',
    confirmPassword: 'newpass1',
  });
  assert.equal(valid.valid, true);
  if (valid.valid) {
    assert.equal(verifyPassword('newpass1', valid.newHash), true);
  }
});

test('session creation and resolution rejects tampered or disabled sessions', () => {
  const { users, adminUser } = ensureBootstrapUsers([]);
  const session = createAuthSessionRecord(adminUser, '2026-11-17T10:00:00.000Z');
  const resolved = resolveAuthenticatedUserFromSession(JSON.stringify(session), users);
  assert.equal(resolved?.id, adminUser.id);

  const tampered = { ...session, sig: '0'.repeat(64) };
  assert.equal(resolveAuthenticatedUserFromSession(JSON.stringify(tampered), users), null);
  assert.equal(resolveAuthenticatedUserFromSession(null, users), null);

  const disabledList = users.map((u) => (u.id === adminUser.id ? { ...u, status: 'disabled' as const } : u));
  assert.equal(resolveAuthenticatedUserFromSession(JSON.stringify(session), disabledList), null);
});

test('mergeCloudAndLocalUsers preserves locally created users and password changes when cloud sync is pending', () => {
  const cloudAdmin = buildDefaultAdminUser();
  const localNewUser: User = {
    id: 'user-zhoumin',
    username: 'zhoumin',
    passwordHash: hashPassword('pass1234', 'zm'),
    status: 'active',
    name: '周敏',
    role: 'signer',
    title: '签署经办人',
    department: '业务部',
    email: 'zhoumin@company.com',
    phone: '13800001111',
    avatar: '🧑‍💼',
    authorizedSealIds: ['seal-company'],
    createdAt: '2026-11-17',
  };
  const updatedCloudAdmin: User = {
    ...cloudAdmin,
    passwordHash: hashPassword('updatedPass', 'up'),
  };

  const merged = mergeCloudAndLocalUsers([cloudAdmin], [updatedCloudAdmin, localNewUser], {
    upserts: {
      [updatedCloudAdmin.id]: updatedCloudAdmin,
      [localNewUser.id]: localNewUser,
    },
    deletes: [],
  });

  assert.equal(merged.users.length, 2);
  assert.equal(authenticateUser(merged.users, 'zhoumin', 'pass1234').ok, true);
  assert.equal(authenticateUser(merged.users, '黄微', 'updatedPass').ok, true);
});

test('sanitizeUserForFirestore strips undefined keys to prevent Firestore write rejection', () => {
  const userWithUndefined: User = {
    ...buildDefaultAdminUser(),
    lastLoginAt: undefined,
  };
  const sanitized = sanitizeUserForFirestore(userWithUndefined);
  assert.equal('lastLoginAt' in sanitized, false);
});

test('reconcilePendingUserSyncWithCloud prunes synced users and keeps truly pending ones', () => {
  const syncedUser: User = {
    id: 'user-1',
    username: 'u1',
    passwordHash: hashPassword('pass1234', 's1'),
    status: 'active',
    name: '已同步用户',
    role: 'signer',
    title: '经办',
    department: '法务',
    email: 'u1@test.com',
    phone: '13800000001',
    avatar: '🧑‍💼',
    authorizedSealIds: ['seal-1'],
    createdAt: '2026-11-17',
  };
  const pendingOnlyUser: User = {
    ...syncedUser,
    id: 'user-2',
    username: 'u2',
    name: '待同步用户',
  };

  const next = reconcilePendingUserSyncWithCloud([syncedUser], {
    upserts: {
      [syncedUser.id]: syncedUser,
      [pendingOnlyUser.id]: pendingOnlyUser,
    },
    deletes: ['user-deleted-already', 'user-1'],
  });

  assert.equal(Boolean(next.upserts[syncedUser.id]), false);
  assert.equal(Boolean(next.upserts[pendingOnlyUser.id]), true);
  assert.deepEqual(next.deletes, ['user-1']);
});
