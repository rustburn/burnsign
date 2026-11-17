import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  DOCX_PAGE_NUM_TOKEN,
  DOCX_NUM_PAGES_TOKEN,
  normalizeSpacingLineRule,
  replacePageFieldsInXml,
  splitTablesAtPageBreaks,
  preprocessDocxBufferForRender,
} from './docxPaginator';

test('normalizeSpacingLineRule adds w:lineRule="auto" only when w:line is present and w:lineRule is missing', () => {
  const input = [
    '<w:pPr>',
    '<w:spacing w:before="120" w:after="120" w:line="360"/>',
    '<w:spacing w:line="280" w:lineRule="exact"/>',
    '<w:spacing w:before="0" w:after="60"/>',
    '</w:pPr>',
  ].join('');

  const output = normalizeSpacingLineRule(input);
  assert.ok(output.includes('<w:spacing w:before="120" w:after="120" w:line="360" w:lineRule="auto"/>'));
  assert.ok(output.includes('<w:spacing w:line="280" w:lineRule="exact"/>'));
  assert.ok(output.includes('<w:spacing w:before="0" w:after="60"/>'));
});

test('replacePageFieldsInXml converts fldSimple and complex fldChar PAGE/NUMPAGES fields preserving rPr', () => {
  const xml = [
    '<w:p>',
    '<w:fldSimple w:instr=" PAGE "><w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t>1</w:t></w:r></w:fldSimple>',
    '<w:r><w:t> / </w:t></w:r>',
    '<w:r><w:fldChar w:fldCharType="begin"/></w:r>',
    '<w:r><w:instrText xml:space="preserve"> NUMPAGES </w:instrText></w:r>',
    '<w:r><w:fldChar w:fldCharType="separate"/></w:r>',
    '<w:r><w:rPr><w:b/><w:sz w:val="18"/></w:rPr><w:t>3</w:t></w:r>',
    '<w:r><w:fldChar w:fldCharType="end"/></w:r>',
    '<w:fldSimple w:instr=" DATE "><w:r><w:t>2026-11-10</w:t></w:r></w:fldSimple>',
    '</w:p>',
  ].join('');

  const result = replacePageFieldsInXml(xml);
  assert.ok(result.includes(`<w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t>${DOCX_PAGE_NUM_TOKEN}</w:t></w:r>`));
  assert.ok(result.includes(`<w:r><w:rPr><w:b/><w:sz w:val="18"/></w:rPr><w:t>${DOCX_NUM_PAGES_TOKEN}</w:t></w:r>`));
  assert.ok(result.includes('<w:fldSimple w:instr=" DATE "><w:r><w:t>2026-11-10</w:t></w:r></w:fldSimple>'));
});

test('splitTablesAtPageBreaks splits multi-page table at lastRenderedPageBreak, repeats tblHeader, and restarts vMerge', () => {
  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
  <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
    <w:body>
      <w:p><w:r><w:t>Title</w:t></w:r></w:p>
      <w:tbl>
        <w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr>
        <w:tblGrid><w:gridCol w:w="4500"/><w:gridCol w:w="4500"/></w:tblGrid>
        <w:tr>
          <w:trPr><w:tblHeader/></w:trPr>
          <w:tc><w:p><w:r><w:t>Col A</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>Col B</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:tcPr><w:vMerge w:val="restart"/></w:tcPr><w:p><w:r><w:t>Group 1</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>Row 1</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:tcPr><w:vMerge/></w:tcPr><w:p><w:lastRenderedPageBreak/><w:r><w:t></w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>Row 2 on Page 2</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
      <w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr>
    </w:body>
  </w:document>`;

  const split = splitTablesAtPageBreaks(docXml);
  const tblMatches = split.match(/<w:tbl>/g) || [];
  assert.equal(tblMatches.length, 2, 'Table should split into 2 consecutive <w:tbl> blocks');
  assert.ok(split.includes('<w:br w:type="page"/>'), 'Split tables must be separated by a page break');

  // Header row should be repeated in both tables
  const headerMatches = split.match(/<w:tblHeader\/>/g) || [];
  assert.equal(headerMatches.length, 2, 'Repeating tblHeader should appear in both split tables');

  // Continuation row's <w:vMerge/> must be converted to restart in table 2
  const secondTable = split.split('<w:br w:type="page"/>')[1];
  assert.ok(secondTable.includes('<w:vMerge w:val="restart"/>'));
  assert.equal(secondTable.includes('<w:lastRenderedPageBreak/>'), false);
});

test('splitTablesAtPageBreaks handles nested tables safely without corrupting outer boundaries', () => {
  const nestedDocXml = `<w:document><w:body>
    <w:tbl>
      <w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr>
      <w:tr>
        <w:tc>
          <w:tbl>
            <w:tr><w:tc><w:p><w:r><w:t>Nested cell</w:t></w:r></w:p></w:tc></w:tr>
          </w:tbl>
        </w:tc>
      </w:tr>
      <w:tr>
        <w:tc><w:p><w:lastRenderedPageBreak/><w:r><w:t>Page 2 row</w:t></w:r></w:p></w:tc>
      </w:tr>
    </w:tbl>
  </w:body></w:document>`;

  const split = splitTablesAtPageBreaks(nestedDocXml);
  assert.ok(split.includes('Nested cell'));
  assert.ok(split.includes('Page 2 row'));
  assert.equal((split.match(/<w:br w:type="page"\/>/g) || []).length, 1);
  // 2 outer tables + 1 nested table = 3 <w:tbl>
  assert.equal((split.match(/<w:tbl>/g) || []).length, 3);
});

test('preprocessDocxBufferForRender transforms document, styles, and headers/footers without mutating input buffer', async () => {
  const zip = new JSZip();
  zip.file(
    'word/document.xml',
    `<w:document><w:body><w:tbl><w:tr><w:tc><w:p><w:pPr><w:spacing w:line="300"/></w:pPr><w:r><w:t>P1</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:lastRenderedPageBreak/><w:r><w:t>P2</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`
  );
  zip.file(
    'word/styles.xml',
    `<w:styles><w:docDefaults><w:pPrDefault><w:pPr><w:spacing w:line="276"/></w:pPr></w:pPrDefault></w:docDefaults></w:styles>`
  );
  zip.file(
    'word/footer1.xml',
    `<w:ftr><w:p><w:fldSimple w:instr=" PAGE "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>`
  );

  const originalBuf = await zip.generateAsync({ type: 'arraybuffer' });
  const originalCopy = new Uint8Array(originalBuf.slice(0));

  const processedBuf = await preprocessDocxBufferForRender(originalBuf);
  // Original caller buffer must remain untouched
  assert.deepEqual(new Uint8Array(originalBuf), originalCopy);

  const processedZip = await JSZip.loadAsync(processedBuf);
  const outDoc = await processedZip.file('word/document.xml')!.async('string');
  const outStyles = await processedZip.file('word/styles.xml')!.async('string');
  const outFooter = await processedZip.file('word/footer1.xml')!.async('string');

  assert.equal((outDoc.match(/<w:tbl>/g) || []).length, 2);
  assert.ok(outDoc.includes('w:line="300" w:lineRule="auto"'));
  assert.ok(outStyles.includes('w:line="276" w:lineRule="auto"'));
  assert.ok(outFooter.includes(DOCX_PAGE_NUM_TOKEN));
});
