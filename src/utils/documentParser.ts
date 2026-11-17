import * as docxPreview from 'docx-preview';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { PDFDocument, rgb } from 'pdf-lib';
import { compactFallbackHtml } from './documentStorageCore.ts';
import {
  arrayBufferToBase64,
  base64ToUint8Array,
  cleanDocumentContent,
  fileToArrayBuffer,
  formatWordDocumentHtml,
} from './binaryUtils.ts';

export {
  arrayBufferToBase64,
  base64ToUint8Array,
  cleanDocumentContent,
  fileToArrayBuffer,
  formatWordDocumentHtml,
};

/**
 * Parses Word (.docx) documents, preserving the exact binary OpenXML in rawBase64
 * and generating compact fallback HTML (never duplicating large embedded base64 images).
 */
export async function parseDocxFile(file: File): Promise<{
  html: string;
  title: string;
  rawBase64: string;
  pageCount: number;
}> {
  const buffer = await fileToArrayBuffer(file);
  const rawBase64 = arrayBufferToBase64(buffer);
  const fileName = file.name.replace(/\.[^/.]+$/, '');

  let pageCount = 1;
  try {
    const zip = await JSZip.loadAsync(buffer);
    const appXml = await zip.file('docProps/app.xml')?.async('string');
    const pagesMatch = appXml?.match(/<Pages>(\d+)<\/Pages>/i);
    if (pagesMatch) {
      pageCount = Math.max(1, parseInt(pagesMatch[1], 10) || 1);
    }
  } catch {
    // Non-fatal if docProps/app.xml is absent
  }

  // Extract lightweight fallback HTML via Mammoth (only used while binary hydrates; StampingWorkspace
  // always renders 1:1 from rawBase64 via docx-preview + docxPaginator).
  let fallbackBodyHtml = '';
  try {
    const mammothOptions = {
      styleMap: ['table => table.word-table:fresh'],
    };
    const result = await mammoth.convertToHtml({ arrayBuffer: buffer }, mammothOptions);
    fallbackBodyHtml = compactFallbackHtml(result.value || '');
  } catch (e) {
    console.warn('Mammoth fallback extraction failed:', e);
    fallbackBodyHtml = `<p>${fileName}</p>`;
  }

  // Ensure void import reference stays valid for tree-shaking / compatibility if callers inspect docxPreview
  void docxPreview;

  // Preserve the exact document content directly from Word.
  // DO NOT add artificial titles, banners, or dummy signature blocks.
  const wrappedHtml = `
    <div class="word-docx-document-container docx-document-content">
      <div class="word-docx-rendered-body docx-body">
        ${fallbackBodyHtml}
      </div>
    </div>
  `;

  return {
    html: wrappedHtml,
    title: fileName,
    rawBase64,
    pageCount,
  };
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Za-z]/g, '').toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i++) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

function parseCellCoord(ref: string): { row: number; col: number } {
  const m = /^([A-Za-z]+)(\d+)$/.exec(ref.trim());
  if (!m) return { row: 0, col: 0 };
  return {
    col: colRefToIndex(m[1]),
    row: Math.max(0, parseInt(m[2], 10) - 1),
  };
}

