import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  hasVisibleBordersInStylesXml,
  inspectWorksheetDimensions,
  normalizeWorksheetXmlForPdf,
  preprocessXlsxForPdfConversion,
} from './excelPdfPreprocessor.ts';

test('inspectWorksheetDimensions ignores infinite trailing col definitions and counts active merged columns', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>
    <col min="1" max="1" width="8" customWidth="1"/>
    <col min="2" max="2" width="24" customWidth="1"/>
    <col min="3" max="8" width="18" customWidth="1"/>
    <col min="9" max="16384" width="8.43"/>
  </cols>
  <sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>Title</t></is></c></row>
    <row r="2"><c r="A2"><v>1</v></c><c r="H2" t="inlineStr"><is><t>Note</t></is></c></row>
  </sheetData>
  <mergeCells count="1"><mergeCell ref="A1:H1"/></mergeCells>
</worksheet>`;

  const metrics = inspectWorksheetDimensions(xml);
  assert.equal(metrics.maxUsedCol, 8);
  assert.equal(metrics.maxUsedRow, 2);
  assert.equal(metrics.totalCharWidth, 8 + 24 + 6 * 18); // 140
});

test('normalizeWorksheetXmlForPdf converts wide sheets without pageSetup to Landscape A4 fitToWidth=1 fitToHeight=0', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>
    <col min="1" max="8" width="18" customWidth="1"/>
  </cols>
  <sheetData>
    <row r="1"><c r="A1" t="inlineStr"><is><t>A</t></is></c><c r="H1" t="inlineStr"><is><t>H</t></is></c></row>
  </sheetData>
</worksheet>`;

  const normalized = normalizeWorksheetXmlForPdf(xml, true);
  assert.match(normalized, /<sheetPr><pageSetUpPr fitToPage="1"\/><\/sheetPr>/);
  assert.match(normalized, /<pageMargins left="0\.35" right="0\.35"/);
  assert.match(normalized, /<pageSetup[^>]*paperSize="9"/);
  assert.match(normalized, /<pageSetup[^>]*orientation="landscape"/);
  assert.match(normalized, /<pageSetup[^>]*fitToWidth="1"/);
  assert.match(normalized, /<pageSetup[^>]*fitToHeight="0"/);
  assert.doesNotMatch(normalized, /<printOptions gridLines="1"/);
});

test('normalizeWorksheetXmlForPdf keeps narrow sheets in Portrait A4 and enables gridLines when workbook has no borders', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetPr><tabColor rgb="FF1F4E78"/></sheetPr>
  <cols><col min="1" max="4" width="14" customWidth="1"/></cols>
  <sheetData>
    <row r="1"><c r="A1"><v>1</v></c><c r="D1"><v>2</v></c></row>
  </sheetData>
  <pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>
  <pageSetup orientation="portrait"/>
</worksheet>`;

  const normalized = normalizeWorksheetXmlForPdf(xml, false);
  assert.match(normalized, /<sheetPr><tabColor rgb="FF1F4E78"\/><pageSetUpPr fitToPage="1"\/><\/sheetPr>/);
  assert.match(normalized, /<printOptions gridLines="1"\/>/);
  assert.match(normalized, /<pageSetup[^>]*orientation="portrait"/);
  assert.match(normalized, /<pageSetup[^>]*paperSize="9"/);
  assert.match(normalized, /<pageSetup[^>]*fitToWidth="1"/);
});

test('normalizeWorksheetXmlForPdf preserves explicit fitToPage or custom scale settings', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
  <cols><col min="1" max="10" width="20" customWidth="1"/></cols>
  <sheetData><row r="1"><c r="J1"><v>99</v></c></row></sheetData>
  <pageSetup paperSize="9" orientation="portrait" fitToWidth="2" fitToHeight="1"/>
</worksheet>`;

  const normalized = normalizeWorksheetXmlForPdf(xml, true);
  assert.match(normalized, /orientation="portrait"/);
  assert.match(normalized, /fitToWidth="2"/);
  assert.match(normalized, /fitToHeight="1"/);
});

test('hasVisibleBordersInStylesXml distinguishes unbordered workbooks from styled tables', () => {
  const emptyStyles = `<styleSheet><borders count="1"><border><left/><right/><top/><bottom/></border></borders></styleSheet>`;
  const borderedStyles = `<styleSheet><borders count="2"><border><left/></border><border><left style="thin"/></border></borders></styleSheet>`;
  assert.equal(hasVisibleBordersInStylesXml(emptyStyles), false);
  assert.equal(hasVisibleBordersInStylesXml(borderedStyles), true);
});

test('preprocessXlsxForPdfConversion rewrites OOXML worksheet inside real .xlsx zip buffer safely', async () => {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types/>');
  zip.file('xl/styles.xml', '<styleSheet><borders count="1"><border><left/></border></borders></styleSheet>');
  zip.file(
    'xl/worksheets/sheet1.xml',
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="8" width="18"/></cols><sheetData><row r="1"><c r="H1"><v>42</v></c></row></sheetData></worksheet>`
  );
  const input = await zip.generateAsync({ type: 'nodebuffer' });
  const output = await preprocessXlsxForPdfConversion(input);

  const outZip = await JSZip.loadAsync(output);
  const outSheet = await outZip.file('xl/worksheets/sheet1.xml')?.async('string');
  assert.ok(outSheet);
  assert.match(outSheet, /fitToPage="1"/);
  assert.match(outSheet, /orientation="landscape"/);
  assert.match(outSheet, /fitToWidth="1"/);
  assert.match(outSheet, /gridLines="1"/);
});
