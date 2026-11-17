export type PdfConversionEngineId =
  | 'windows-word-com'
  | 'wps-sdk'
  | 'microsoft-graph'
  | 'libreoffice'
  | 'none';

export interface EngineAvailability {
  hasWindowsWordGateway: boolean;
  hasWpsSdkOrGateway: boolean;
  hasMicrosoftGraph: boolean;
  hasLibreOffice: boolean;
}

export interface EngineHealthPayload {
  ok: boolean;
  libreOfficeAvailable: boolean;
  calcAvailable?: boolean;
  nativeEngineAvailable: boolean;
  primaryEngine: PdfConversionEngineId;
  availableEngines: PdfConversionEngineId[];
  engines: {
    windowsWordCom: boolean;
    wpsSdk: boolean;
    microsoftGraph: boolean;
    libreoffice: boolean;
  };
}

export interface ConversionEnvConfig {
  NATIVE_WORD_CONVERTER_URL?: string;
  NATIVE_WORD_CONVERTER_TOKEN?: string;
  WPS_CONVERTER_URL?: string;
  WPS_CONVERTER_TOKEN?: string;
  MS_GRAPH_TENANT_ID?: string;
  MS_GRAPH_CLIENT_ID?: string;
  MS_GRAPH_CLIENT_SECRET?: string;
  MS_GRAPH_DRIVE_ID?: string;
  MS_GRAPH_USER_ID?: string;
}

export function detectEngineAvailability(
  env: ConversionEnvConfig,
  runtimeFlags: { hasLibreOffice: boolean; hasLocalWpsCli?: boolean }
): EngineAvailability {
  const hasWindowsWordGateway = Boolean(env.NATIVE_WORD_CONVERTER_URL?.trim());
  const hasWpsSdkOrGateway = Boolean(
    env.WPS_CONVERTER_URL?.trim() || runtimeFlags.hasLocalWpsCli
  );
  const hasMicrosoftGraph = Boolean(
    env.MS_GRAPH_TENANT_ID?.trim() &&
      env.MS_GRAPH_CLIENT_ID?.trim() &&
      env.MS_GRAPH_CLIENT_SECRET?.trim() &&
      (env.MS_GRAPH_DRIVE_ID?.trim() || env.MS_GRAPH_USER_ID?.trim())
  );
  const hasLibreOffice = Boolean(runtimeFlags.hasLibreOffice);

  return {
    hasWindowsWordGateway,
    hasWpsSdkOrGateway,
    hasMicrosoftGraph,
    hasLibreOffice,
  };
}

/**
 * Resolves the prioritized conversion engine chain:
 * 1. Windows Microsoft Word COM gateway
 * 2. WPS Office SDK / conversion gateway
 * 3. Microsoft Graph API (official cloud Word PDF export)
 * 4. LibreOffice headless fallback
 */
export function resolveConversionPipeline(availability: EngineAvailability): {
  primaryEngine: PdfConversionEngineId;
  availableEngines: PdfConversionEngineId[];
  nativeEngineAvailable: boolean;
} {
  const availableEngines: PdfConversionEngineId[] = [];
  if (availability.hasWindowsWordGateway) availableEngines.push('windows-word-com');
  if (availability.hasWpsSdkOrGateway) availableEngines.push('wps-sdk');
  if (availability.hasMicrosoftGraph) availableEngines.push('microsoft-graph');
  if (availability.hasLibreOffice) availableEngines.push('libreoffice');

  const primaryEngine: PdfConversionEngineId = availableEngines[0] ?? 'none';
  const nativeEngineAvailable =
    availability.hasWindowsWordGateway ||
    availability.hasWpsSdkOrGateway ||
    availability.hasMicrosoftGraph;

  return {
    primaryEngine,
    availableEngines,
    nativeEngineAvailable,
  };
}

/**
 * Verifies a binary payload starts with the PDF magic header (%PDF-).
 */
export function isValidPdfBuffer(bytes: Uint8Array | Buffer | null | undefined): boolean {
  if (!bytes || bytes.length < 5) return false;
  return (
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  );
}

export interface MicrosoftGraphEndpoints {
  tokenUrl: string;
  uploadUrl: string;
  pdfExportUrl: string;
  cleanupUrl: string;
}