function normalizeArgbToCss(rgb?: string | null): string | null {
  if (!rgb) return null;
  const hex = rgb.trim().replace(/^#/, '');
  if (/^[0-9a-f]{8}$/i.test(hex)) {
    const a = parseInt(hex.slice(0, 2), 16);
    if (a === 0) return null;
    return `#${hex.slice(2)}`;
  }
  if (/^[0-9a-f]{6}$/i.test(hex)) {
    return `#${hex}`;
  }
  return null;
}

interface ParsedCellStyle {
  bold?: boolean;
  fontSizePt?: number;
  color?: string;
  bgColor?: string;
  hasBorder?: boolean;
  align?: string;
  vAlign?: string;
  wrapText?: boolean;
}

function parseExcelStyles(stylesXml: string | undefined): ParsedCellStyle[] {
  if (!stylesXml) return [];
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(stylesXml, 'application/xml');

    const fonts = Array.from(doc.querySelectorAll('fonts > font')).map((f) => ({
      bold: Boolean(f.querySelector('b')),
      fontSizePt: parseFloat(f.querySelector('sz')?.getAttribute('val') || '0') || undefined,
      color: normalizeArgbToCss(f.querySelector('color')?.getAttribute('rgb')) || undefined,
    }));

    const fills = Array.from(doc.querySelectorAll('fills > fill')).map((fill) => {
      const pattern = fill.querySelector('patternFill');
      const patternType = pattern?.getAttribute('patternType') || '';
      if (patternType === 'solid') {
        return normalizeArgbToCss(pattern?.querySelector('fgColor')?.getAttribute('rgb')) || undefined;
      }
      return undefined;
    });

    const borders = Array.from(doc.querySelectorAll('borders > border')).map((b) =>
      ['left', 'right', 'top', 'bottom'].some((side) => {
        const s = b.querySelector(side)?.getAttribute('style');
        return Boolean(s && s !== 'none');
      })
    );

    const xfs = Array.from(doc.querySelectorAll('cellXfs > xf'));
    return xfs.map((xf) => {
      const fontIdx = parseInt(xf.getAttribute('fontId') || '-1', 10);
      const fillIdx = parseInt(xf.getAttribute('fillId') || '-1', 10);
      const borderIdx = parseInt(xf.getAttribute('borderId') || '-1', 10);
      const alignEl = xf.querySelector('alignment');
      const font = fonts[fontIdx] || {};
      return {
        bold: font.bold,
        fontSizePt: font.fontSizePt,
        color: font.color,
        bgColor: fills[fillIdx],
        hasBorder: borders[borderIdx] || false,
        align: alignEl?.getAttribute('horizontal') || undefined,
        vAlign: alignEl?.getAttribute('vertical') || undefined,
        wrapText: alignEl?.getAttribute('wrapText') === '1' || alignEl?.getAttribute('wrapText') === 'true',
      };
    });
  } catch {
    return [];
  }
}

/**
 * Parses Excel (.xlsx / .xls) spreadsheets, preserving exact binary in rawBase64
 * and generating a structured HTML table preview fallback (including merges, widths, and cell styles)
 * when server PDF conversion is unavailable.
 */
