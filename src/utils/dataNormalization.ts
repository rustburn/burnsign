import type { AuditRecord, DocumentItem, PlacedStamp, Seal, User } from '../types/index.ts';
import { cleanDocumentContent } from './binaryUtils.ts';
import { inferDocumentFileType } from './nativePdfEngine.ts';

function asString(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return fallback;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.length > 0);
}

function asFiniteNumber(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(num) ? num : fallback;
}

export function normalizeUserRecord(raw: unknown): User | null {
  if (!raw || typeof raw !== 'object') return null;
  const u = raw as Partial<User>;
  const id = asString(u.id).trim();
  if (!id) return null;

  const name = asString(u.name || u.username, '未命名用户').trim() || '未命名用户';
  const username = asString(u.username || u.name, name).trim() || name;
  const role: User['role'] =
    u.role === 'admin' || u.role === 'signer' || u.role === 'auditor' ? u.role : 'signer';
  const status: User['status'] = u.status === 'disabled' ? 'disabled' : 'active';

  const companyId = asString(u.companyId).trim() || undefined;
  const companyName = asString(u.companyName).trim() || undefined;

  return {
    ...u,
    id,
    companyId,
    companyName,
    isPlatformAdmin: Boolean(u.isPlatformAdmin),
    name,
    username,
    role,
    status,
    title: asString(u.title, role === 'admin' ? '系统管理员' : '签署经办人'),
    department: asString(u.department, '业务部'),
    email: asString(u.email, ''),
    phone: asString(u.phone, ''),
    avatar: asString(u.avatar, '🧑‍💼'),
    authorizedSealIds: asStringArray(u.authorizedSealIds),
    createdAt: asString(u.createdAt, '2026-01-01'),
  };
}

export function normalizeSealRecord(raw: unknown): Seal | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<Seal>;
  const id = asString(s.id).trim();
  if (!id) return null;

  const validTypes: Seal['type'][] = [
    'company',
    'contract',
    'finance',
    'legal',
    'personal',
    'custom',
  ];
  const type: Seal['type'] = validTypes.includes(s.type as Seal['type'])
    ? (s.type as Seal['type'])
    : 'company';

  const companyId = asString(s.companyId).trim() || undefined;

  return {
    ...s,
    id,
    companyId,
    name: asString(s.name, '未命名印章'),
    type,
    imageUrl: asString(s.imageUrl, ''),
    securityCode: asString(s.securityCode, ''),
    ownerOrg: asString(s.ownerOrg, ''),
    isTransparent: Boolean(s.isTransparent),
    defaultWidth: Math.max(24, asFiniteNumber(s.defaultWidth, 155)),
    defaultHeight: Math.max(24, asFiniteNumber(s.defaultHeight, 155)),
    authorizedUserIds: asStringArray(s.authorizedUserIds),
    createdBy: asString(s.createdBy, 'user-admin'),
    createdAt: asString(s.createdAt, '2026-01-01'),
    usageCount: Math.max(0, asFiniteNumber(s.usageCount, 0)),
    status: s.status === 'suspended' ? 'suspended' : 'active',
  };
}

