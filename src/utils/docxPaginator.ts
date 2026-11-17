import JSZip from 'jszip';

export const DOCX_PAGE_NUM_TOKEN = '__DOCX_PAGE_NUM__';
export const DOCX_NUM_PAGES_TOKEN = '__DOCX_NUM_PAGES__';

/**
 * Finds balanced XML element spans matching `<tagName ...>...</tagName>` or self-closing `<tagName .../>`
 * starting from searchFrom within parentXml. Skips nested tags of the same tagName cleanly.
 */
function findNextElementSpan(
  xml: string,
  tagName: string,
  searchFrom: number = 0
): { start: number; end: number; innerStart: number; innerEnd: number; openTag: string; isSelfClosing: boolean } | null {
  let idx = searchFrom;
  const openPrefix = `<${tagName}`;

  while (idx < xml.length) {
    const pos = xml.indexOf(openPrefix, idx);
    if (pos === -1) return null;

    const nextChar = xml[pos + openPrefix.length];
    if (nextChar !== '>' && nextChar !== '/' && nextChar !== ' ' && nextChar !== '\t' && nextChar !== '\n' && nextChar !== '\r') {
      idx = pos + openPrefix.length;
      continue;
    }

    // Scan to end of opening tag (respecting attribute quotes)
    let cursor = pos + openPrefix.length;
    let inQuote: '"' | "'" | null = null;
    let tagEnd = -1;
    while (cursor < xml.length) {
      const ch = xml[cursor];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === '>') {
        tagEnd = cursor;
        break;
      }
      cursor++;
    }
    if (tagEnd === -1) return null;

    const openTag = xml.slice(pos, tagEnd + 1);
    const isSelfClosing = xml[tagEnd - 1] === '/';
    if (isSelfClosing) {
      return {
        start: pos,
        end: tagEnd + 1,
        innerStart: tagEnd + 1,
        innerEnd: tagEnd + 1,
        openTag,
        isSelfClosing: true,
      };
    }

    // Track nesting depth for nested elements of the same tagName (e.g. nested <w:tbl>)
    let depth = 1;
    let scan = tagEnd + 1;
    const closeTag = `</${tagName}>`;

    while (scan < xml.length && depth > 0) {
      const nextOpen = xml.indexOf(openPrefix, scan);
      const nextClose = xml.indexOf(closeTag, scan);
      if (nextClose === -1) return null;

      if (nextOpen !== -1 && nextOpen < nextClose) {
        const chAfter = xml[nextOpen + openPrefix.length];
        if (chAfter === '>' || chAfter === '/' || chAfter === ' ' || chAfter === '\t' || chAfter === '\n' || chAfter === '\r') {
          // Verify whether nested open tag is self-closing
          let nc = nextOpen + openPrefix.length;
          let q: '"' | "'" | null = null;
          let nEnd = -1;
          while (nc < xml.length) {
            const c = xml[nc];
            if (q) {
              if (c === q) q = null;
            } else if (c === '"' || c === "'") {
              q = c;
            } else if (c === '>') {
              nEnd = nc;
              break;
            }
            nc++;
          }
          if (nEnd !== -1) {
            if (xml[nEnd - 1] !== '/') {
              depth++;
            }
            scan = nEnd + 1;
            continue;
          }
        }
        scan = nextOpen + openPrefix.length;
      } else {
        depth--;
        if (depth === 0) {
          return {
            start: pos,
            end: nextClose + closeTag.length,
            innerStart: tagEnd + 1,
            innerEnd: nextClose,
            openTag,
            isSelfClosing: false,
          };
        }
        scan = nextClose + closeTag.length;
      }
    }
    return null;
  }

  return null;
}

/**
 * Extracts direct top-level child spans matching `childTagName` inside `xml` (skips nested descendants).
 */