export async function parseExcelFile(file: File): Promise<{
  html: string;
  title: string;
  rawBase64: string;
  pageCount: number;
}> {
  const buffer = await fileToArrayBuffer(file);
  const rawBase64 = arrayBufferToBase64(buffer);
  const fileName = file.name.replace(/\.[^/.]+$/, '');
  const isLegacyXls = file.name.toLowerCase().endsWith('.xls');

  let sheetHtmlSections: string[] = [];

  if (!isLegacyXls) {
    try {
      const zip = await JSZip.loadAsync(buffer);
      const parser = new DOMParser();

      const stylesList = parseExcelStyles(await zip.file('xl/styles.xml')?.async('string'));

      // Shared strings table
      const sharedStrings: string[] = [];
      const sstXml = await zip.file('xl/sharedStrings.xml')?.async('string');
      if (sstXml) {
        const sstDoc = parser.parseFromString(sstXml, 'application/xml');
        const siNodes = Array.from(sstDoc.getElementsByTagName('si'));
        for (const si of siNodes) {
          const tNodes = Array.from(si.getElementsByTagName('t'));
          sharedStrings.push(tNodes.map((n) => n.textContent || '').join(''));
        }
      }

      // Sheet names from xl/workbook.xml
      const sheetNames: string[] = [];
      const wbXml = await zip.file('xl/workbook.xml')?.async('string');
      if (wbXml) {
        const wbDoc = parser.parseFromString(wbXml, 'application/xml');
        const sheetEls = Array.from(wbDoc.getElementsByTagName('sheet'));
        for (const el of sheetEls) {
          const name = el.getAttribute('name');
          if (name) sheetNames.push(name);
        }
      }

      // Sheet XML files sorted numerically (sheet1.xml, sheet2.xml, ...)
      const sheetPaths = Object.keys(zip.files)
        .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
        .sort((a, b) => {
          const na = parseInt(a.match(/sheet(\d+)/i)?.[1] || '0', 10);
          const nb = parseInt(b.match(/sheet(\d+)/i)?.[1] || '0', 10);
          return na - nb;
        })
        .slice(0, 8);

      for (let idx = 0; idx < sheetPaths.length; idx++) {
        const xmlStr = await zip.file(sheetPaths[idx])?.async('string');
        if (!xmlStr) continue;
        const sheetDoc = parser.parseFromString(xmlStr, 'application/xml');

        // Parse merged cell ranges
        const mergeMaster = new Map<string, { colspan: number; rowspan: number }>();
        const mergeCovered = new Set<string>();
        const mergeEls = Array.from(sheetDoc.getElementsByTagName('mergeCell'));
        for (const mEl of mergeEls) {
          const ref = mEl.getAttribute('ref') || '';
          const parts = ref.split(':');
          if (parts.length !== 2) continue;
          const start = parseCellCoord(parts[0]);
          const end = parseCellCoord(parts[1]);
          if (end.row >= start.row && end.col >= start.col) {
            mergeMaster.set(`${start.row}:${start.col}`, {
              colspan: end.col - start.col + 1,
              rowspan: end.row - start.row + 1,
            });
            for (let r = start.row; r <= end.row; r++) {
              for (let c = start.col; c <= end.col; c++) {
                if (r !== start.row || c !== start.col) {
                  mergeCovered.add(`${r}:${c}`);
                }
              }
            }
          }
        }

        // Parse column widths
        const colWidths = new Map<number, number>();
        for (const colEl of Array.from(sheetDoc.getElementsByTagName('col'))) {
          const minC = Math.max(1, parseInt(colEl.getAttribute('min') || '1', 10)) - 1;
          const maxC = Math.min(40, parseInt(colEl.getAttribute('max') || '1', 10)) - 1;
          const w = parseFloat(colEl.getAttribute('width') || '10');
          if (Number.isFinite(w)) {
            for (let c = minC; c <= maxC; c++) {
              colWidths.set(c, Math.max(4, w));
            }
          }
        }

        const rowEls = Array.from(sheetDoc.getElementsByTagName('row')).slice(0, 400);
        const gridRows = new Map<number, Map<number, { value: string; styleIdx: number }>>();
        let maxRow = 0;
        let maxCol = 1;

        for (const rowEl of rowEls) {
          const rNum = Math.max(0, (parseInt(rowEl.getAttribute('r') || '1', 10) || 1) - 1);
          const rowMap = gridRows.get(rNum) || new Map<number, { value: string; styleIdx: number }>();
          let fallbackCol = 0;

          for (const cellEl of Array.from(rowEl.getElementsByTagName('c'))) {
            const ref = cellEl.getAttribute('r') || '';
            const coord = ref ? parseCellCoord(ref) : { row: rNum, col: fallbackCol };
            fallbackCol = coord.col + 1;
            if (coord.col >= 40) continue;

            const typeAttr = cellEl.getAttribute('t') || '';
            const styleIdx = parseInt(cellEl.getAttribute('s') || '0', 10) || 0;
            let val = '';
            if (typeAttr === 'inlineStr') {
              val = Array.from(cellEl.getElementsByTagName('t'))
                .map((n) => n.textContent || '')
                .join('');
            } else {
              const vNode = cellEl.getElementsByTagName('v')[0];
              const rawVal = vNode?.textContent || '';
              if (typeAttr === 's') {
                const sIdx = parseInt(rawVal, 10);
                val = Number.isFinite(sIdx) ? sharedStrings[sIdx] ?? '' : '';
              } else {
                val = rawVal;
              }
            }
            rowMap.set(coord.col, { value: val, styleIdx });
            if (coord.col + 1 > maxCol) maxCol = coord.col + 1;
            if (coord.row > maxRow) maxRow = coord.row;
          }

          if (rowMap.size > 0) {
            gridRows.set(rNum, rowMap);
          }
        }

        const totalCharW = Array.from({ length: maxCol }, (_, c) => colWidths.get(c) ?? 10).reduce(
          (a, b) => a + b,
          0
        );
        const colGroupHtml = `<colgroup>${Array.from({ length: maxCol }, (_, c) => {
          const pct = (((colWidths.get(c) ?? 10) / Math.max(1, totalCharW)) * 100).toFixed(2);
          return `<col style="width:${pct}%"/>`;
        }).join('')}</colgroup>`;

        const rowHtmlList: string[] = [];
        const activeRowIndices = Array.from(gridRows.keys()).sort((a, b) => a - b);
        const endRow = Math.min(399, Math.max(maxRow, activeRowIndices[activeRowIndices.length - 1] || 0));

        for (let r = 0; r <= endRow; r++) {
          const rowMap = gridRows.get(r);
          // Skip completely empty rows unless spanned
          const hasRowContent = rowMap && Array.from(rowMap.values()).some((c) => c.value.trim() !== '');
          if (!hasRowContent && r > 0) continue;

          const tds: string[] = [];
          for (let c = 0; c < maxCol; c++) {
            const key = `${r}:${c}`;
            if (mergeCovered.has(key)) continue;

            const span = mergeMaster.get(key);
            const cell = rowMap?.get(c);
            const st = cell ? stylesList[cell.styleIdx] : undefined;
            const cssParts: string[] = [];
            if (st?.bold) cssParts.push('font-weight:700');
            if (st?.fontSizePt) cssParts.push(`font-size:${Math.max(10, Math.round(st.fontSizePt * 1.25))}px`);
            if (st?.color) cssParts.push(`color:${st.color}`);
            if (st?.bgColor) cssParts.push(`background-color:${st.bgColor}`);
            if (st?.align) cssParts.push(`text-align:${st.align}`);
            if (st?.vAlign) cssParts.push(`vertical-align:${st.vAlign === 'center' ? 'middle' : st.vAlign}`);
            if (st?.wrapText) cssParts.push('white-space:normal;word-break:break-word');

            const borderClass = st?.hasBorder ? 'border border-gray-500' : 'border border-gray-200';
            const spanAttrs = [
              span && span.colspan > 1 ? ` colspan="${span.colspan}"` : '',
              span && span.rowspan > 1 ? ` rowspan="${span.rowspan}"` : '',
            ].join('');
            const styleAttr = cssParts.length > 0 ? ` style="${cssParts.join(';')}"` : '';
            const text = escapeHtmlText(cell?.value || '');
            tds.push(`<td class="${borderClass} px-2 py-1 text-xs"${spanAttrs}${styleAttr}>${text || '&nbsp;'}</td>`);
          }
          if (tds.length > 0) {
            rowHtmlList.push(`<tr>${tds.join('')}</tr>`);
          }
        }

        const sheetLabel = sheetNames[idx] || `工作表 ${idx + 1}`;
        sheetHtmlSections.push(`
          <div class="mb-6">
            <p class="word-heading"><strong>${escapeHtmlText(sheetLabel)}</strong></p>
            <table class="word-table w-full border-collapse text-xs" style="table-layout:fixed;">
              ${colGroupHtml}
              <tbody>${rowHtmlList.join('') || '<tr><td class="p-2 text-gray-400">（空白工作表）</td></tr>'}</tbody>
            </table>
          </div>
        `);
      }
    } catch (err) {
      console.warn('Excel fallback XML extraction failed:', err);
    }
  }

  const fallbackBody =
    sheetHtmlSections.length > 0
      ? compactFallbackHtml(sheetHtmlSections.join('\n'))
      : `<div class="p-4 border border-emerald-200 bg-emerald-50/40 rounded-lg text-xs text-gray-700 space-y-1">
           <p><strong>Excel 工作簿：${escapeHtmlText(file.name)}</strong></p>
           <p>原始 Excel 文件二进制流已保存，可直接通过高精度排版引擎转换为 1:1 PDF 盖章与下载。</p>
         </div>`;

  const wrappedHtml = `
    <div class="word-docx-document-container docx-document-content">
      <div class="word-docx-rendered-body docx-body">
        ${fallbackBody}
      </div>
    </div>
  `;

  return {
    html: wrappedHtml,
    title: fileName,
    rawBase64,
    pageCount: Math.max(1, sheetHtmlSections.length),
  };
}