export function buildMicrosoftGraphEndpoints(params: {
  tenantId: string;
  driveId?: string;
  userId?: string;
  tempFileName: string;
}): MicrosoftGraphEndpoints {
  const tenant = encodeURIComponent(params.tenantId.trim());
  const safeFileName = encodeURIComponent(params.tempFileName);
  const drivePrefix = params.driveId?.trim()
    ? `https://graph.microsoft.com/v1.0/drives/${encodeURIComponent(params.driveId.trim())}`
    : `https://graph.microsoft.com/v1.0/users/${encodeURIComponent((params.userId || '').trim())}/drive`;

  const itemPathUrl = `${drivePrefix}/root:/_signcraft_tmp/${safeFileName}`;
  return {
    tokenUrl: `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
    uploadUrl: `${itemPathUrl}:/content`,
    pdfExportUrl: `${itemPathUrl}:/content?format=pdf`,
    cleanupUrl: itemPathUrl,
  };
}

export function getEngineDisplayMeta(engine: PdfConversionEngineId | string | null | undefined): {
  label: string;
  isNativeWordOrWps: boolean;
} {
  switch (engine) {
    case 'windows-word-com':
      return { label: 'Windows Office COM 原生引擎', isNativeWordOrWps: true };
    case 'wps-sdk':
      return { label: 'WPS Office 原生转换引擎', isNativeWordOrWps: true };
    case 'microsoft-graph':
      return { label: 'Microsoft Graph 官方云端引擎', isNativeWordOrWps: true };
    case 'libreoffice':
      return { label: 'LibreOffice 兼容引擎', isNativeWordOrWps: false };
    default:
      return { label: '浏览器兼容预览', isNativeWordOrWps: false };
  }
}

export type OfficeFileExtension = 'docx' | 'doc' | 'xlsx' | 'xls';

/**
 * Resolves the source Office format (Word vs Excel, OOXML vs legacy binary)
 * from explicit extension header, filename, MIME content-type, or binary magic.
 */
export function resolveOfficeExtension(opts: {
  explicitExt?: string;
  fileName?: string;
  contentType?: string;
  buffer?: Uint8Array | Buffer;
}): OfficeFileExtension {
  const candidates = [opts.explicitExt, opts.fileName]
    .filter(Boolean)
    .map((v) => String(v).trim().toLowerCase());

  for (const val of candidates) {
    if (val === 'xlsx' || val.endsWith('.xlsx')) return 'xlsx';
    if (val === 'xls' || val.endsWith('.xls')) return 'xls';
    if (val === 'doc' || val.endsWith('.doc')) return 'doc';
    if (val === 'docx' || val.endsWith('.docx')) return 'docx';
  }

  const ct = (opts.contentType || '').toLowerCase();
  if (ct.includes('spreadsheetml')) return 'xlsx';
  if (ct.includes('ms-excel')) return 'xls';
  if (ct.includes('msword')) return 'doc';
  if (ct.includes('wordprocessingml')) return 'docx';

  // Inspect OOXML ZIP central directory/entries or legacy OLE2 header
  const buf = opts.buffer;
  if (buf && buf.length >= 4) {
    if (buf[0] === 0x50 && buf[1] === 0x4b) {
      // PK zip: scan ASCII markers inside buffer for xl/ vs word/
      const sample = new TextDecoder('latin1').decode(buf.subarray(0, Math.min(buf.length, 65536)));
      if (sample.includes('xl/workbook.xml') || sample.includes('xl/worksheets/')) {
        return 'xlsx';
      }
      if (sample.includes('word/document.xml')) {
        return 'docx';
      }
    }
    if (buf[0] === 0xd0 && buf[1] === 0xcf && buf[2] === 0x11 && buf[3] === 0xe0) {
      // Legacy OLE2 binary (.doc or .xls); default to doc unless Workbook marker exists
      const sample = new TextDecoder('latin1').decode(buf);
      if (sample.includes('W\0o\0r\0k\0b\0o\0o\0k') || sample.includes('Workbook')) {
        return 'xls';
      }
      return 'doc';
    }
  }

  return 'docx';
}

export function getLibreOfficePdfFilter(ext: OfficeFileExtension): string {
  return ext === 'xlsx' || ext === 'xls' ? 'pdf:calc_pdf_Export' : 'pdf:writer_pdf_Export';
}

export function isExcelExtension(ext: OfficeFileExtension | string): boolean {
  const lower = String(ext || '').toLowerCase();
  return lower === 'xlsx' || lower === 'xls' || lower.endsWith('.xlsx') || lower.endsWith('.xls');
}

export function getOfficeContentType(ext: OfficeFileExtension): string {
  switch (ext) {
    case 'xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    case 'xls':
      return 'application/vnd.ms-excel';
    case 'doc':
      return 'application/msword';
    case 'docx':
    default:
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
}

export function inferDocumentFileType(
  explicitType?: string | null,
  title?: string | null
): 'template' | 'docx' | 'pdf' | 'xlsx' {
  if (explicitType === 'pdf' || explicitType === 'docx' || explicitType === 'xlsx' || explicitType === 'template') {
    return explicitType;
  }
  const lower = (title || '').toLowerCase();
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) return 'xlsx';
  return 'docx';
}

