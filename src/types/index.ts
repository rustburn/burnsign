export type UserRole = 'admin' | 'signer' | 'auditor';
export type UserAccountStatus = 'active' | 'disabled';
export type CompanyStatus = 'active' | 'disabled';

export interface Company {
  id: string;
  name: string;
  status: CompanyStatus;
  createdAt: string;
}

export interface CompanyAdminSummary {
  id: string;
  username: string;
  name: string;
  status: UserAccountStatus;
  createdAt?: string;
}

export interface CompanyWithAdmins extends Company {
  adminAccounts: CompanyAdminSummary[];
}

export interface User {
  id: string;
  companyId?: string;
  companyName?: string;
  isPlatformAdmin?: boolean;
  username?: string; // Globally unique login account identifier
  passwordHash?: string; // Salted SHA-256 digest: sha256$<salt>$<hex>
  status?: UserAccountStatus;
  lastLoginAt?: string;
  name: string;
  role: UserRole;
  title: string;
  department: string;
  email: string;
  phone: string;
  avatar: string;
  authorizedSealIds: string[]; // List of seal IDs this user is authorized to use
  createdAt: string;
}

export type SealType = 'company' | 'contract' | 'finance' | 'legal' | 'personal' | 'custom';

export interface Seal {
  id: string;
  companyId?: string;
  name: string;
  type: SealType;
  imageUrl: string; // Serving URL (/api/files/seals/...) or Base64 Data URL while editing
  imageFileName?: string; // Filename inside uploads/seals folder
  securityCode: string; // 13-16 digit official registration / anti-counterfeit code
  ownerOrg: string;
  isTransparent: boolean;
  defaultWidth: number; // in pixels at 100% scale
  defaultHeight: number;
  authorizedUserIds: string[]; // User IDs allowed to use this seal
  createdBy: string;
  createdAt: string;
  usageCount: number;
  status: 'active' | 'suspended';
}

export type PagingSealEdge = 'right' | 'left';

export interface PlacedStamp {
  id: string;
  sealId: string;
  sealName: string;
  sealType: SealType;
  imageUrl: string;
  x: number; // percentage or px on canvas
  y: number;
  width: number;
  height: number;
  rotation: number; // degrees -180 to 180
  opacity: number; // 0.1 to 1.0
  pageNumber: number;
  placedByUserId: string;
  placedByUserName: string;
  placedAt: string;
  verificationCode: string;
  includeDateStamp?: boolean;
  dateStampText?: string;
  isSignature?: boolean;
  pagingGroupId?: string;
  pagingEdge?: PagingSealEdge;
  pagingSliceIndex?: number;
  pagingSliceTotal?: number;
  pagingSliceStartRatio?: number;
  pagingSliceEndRatio?: number;
  pagingYRatio?: number;
  pagingFullWidth?: number;
  pagingFullHeight?: number;
}

export type DocumentStatus = 'draft' | 'pending' | 'signed' | 'archived';
export type DocumentFileType = 'template' | 'docx' | 'pdf' | 'xlsx';

export interface DocumentItem {
  id: string;
  companyId?: string;
  title: string;
  docNumber: string;
  category: string;
  fileType?: DocumentFileType;
  fileName?: string;
  storedFileName?: string; // Filename inside uploads/documents folder
  fileUrl?: string; // Serving URL (/api/files/documents/...)
  fileSize?: number; // Byte size of stored binary file
  content: string; // HTML formatted content
  rawFileBase64?: string; // In-memory Base64 for PDF, DOCX, or XLSX (never stored in SQLite)
  binaryChunkCount?: number;
  hasExternalBinary?: boolean; // True when binary is stored on disk in uploads/documents
  pageCount: number;
  status: DocumentStatus;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  stamps: PlacedStamp[];
  auditHash?: string;
}

export interface AuditRecord {
  id: string;
  companyId?: string;
  docId: string;
  docTitle: string;
  action:
    | 'create'
    | 'upload_seal'
    | 'authorize_user'
    | 'stamp_document'
    | 'verify_stamp'
    | 'export_document'
    | 'user_login'
    | 'user_logout'
    | 'change_password'
    | 'manage_company';
  operatorId: string;
  operatorName: string;
  sealName?: string;
  details: string;
  timestamp: string;
  ipAddress: string;
  deviceInfo: string;
  hash: string;
}