/**
 * Parses PDF (.pdf) documents and returns metadata and page structure
 */
export async function parsePdfFile(
  file: File
): Promise<{ pageCount: number; title: string; rawBase64: string; previewHtml: string }> {
  const buffer = await fileToArrayBuffer(file);
  const base64 = arrayBufferToBase64(buffer);
  const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const pageCount = pdfDoc.getPageCount();
  const fileName = file.name.replace(/\.[^/.]+$/, '');

  const firstPage = pdfDoc.getPage(0);
  const { width, height } = firstPage.getSize();

  // Generate stylized representation of the PDF document
  const previewHtml = `
    <div class="pdf-document-content space-y-5 text-gray-800 leading-relaxed font-sans text-sm">
      <div class="border-b pb-3 mb-4 flex items-center justify-between">
        <div>
          <h1 class="text-xl font-bold text-gray-900">${fileName}</h1>
          <p class="text-xs text-gray-400 font-mono mt-0.5">PDF 标准文档 (尺寸: ${Math.round(width)}×${Math.round(height)} pt · 共 ${pageCount} 页)</p>
        </div>
        <span class="px-2.5 py-1 rounded bg-red-100 text-red-700 text-xs font-bold">PDF 文件导入</span>
      </div>

      <div class="p-4 bg-gray-50 rounded-xl border border-gray-200 text-xs space-y-2">
        <p class="font-semibold text-gray-700">📄 PDF 电子印章签署模式说明：</p>
        <p class="text-gray-600">系统支持直接在 PDF 页面任意坐标拖拽移动公章、合同章与手写签名。导出时，印章将以矢量高保真方式压印烧录回原始 PDF 文件中。</p>
      </div>

      <div class="py-6 px-4 bg-white rounded-lg border border-gray-100 shadow-inner min-h-[360px] flex flex-col justify-between">
        <div class="space-y-4">
          <div class="h-4 bg-gray-200/70 rounded w-3/4 animate-pulse"></div>
          <div class="h-3 bg-gray-100 rounded w-full"></div>
          <div class="h-3 bg-gray-100 rounded w-5/6"></div>
          <div class="h-3 bg-gray-100 rounded w-4/5"></div>
          <div class="h-3 bg-gray-100 rounded w-full"></div>
        </div>

        <div class="pt-8 mt-8 border-t-2 border-dashed border-gray-300 grid grid-cols-2 gap-8">
          <div class="p-4 rounded-lg bg-gray-50 min-h-[140px] border border-gray-200">
            <p class="font-bold text-gray-900 mb-1">甲方印章：</p>
            <p class="text-xs text-gray-400 mt-6">盖章生效确认</p>
          </div>
          <div class="p-4 rounded-lg bg-red-50/20 min-h-[140px] border border-red-200">
            <p class="font-bold text-red-950 mb-1">乙方盖章区（待落印）：</p>
            <span class="text-xs text-red-600 block mt-1">可拖拽印章至此区域移动定位</span>
            <p class="text-xs text-gray-400 mt-6">授权签约人盖印</p>
          </div>
        </div>
      </div>
    </div>
  `;

  return {
    pageCount,
    title: fileName,
    rawBase64: base64,
    previewHtml,
  };
}

/**
 * Creates a standard sample PDF document for testing
 */
export async function createSamplePdf(): Promise<string> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595, 842]); // A4 in points
  const { height } = page.getSize();

  page.drawText('SAMPLE CONTRACT AGREEMENT', {
    x: 50,
    y: height - 80,
    size: 20,
    color: rgb(0.1, 0.1, 0.1),
  });

  page.drawText('This is a native PDF document generated for electronic sealing.', {
    x: 50,
    y: height - 120,
    size: 12,
    color: rgb(0.3, 0.3, 0.3),
  });

  const pdfBytes = await pdfDoc.save();
  return arrayBufferToBase64(pdfBytes.buffer as ArrayBuffer);
}