function findDirectChildSpans(
  xml: string,
  childTagName: string
): Array<{ start: number; end: number; content: string }> {
  const spans: Array<{ start: number; end: number; content: string }> = [];
  let cursor = 0;
  while (cursor < xml.length) {
    const span = findNextElementSpan(xml, childTagName, cursor);
    if (!span) break;
    spans.push({
      start: span.start,
      end: span.end,
      content: xml.slice(span.start, span.end),
    });
    cursor = span.end;
  }
  return spans;
}

/**
 * Normalizes OOXML <w:spacing w:line="..."/> elements that omit `w:lineRule`.
 * Per ECMA-376 §17.3.1.33, omitted w:lineRule defaults to "auto" (240ths of a line).
 * Without explicit w:lineRule="auto", docx-preview treats w:line as exact pt (line/20 pt),
 * which squashes headings or alters line spacing.
 */
export function normalizeSpacingLineRule(xml: string): string {
  if (!xml) return xml;
  return xml.replace(/<w:spacing\b([^>]*?)(\/?)>/g, (full, attrs: string, selfClose: string) => {
    if (/\bw:line\s*=/.test(attrs) && !/\bw:lineRule\s*=/.test(attrs)) {
      return `<w:spacing${attrs} w:lineRule="auto"${selfClose}>`;
    }
    return full;
  });
}

/**
 * Replaces Word PAGE and NUMPAGES field instructions in headers/footers with sentinel tokens
 * while preserving the run's formatting (<w:rPr>), so post-render DOM substitution sets accurate 1..N page numbers.
 */