export function normalizePlacedStamp(raw: unknown, idx = 0): PlacedStamp | null {
  if (!raw || typeof raw !== 'object') return null;
  const st = raw as Partial<PlacedStamp>;
  const id = asString(st.id, `stamp-recovered-${idx}`).trim() || `stamp-recovered-${idx}`;
  const validTypes: PlacedStamp['sealType'][] = [
    'company',
    'contract',
    'finance',
    'legal',
    'personal',
    'custom',
  ];
  const sealType: PlacedStamp['sealType'] = validTypes.includes(st.sealType as PlacedStamp['sealType'])
    ? (st.sealType as PlacedStamp['sealType'])
    : 'company';

  const isPagingSlice = Boolean(st.pagingGroupId || typeof st.pagingSliceStartRatio === 'number');
  return {
    ...st,
    id,
    sealId: asString(st.sealId, ''),
    sealName: asString(st.sealName, '电子印章'),
    sealType,
    imageUrl: asString(st.imageUrl, ''),
    x: asFiniteNumber(st.x, 120),
    y: asFiniteNumber(st.y, 120),
    width: Math.max(isPagingSlice ? 1 : 20, asFiniteNumber(st.width, 155)),
    height: Math.max(20, asFiniteNumber(st.height, 155)),
    rotation: asFiniteNumber(st.rotation, 0),
    opacity: Math.max(0.1, Math.min(1, asFiniteNumber(st.opacity, 0.95))),
    pageNumber: Math.max(1, Math.round(asFiniteNumber(st.pageNumber, 1))),
    placedByUserId: asString(st.placedByUserId, ''),
    placedByUserName: asString(st.placedByUserName, '系统用户'),
    placedAt: asString(st.placedAt, ''),
    verificationCode: asString(st.verificationCode, ''),
    includeDateStamp: Boolean(st.includeDateStamp),
    isSignature: Boolean(st.isSignature),
  };
}

export function normalizeDocumentRecord(raw: unknown): DocumentItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Partial<DocumentItem>;
  const id = asString(d.id).trim();
  if (!id) return null;

  const title = asString(d.title, '未命名合同文档');
  const fileName = asString(d.fileName, title);
  const rawStamps = Array.isArray(d.stamps) ? d.stamps : [];
  const stamps = rawStamps
    .map((item, idx) => normalizePlacedStamp(item, idx))
    .filter((item): item is PlacedStamp => item !== null);
  const status: DocumentItem['status'] =
    d.status === 'signed' || d.status === 'archived' ? d.status : 'pending';

  const companyId = asString(d.companyId).trim() || undefined;

  return {
    ...d,
    id,
    companyId,
    title,
    fileName,
    fileType: inferDocumentFileType(d.fileType, fileName || title),
    docNumber: asString(d.docNumber, id),
    category: asString(d.category, '业务合同'),
    content: cleanDocumentContent(asString(d.content, '')),
    pageCount: Math.max(1, Math.round(asFiniteNumber(d.pageCount, 1))),
    status,
    stamps,
    createdBy: asString(d.createdBy, 'user-admin'),
    createdAt: asString(d.createdAt, '2026-01-01'),
    updatedAt: asString(d.updatedAt, '2026-01-01'),
    auditHash: typeof d.auditHash === 'string' ? d.auditHash : undefined,
  };
}

export function normalizeAuditRecord(raw: unknown, idx = 0): AuditRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Partial<AuditRecord>;
  const id = asString(rec.id, `audit-recovered-${idx}`).trim() || `audit-recovered-${idx}`;
  const companyId = asString(rec.companyId).trim() || undefined;
  return {
    id,
    companyId,
    timestamp: asString(rec.timestamp, ''),
    docId: asString(rec.docId, ''),
    docTitle: asString(rec.docTitle, '系统记录'),
    action: rec.action || 'create',
    operatorId: asString(rec.operatorId, ''),
    operatorName: asString(rec.operatorName, '系统'),
    sealName: typeof rec.sealName === 'string' ? rec.sealName : undefined,
    details: asString(rec.details, ''),
    ipAddress: asString(rec.ipAddress, '-'),
    deviceInfo: asString(rec.deviceInfo, 'Web'),
    hash: asString(rec.hash, ''),
  };
}

export function safeJsonParseArray<T>(
  rawJson: string | null | undefined,
  fallback: T[],
  normalizer?: (item: unknown, idx: number) => T | null
): T[] {
  if (!rawJson) return fallback;
  try {
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return fallback;
    if (!normalizer) return parsed as T[];
    return parsed
      .map((item, idx) => normalizer(item, idx))
      .filter((item): item is T => item !== null);
  } catch {
    return fallback;
  }
}
