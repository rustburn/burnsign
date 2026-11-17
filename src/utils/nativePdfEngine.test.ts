import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBenyunComputeAgreementDocx,
  buildStandardCloudContractDocx,
} from './sampleDocxBuilder.ts';
import {
  buildMicrosoftGraphEndpoints,
  detectEngineAvailability,
  getEngineDisplayMeta,
  getLibreOfficePdfFilter,
  getOfficeContentType,
  inferDocumentFileType,
  isExcelExtension,
  isValidPdfBuffer,
  resolveConversionPipeline,
  resolveOfficeExtension,
} from './nativePdfEngine.ts';

test('sampleDocxBuilder generates deterministic bit-for-bit identical base64 across calls', async () => {
  const [a1, a2] = await Promise.all([
    buildBenyunComputeAgreementDocx(),
    buildBenyunComputeAgreementDocx(),
  ]);
  const [b1, b2] = await Promise.all([
    buildStandardCloudContractDocx(),
    buildStandardCloudContractDocx(),
  ]);
  assert.equal(a1, a2);
  assert.equal(b1, b2);
  assert.ok(a1.length > 1000);
});

test('resolveConversionPipeline prioritizes Windows Word COM > WPS SDK > Microsoft Graph > LibreOffice', () => {
  const full = resolveConversionPipeline(
    detectEngineAvailability(
      {
        NATIVE_WORD_CONVERTER_URL: 'http://win-office:8765/convert',
        WPS_CONVERTER_URL: 'http://wps-host:9000/convert',
        MS_GRAPH_TENANT_ID: 't1',
        MS_GRAPH_CLIENT_ID: 'c1',
        MS_GRAPH_CLIENT_SECRET: 's1',
        MS_GRAPH_DRIVE_ID: 'd1',
      },
      { hasLibreOffice: true }
    )
  );
  assert.equal(full.primaryEngine, 'windows-word-com');
  assert.equal(full.nativeEngineAvailable, true);
  assert.deepEqual(full.availableEngines, [
    'windows-word-com',
    'wps-sdk',
    'microsoft-graph',
    'libreoffice',
  ]);

  const graphOnly = resolveConversionPipeline(
    detectEngineAvailability(
      {
        MS_GRAPH_TENANT_ID: 't1',
        MS_GRAPH_CLIENT_ID: 'c1',
        MS_GRAPH_CLIENT_SECRET: 's1',
        MS_GRAPH_USER_ID: 'ops@example.com',
      },
      { hasLibreOffice: true }
    )
  );
  assert.equal(graphOnly.primaryEngine, 'microsoft-graph');
  assert.equal(graphOnly.nativeEngineAvailable, true);
  assert.deepEqual(graphOnly.availableEngines, ['microsoft-graph', 'libreoffice']);

  const loOnly = resolveConversionPipeline(
    detectEngineAvailability({}, { hasLibreOffice: true })
  );
  assert.equal(loOnly.primaryEngine, 'libreoffice');
  assert.equal(loOnly.nativeEngineAvailable, false);
});

test('isValidPdfBuffer validates %PDF- header strictly', () => {
  assert.equal(isValidPdfBuffer(new TextEncoder().encode('%PDF-1.7\n...')), true);
  assert.equal(isValidPdfBuffer(new TextEncoder().encode('<html>500</html>')), false);
  assert.equal(isValidPdfBuffer(new Uint8Array([0x25, 0x50, 0x44])), false);
  assert.equal(isValidPdfBuffer(null), false);
});

test('buildMicrosoftGraphEndpoints constructs drive and user endpoints safely', () => {
  const driveEndpoints = buildMicrosoftGraphEndpoints({
    tenantId: 'contoso-tenant',
    driveId: 'b!drive123',
    tempFileName: 'job 1.docx',
  });
  assert.equal(
    driveEndpoints.tokenUrl,
    'https://login.microsoftonline.com/contoso-tenant/oauth2/v2.0/token'
  );
  assert.equal(
    driveEndpoints.pdfExportUrl,
    'https://graph.microsoft.com/v1.0/drives/b!drive123/root:/_signcraft_tmp/job%201.docx:/content?format=pdf'
  );

  const userEndpoints = buildMicrosoftGraphEndpoints({
    tenantId: 't2',
    userId: 'signer@contoso.com',
    tempFileName: 'a.xlsx',
  });
  assert.equal(
    userEndpoints.uploadUrl,
    'https://graph.microsoft.com/v1.0/users/signer%40contoso.com/drive/root:/_signcraft_tmp/a.xlsx:/content'
  );
});

test('getEngineDisplayMeta identifies native engines cleanly', () => {
  assert.equal(getEngineDisplayMeta('windows-word-com').isNativeWordOrWps, true);
  assert.equal(getEngineDisplayMeta('wps-sdk').isNativeWordOrWps, true);
  assert.equal(getEngineDisplayMeta('microsoft-graph').isNativeWordOrWps, true);
  assert.equal(getEngineDisplayMeta('libreoffice').isNativeWordOrWps, false);
});

test('resolveOfficeExtension and getLibreOfficePdfFilter detect Word vs Excel accurately', () => {
  assert.equal(resolveOfficeExtension({ explicitExt: 'xlsx' }), 'xlsx');
  assert.equal(resolveOfficeExtension({ fileName: '报价单.xls' }), 'xls');
  assert.equal(
    resolveOfficeExtension({
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
    'xlsx'
  );
  const fakeXlsxZip = new TextEncoder().encode('PK\x03\x04...xl/workbook.xml...');
  assert.equal(resolveOfficeExtension({ buffer: fakeXlsxZip }), 'xlsx');
  assert.equal(getLibreOfficePdfFilter('xlsx'), 'pdf:calc_pdf_Export');
  assert.equal(getLibreOfficePdfFilter('xls'), 'pdf:calc_pdf_Export');
  assert.equal(getLibreOfficePdfFilter('docx'), 'pdf:writer_pdf_Export');
  assert.equal(isExcelExtension('xlsx'), true);
  assert.equal(isExcelExtension('docx'), false);
  assert.equal(
    getOfficeContentType('xlsx'),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  assert.equal(getOfficeContentType('xls'), 'application/vnd.ms-excel');
  assert.equal(inferDocumentFileType(undefined, '2026报价单.xlsx'), 'xlsx');
  assert.equal(inferDocumentFileType(undefined, '预算.xls'), 'xlsx');
  assert.equal(inferDocumentFileType(undefined, '合同.pdf'), 'pdf');
  assert.equal(inferDocumentFileType('xlsx', '任意名称'), 'xlsx');
});