export function replacePageFieldsInXml(xml: string): string {
  if (!xml) return xml;

  // 1. Handle <w:fldSimple w:instr="...PAGE..." ...>...</w:fldSimple>
  let result = xml.replace(/<w:fldSimple\b([^>]*?)(?:\/>|>([\s\S]*?)<\/w:fldSimple>)/g, (full, attrs: string, inner: string = '') => {
    const instrMatch = attrs.match(/w:instr=["']([^"']*)["']/i);
    const instr = instrMatch ? instrMatch[1].trim().toUpperCase() : '';
    let token = '';
    if (/\bNUMPAGES\b|\bSECTIONPAGES\b/.test(instr)) {
      token = DOCX_NUM_PAGES_TOKEN;
    } else if (/\bPAGE\b/.test(instr)) {
      token = DOCX_PAGE_NUM_TOKEN;
    } else {
      return full;
    }
    const rPrMatch = inner.match(/<w:rPr>[\s\S]*?<\/w:rPr>/);
    const rPr = rPrMatch ? rPrMatch[0] : '';
    return `<w:r>${rPr}<w:t>${token}</w:t></w:r>`;
  });

  // 2. Handle complex fields inside paragraphs (<w:fldChar w:fldCharType="begin"/> ... <w:fldChar w:fldCharType="end"/>)
  const complexFieldRegex =
    /<w:r\b[^>]*>(?:(?!<\/w:r>)[\s\S])*?<w:fldChar\b[^>]*w:fldCharType=["']begin["'](?:(?!<\/w:r>)[\s\S])*?<\/w:r>((?:(?!<w:fldChar\b[^>]*w:fldCharType=["']begin["'])[\s\S])*?)<w:r\b[^>]*>(?:(?!<\/w:r>)[\s\S])*?<w:fldChar\b[^>]*w:fldCharType=["']end["'](?:(?!<\/w:r>)[\s\S])*?<\/w:r>/g;

  result = result.replace(complexFieldRegex, (full, middle: string) => {
    const instrMatches = Array.from(middle.matchAll(/<w:instrText\b[^>]*>([\s\S]*?)<\/w:instrText>/g));
    const instrCombined = instrMatches.map((m) => m[1]).join(' ').trim().toUpperCase();
    let token = '';
    if (/\bNUMPAGES\b|\bSECTIONPAGES\b/.test(instrCombined)) {
      token = DOCX_NUM_PAGES_TOKEN;
    } else if (/\bPAGE\b/.test(instrCombined)) {
      token = DOCX_PAGE_NUM_TOKEN;
    } else {
      return full;
    }
    // Preserve formatting from the result run (after separate) or fallback to instruction run
    const sepMatch = middle.match(/w:fldCharType=["']separate["'](?:(?!<\/w:r>)[\s\S])*?<\/w:r>([\s\S]*)$/);
    const afterSeparate = sepMatch ? sepMatch[1] : middle;
    const rPrMatch = afterSeparate.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || middle.match(/<w:rPr>[\s\S]*?<\/w:rPr>/);
    const rPr = rPrMatch ? rPrMatch[0] : '';
    return `<w:r>${rPr}<w:t>${token}</w:t></w:r>`;
  });

  return result;
}

function rowContainsPageBreak(trXml: string): boolean {
  return (
    /<w:lastRenderedPageBreak\b/.test(trXml) ||
    /<w:br\b[^>]*w:type=["']page["']/.test(trXml) ||
    /<w:pageBreakBefore\b(?![^>]*w:val=["'](?:0|false|off)["'])/.test(trXml)
  );
}

function stripPageBreaksFromXml(fragment: string): string {
  return fragment
    .replace(/<w:lastRenderedPageBreak\b[^>]*\/>/g, '')
    .replace(/<w:lastRenderedPageBreak\b[^>]*><\/w:lastRenderedPageBreak>/g, '')
    .replace(/<w:br\b[^>]*w:type=["']page["'][^>]*\/>/g, '')
    .replace(/<w:br\b[^>]*w:type=["']page["'][^>]*><\/w:br>/g, '')
    .replace(/<w:pageBreakBefore\b[^>]*\/>/g, '')
    .replace(/<w:pageBreakBefore\b[^>]*><\/w:pageBreakBefore>/g, '');
}

function isHeaderRow(trXml: string): boolean {
  return /<w:tblHeader\b(?![^>]*w:val=["'](?:0|false|off)["'])/.test(trXml);
}

/**
 * When a table is split across a page boundary before row `k`, any cell in row `k` that had
 * `<w:vMerge/>` or `<w:vMerge w:val="continue"/>` must become `<w:vMerge w:val="restart"/>`
 * in the continuation table so docx-preview does not hide it with `display: none`.
 */
function fixContinuationRowVMerge(trXml: string): string {
  return trXml.replace(/<w:vMerge\b([^>]*?)(\/?)>/g, (full, attrs: string, selfClose: string) => {
    if (/w:val=["']restart["']/.test(attrs)) return full;
    if (/w:val=["'][^"']*["']/.test(attrs)) {
      return `<w:vMerge${attrs.replace(/w:val=["'][^"']*["']/, 'w:val="restart"')}${selfClose}>`;
    }
    return `<w:vMerge${attrs} w:val="restart"${selfClose}>`;
  });
}

const PAGE_BREAK_PARAGRAPH_XML =
  '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr><w:r><w:br w:type="page"/></w:r></w:p>';

/**
 * Splits top-level `<w:tbl>` elements that span multiple pages (indicated by `<w:lastRenderedPageBreak/>`,
 * `<w:br w:type="page"/>`, or `<w:pageBreakBefore/>` inside `<w:tr>`) into consecutive tables separated
 * by an explicit page break paragraph, while preserving `tblPr`, `tblGrid`, repeating `tblHeader` rows,
 * and vertical merge (`vMerge`) continuity.
 */
export function splitTablesAtPageBreaks(documentXml: string): string {
  if (!documentXml || !rowContainsPageBreak(documentXml)) {
    return documentXml;
  }

  const bodySpan = findNextElementSpan(documentXml, 'w:body', 0);
  if (!bodySpan || bodySpan.isSelfClosing) return documentXml;

  const bodyOpenTag = bodySpan.openTag;
  const bodyInner = documentXml.slice(bodySpan.innerStart, bodySpan.innerEnd);

  // Locate direct child <w:tbl> blocks inside <w:body> (skipping nested tables inside cells)
  const topTables: Array<{ start: number; end: number; content: string }> = [];
  let cursor = 0;
  while (cursor < bodyInner.length) {
    const tblSpan = findNextElementSpan(bodyInner, 'w:tbl', cursor);
    if (!tblSpan) break;
    topTables.push({
      start: tblSpan.start,
      end: tblSpan.end,
      content: bodyInner.slice(tblSpan.start, tblSpan.end),
    });
    cursor = tblSpan.end;
  }

  if (topTables.length === 0) return documentXml;

  let rebuiltBody = '';
  let lastIndex = 0;
  let changed = false;

  for (const tbl of topTables) {
    rebuiltBody += bodyInner.slice(lastIndex, tbl.start);
    lastIndex = tbl.end;

    if (!rowContainsPageBreak(tbl.content)) {
      rebuiltBody += tbl.content;
      continue;
    }

    const splitResult = splitSingleTableXml(tbl.content);
    if (splitResult !== tbl.content) {
      changed = true;
    }
    rebuiltBody += splitResult;
  }

  if (!changed) return documentXml;
  rebuiltBody += bodyInner.slice(lastIndex);

  return (
    documentXml.slice(0, bodySpan.start) +
    bodyOpenTag +
    rebuiltBody +
    '</w:body>' +
    documentXml.slice(bodySpan.end)
  );
}

function splitSingleTableXml(tblXml: string): string {
  const outerSpan = findNextElementSpan(tblXml, 'w:tbl', 0);
  if (!outerSpan || outerSpan.isSelfClosing) return tblXml;

  const innerXml = tblXml.slice(outerSpan.innerStart, outerSpan.innerEnd);
  const trSpans = findDirectChildSpans(innerXml, 'w:tr');
  if (trSpans.length === 0) return tblXml;

  // Prefix XML before the first <w:tr> contains <w:tblPr> and <w:tblGrid>
  const firstTrStart = trSpans[0].start;
  const lastTrEnd = trSpans[trSpans.length - 1].end;
  const prefixXml = innerXml.slice(0, firstTrStart);
  const suffixXml = innerXml.slice(lastTrEnd);

  const rows = trSpans.map((s) => s.content);

  // Collect consecutive <w:tblHeader/> rows at the top of the table
  const headerRows: string[] = [];
  for (const r of rows) {
    if (isHeaderRow(r)) {
      headerRows.push(stripPageBreaksFromXml(r));
    } else {
      break;
    }
  }

  const outputParts: string[] = [];
  let currentChunkRows: string[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!rowContainsPageBreak(row)) {
      currentChunkRows.push(row);
      continue;
    }

    const cleanRow = stripPageBreaksFromXml(row);
    if (i === 0) {
      // Break right before the first row means the whole table starts on the next page
      outputParts.push(PAGE_BREAK_PARAGRAPH_XML);
      currentChunkRows.push(cleanRow);
      continue;
    }

    // Flush preceding rows as a standalone table
    if (currentChunkRows.length > 0) {
      outputParts.push(`${outerSpan.openTag}${prefixXml}${currentChunkRows.join('')}</w:tbl>`);
      outputParts.push(PAGE_BREAK_PARAGRAPH_XML);
    }

    currentChunkRows = [];
    if (headerRows.length > 0 && i >= headerRows.length) {
      currentChunkRows.push(...headerRows);
    }
    currentChunkRows.push(fixContinuationRowVMerge(cleanRow));
  }

  if (currentChunkRows.length > 0) {
    outputParts.push(`${outerSpan.openTag}${prefixXml}${currentChunkRows.join('')}${suffixXml}</w:tbl>`);
  }

  return outputParts.join('');
}

/**
 * Clones and pre-processes a `.docx` ArrayBuffer in memory for 1:1 `docx-preview` rendering:
 * 1. Normalizes omitted `w:lineRule` on `<w:spacing w:line="...">` per OOXML spec ("auto").
 * 2. Replaces Word `PAGE` / `NUMPAGES` field codes in headers & footers with dynamic page tokens.
 * 3. Splits multi-page `<w:tbl>` elements at `<w:lastRenderedPageBreak/>` / `<w:br w:type="page"/>`
 *    boundaries so cross-page tables paginate cleanly across `section.docx` pages.
 * Never mutates the caller's original binary buffer.
 */
export async function preprocessDocxBufferForRender(buffer: ArrayBuffer): Promise<ArrayBuffer> {
  try {
    const zip = await JSZip.loadAsync(buffer);
    let modified = false;

    const documentEntry = zip.file('word/document.xml');
    if (documentEntry) {
      let docXml = await documentEntry.async('string');
      const updatedDocXml = splitTablesAtPageBreaks(normalizeSpacingLineRule(docXml));
      if (updatedDocXml !== docXml) {
        zip.file('word/document.xml', updatedDocXml);
        modified = true;
      }
    }

    const stylesEntry = zip.file('word/styles.xml');
    if (stylesEntry) {
      const stylesXml = await stylesEntry.async('string');
      const updatedStylesXml = normalizeSpacingLineRule(stylesXml);
      if (updatedStylesXml !== stylesXml) {
        zip.file('word/styles.xml', updatedStylesXml);
        modified = true;
      }
    }

    const headerFooterPaths = Object.keys(zip.files).filter((path) =>
      /^word\/(?:header|footer)\d*\.xml$/i.test(path)
    );
    for (const path of headerFooterPaths) {
      const entry = zip.file(path);
      if (!entry) continue;
      const xml = await entry.async('string');
      const updatedXml = replacePageFieldsInXml(normalizeSpacingLineRule(xml));
      if (updatedXml !== xml) {
        zip.file(path, updatedXml);
        modified = true;
      }
    }

    if (!modified) return buffer;
    return await zip.generateAsync({ type: 'arraybuffer', compression: 'STORE' });
  } catch (err) {
    console.warn('preprocessDocxBufferForRender fallback to original buffer:', err);
    return buffer;
  }
}

/**
 * Synchronously substitutes page-number tokens per rendered `section.docx` so Page 1 can become visible immediately.
 */
export function applyRenderedDocxPageNumbersSync(container: HTMLElement): void {
  const sections = Array.from(container.querySelectorAll('section.docx'));
  const totalPages = sections.length;

  sections.forEach((section, index) => {
    const pageNum = String(index + 1);
    const totalStr = String(totalPages);

    const walker = document.createTreeWalker(section, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const text = node.nodeValue;
      if (!text) continue;
      if (text.includes(DOCX_PAGE_NUM_TOKEN) || text.includes(DOCX_NUM_PAGES_TOKEN)) {
        node.nodeValue = text
          .replaceAll(DOCX_PAGE_NUM_TOKEN, pageNum)
          .replaceAll(DOCX_NUM_PAGES_TOKEN, totalStr);
      }
    }
  });
}

/**
 * Waits for embedded images in rendered sections to decode (non-blocking for initial first-page paint).
 */
export async function waitForDocxImages(container: HTMLElement): Promise<void> {
  const images = Array.from(container.querySelectorAll('img'));
  await Promise.all(
    images.map((img) => {
      if (img.complete && img.naturalWidth > 0) return Promise.resolve();
      return new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 2500);
        const done = () => {
          clearTimeout(timer);
          resolve();
        };
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
      });
    })
  );
}

/**
 * Substitutes page-number tokens per rendered `section.docx` and waits for embedded images to decode.
 */
export async function applyRenderedDocxPostFixes(container: HTMLElement): Promise<void> {
  applyRenderedDocxPageNumbersSync(container);
  await waitForDocxImages(container);
}
