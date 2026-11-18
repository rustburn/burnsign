import test from 'node:test';
import assert from 'node:assert/strict';
import { canUserUseSeal, getUserAvailableSeals, validateStampPlacement } from './sealPermissions.ts';
import type { User, Seal } from '../types/index.ts';

const mockAdmin: User = {
  id: 'u-admin',
  name: '张总',
  role: 'admin',
  title: '总经理',
  department: '总经办',
  email: 'admin@company.com',
  phone: '13800138000',
  avatar: '👨‍💼',
  authorizedSealIds: [],
  createdAt: '2026-01-01',
};

const mockSigner: User = {
  id: 'u-signer',
  name: '李经理',
  role: 'signer',
  title: '财务主管',
  department: '财务部',
  email: 'finance@company.com',
  phone: '13900139000',
  avatar: '👩‍💼',
  authorizedSealIds: ['seal-finance'],
  createdAt: '2026-01-02',
};

const activeSeal1: Seal = {
  id: 'seal-company',
  name: '企业官方公章',
  type: 'company',
  imageUrl: '',
  securityCode: '1101080012345',
  ownerOrg: '北京华创数字科技有限公司',
  isTransparent: true,
  defaultWidth: 150,
  defaultHeight: 150,
  authorizedUserIds: ['u-admin'],
  createdBy: 'u-admin',
  createdAt: '2026-01-01',
  usageCount: 12,
  status: 'active',
};

const activeSeal2: Seal = {
  id: 'seal-finance',
  name: '财务专用章',
  type: 'finance',
  imageUrl: '',
  securityCode: '1101080098765',
  ownerOrg: '北京华创数字科技有限公司',
  isTransparent: true,
  defaultWidth: 150,
  defaultHeight: 150,
  authorizedUserIds: ['u-signer'],
  createdBy: 'u-admin',
  createdAt: '2026-01-01',
  usageCount: 4,
  status: 'active',
};

const suspendedSeal: Seal = {
  id: 'seal-suspended',
  name: '已作废合同章',
  type: 'contract',
  imageUrl: '',
  securityCode: '1101080000000',
  ownerOrg: '北京华创数字科技有限公司',
  isTransparent: true,
  defaultWidth: 150,
  defaultHeight: 150,
  authorizedUserIds: ['u-signer', 'u-admin'],
  createdBy: 'u-admin',
  createdAt: '2026-01-01',
  usageCount: 0,
  status: 'suspended',
};

test('Admin can use all active seals', () => {
  assert.equal(canUserUseSeal(mockAdmin, activeSeal1), true);
  assert.equal(canUserUseSeal(mockAdmin, activeSeal2), true);
});

test('Suspended seal cannot be used even by Admin', () => {
  assert.equal(canUserUseSeal(mockAdmin, suspendedSeal), false);
  assert.equal(canUserUseSeal(mockSigner, suspendedSeal), false);
});

test('Signer can only use authorized seals', () => {
  assert.equal(canUserUseSeal(mockSigner, activeSeal2), true);
  assert.equal(canUserUseSeal(mockSigner, activeSeal1), false);
});

test('getUserAvailableSeals returns only authorized active seals for signer', () => {
  const seals = [activeSeal1, activeSeal2, suspendedSeal];
  const available = getUserAvailableSeals(mockSigner, seals);
  assert.equal(available.length, 1);
  assert.equal(available[0].id, 'seal-finance');
});

test('validateStampPlacement clamps coordinates properly', () => {
  const result = validateStampPlacement(-50, 1000, 150, 150, 800, 1000);
  assert.equal(result.clampedX, 0);
  assert.equal(result.clampedY, 850);
});
