import JSZip from 'jszip';

export interface WorksheetMetrics {
  maxUsedCol: number;
  maxUsedRow: number;
  totalCharWidth: number;
}

function colLettersToNumber(letters: string): number {
  const clean = letters.replace(/[^A-Za-z]/g, '').toUpperCase();
  let col = 0;
  for (let i = 0; i < clean.length; i++) {
    col = col * 26 + (clean.charCodeAt(i) - 64);
  }
  return col;
}

function parseCellRef(ref: string): { col: number; row: number } {
  const m = /^([A-Za-z]+)(\d+)$/.exec(ref.trim());
  if (!m) return { col: 0, row: 0 };
  return {
    col: colLettersToNumber(m[1]),
    row: parseInt(m[2], 10) || 0,
  };
}

/**
 * Inspects an OOXML worksheet XML to determine active column/row span and total Excel character width.
 * Ignores infinite/blank trailing column definitions (e.g. max="16384") and empty unmerged cells.
 */
export function inspectWorksheetDimensions(sheetXml: string): WorksheetMetrics {
  let maxUsedCol = 0;
  let maxUsedRow = 0;
  let anyCellCol = 0;
  let anyCellRow = 0;

  // Scan <c r="A1" ...>...</c> or self-closing <c r="A1" .../>
  const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let cellMatch: RegExpExecArray | null;
  while ((cellMatch = cellRegex.exec(sheetXml)) !== null) {
    const attrs = cellMatch[1] || '';
    const inner = cellMatch[2] || '';
    const refMatch = /\br=["']([A-Za-z]+\d+)["']/.exec(attrs);
    if (!refMatch) continue;
    const { col, row } = parseCellRef(refMatch[1]);
    if (col > anyCellCol) anyCellCol = col;
    if (row > anyCellRow) anyCellRow = row;

    const hasContent =
      /<v\b[^>]*>[\s\S]*?<\/v>/.test(inner) ||
      /<t\b[^>]*>[\s\S]*?<\/t>/.test(inner) ||
      /<f\b[^>]*>[\s\S]*?<\/f>/.test(inner);
    if (hasContent) {
      if (col > maxUsedCol) maxUsedCol = col;
      if (row > maxUsedRow) maxUsedRow = row;
    }
  }

  // Scan merge cells e.g. <mergeCell ref="A1:H1"/>
  const mergeRegex = /<mergeCell\b[^>]*\bref=["']([A-Za-z]+\d+):([A-Za-z]+\d+)["']/g;
  let mergeMatch: RegExpExecArray | null;
  while ((mergeMatch = mergeRegex.exec(sheetXml)) !== null) {
    const start = parseCellRef(mergeMatch[1]);
    const end = parseCellRef(mergeMatch[2]);
    // Count merge range if it's within realistic table rows or when cells exist
    if (end.col > maxUsedCol && (start.row <= Math.max(maxUsedRow, anyCellRow) || maxUsedCol === 0)) {
      maxUsedCol = end.col;
    }
    if (end.row > maxUsedRow) {
      maxUsedRow = end.row;
    }
  }

  if (maxUsedCol === 0) maxUsedCol = Math.max(1, anyCellCol);
  if (maxUsedRow === 0) maxUsedRow = Math.max(1, anyCellRow);

  // Default column width from sheetFormatPr
  let defaultColWidth = 8.43;
  const formatPrMatch = /<sheetFormatPr\b[^>]*\bdefaultColWidth=["']([\d.]+)["']/.exec(sheetXml);
  if (formatPrMatch) {
    const parsed = parseFloat(formatPrMatch[1]);
    if (Number.isFinite(parsed) && parsed > 0) {
      defaultColWidth = parsed;
    }
  }

  // Build map of explicit column widths for 1..maxUsedCol
  const colWidths = new Map<number, number>();
  const colRegex = /<col\b([^>]*)\/>/g;
  let colMatch: RegExpExecArray | null;
  while ((colMatch = colRegex.exec(sheetXml)) !== null) {
    const attrs = colMatch[1] || '';
    const minM = /\bmin=["'](\d+)["']/.exec(attrs);
    const maxM = /\bmax=["'](\d+)["']/.exec(attrs);
    const widthM = /\bwidth=["']([\d.]+)["']/.exec(attrs);
    const hiddenM = /\bhidden=["'](1|true)["']/.exec(attrs);
    if (!minM || !maxM) continue;
    const minCol = parseInt(minM[1], 10);
    const maxCol = Math.min(maxUsedCol, parseInt(maxM[1], 10));
    const width = hiddenM ? 0 : widthM ? parseFloat(widthM[1]) : defaultColWidth;
    if (!Number.isFinite(width) || minCol > maxUsedCol) continue;
    for (let c = Math.max(1, minCol); c <= maxCol; c++) {
      colWidths.set(c, Math.max(0, width));
    }
  }

  let totalCharWidth = 0;
  for (let c = 1; c <= maxUsedCol; c++) {
    totalCharWidth += colWidths.has(c) ? colWidths.get(c)! : defaultColWidth;
  }

  return {
    maxUsedCol,
    maxUsedRow,
    totalCharWidth: Number(totalCharWidth.toFixed(2)),
  };
}

/**
 * Checks whether xl/styles.xml defines any non-empty cell borders.
 */
export function hasVisibleBordersInStylesXml(stylesXml: string): boolean {
  if (!stylesXml) return false;
  return /<(?:left|right|top|bottom)\b[^>]*\bstyle=["'](?!none)[^"']+["']/i.test(stylesXml);
}

function insertBeforeWorksheetTags(
  sheetXml: string,
  tagToInsert: string,
  anchorTagsInOrder: string[]
): string {
  for (const anchor of anchorTagsInOrder) {
    const idx = sheetXml.search(new RegExp(`<${anchor}(?:\\s|\\/?>)`));
    if (idx !== -1) {
      return `${sheetXml.slice(0, idx)}${tagToInsert}${sheetXml.slice(idx)}`;
    }
  }
  return sheetXml.replace(/<\/worksheet>/, `${tagToInsert}</worksheet>`);
}

function getAttr(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}=["']([^"']*)["']`).exec(tag);
  return m ? m[1] : null;
}

function upsertAttr(tag: string, name: string, value: string): string {
  const re = new RegExp(`(\\b${name}=["'])[^"']*(["'])`);
  if (re.test(tag)) {
    return tag.replace(re, `$1${value}$2`);
  }
  if (tag.endsWith('/>')) {
    return `${tag.slice(0, -2)} ${name}="${value}"/>`;
  }
  return `${tag.slice(0, -1)} ${name}="${value}">`;
}

/**
 * Normalizes a worksheet's OOXML print/page setup for 1:1 PDF fidelity in LibreOffice Calc:
 * - Prevents horizontal column splitting across multiple pages (`fitToPage="1"`, `fitToWidth="1"`, `fitToHeight="0"`)
 *   unless the author already explicitly configured `fitToPage` or a custom zoom `scale`.
 * - Defaults US Letter to ISO A4 (`paperSize="9"`).
 * - Automatically picks A4 Landscape for wide spreadsheets when orientation wasn't explicitly set to landscape.
 * - Enables gridlines for unstyled sheets that have no explicit cell borders in styles.xml.
 */
export function normalizeWorksheetXmlForPdf(
  sheetXml: string,
  stylesHasVisibleBorders: boolean = true
): string {
  if (!sheetXml || !sheetXml.includes('<worksheet')) {
    return sheetXml;
  }

  let updated = sheetXml;
  const metrics = inspectWorksheetDimensions(updated);

  const pageSetupMatch = /<pageSetup\b[^>]*?(?:\/>|>[\s\S]*?<\/pageSetup>)/.exec(updated);
  const pageSetupTag = pageSetupMatch?.[0] || '';
  const hasExplicitFitToPage = /<pageSetUpPr\b[^>]*\bfitToPage=["'](?:1|true)["']/.test(updated);
  const existingScale = getAttr(pageSetupTag, 'scale');
  const existingFitToWidth = getAttr(pageSetupTag, 'fitToWidth');
  const existingPaperSize = getAttr(pageSetupTag, 'paperSize');
  const existingOrientation = getAttr(pageSetupTag, 'orientation');

  const hasCustomScale = Boolean(existingScale && existingScale !== '100');
  const shouldKeepAuthorScaling = hasExplicitFitToPage || hasCustomScale || Boolean(existingFitToWidth && Number(existingFitToWidth) > 1);

  if (!shouldKeepAuthorScaling) {
    // 1. Ensure <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
    if (/<sheetPr\b[^>]*\/>/.test(updated)) {
      updated = updated.replace(/<sheetPr\b([^>]*)\/>/, '<sheetPr$1><pageSetUpPr fitToPage="1"/></sheetPr>');
    } else if (/<sheetPr\b[^>]*>/.test(updated)) {
      if (/<pageSetUpPr\b[^>]*\/>/.test(updated)) {
        updated = updated.replace(/<pageSetUpPr\b[^>]*\/>/, (tag) => upsertAttr(tag, 'fitToPage', '1'));
      } else {
        updated = updated.replace(/<\/sheetPr>/, '<pageSetUpPr fitToPage="1"/></sheetPr>');
      }
    } else {
      updated = updated.replace(
        /(<worksheet\b[^>]*>)/,
        '$1<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'
      );
    }

    // 2. Optimize default factory pageMargins (0.7 / 0.75) or missing margins so tables aren't needlessly squeezed
    const marginsMatch = /<pageMargins\b[^>]*\/>/.exec(updated);
    const compactMargins = '<pageMargins left="0.35" right="0.35" top="0.45" bottom="0.45" header="0.2" footer="0.2"/>';
    if (!marginsMatch) {
      updated = insertBeforeWorksheetTags(updated, compactMargins, [
        'pageSetup',
        'headerFooter',
        'rowBreaks',
        'colBreaks',
        'drawing',
        'legacyDrawing',
        'tableParts',
        'extLst',
      ]);
    } else {
      const mTag = marginsMatch[0];
      const l = parseFloat(getAttr(mTag, 'left') || '0.7');
      const r = parseFloat(getAttr(mTag, 'right') || '0.7');
      const t = parseFloat(getAttr(mTag, 'top') || '0.75');
      const b = parseFloat(getAttr(mTag, 'bottom') || '0.75');
      // Only tighten untouched Excel factory defaults (0.7 / 0.75)
      if (Math.abs(l - 0.7) < 0.02 && Math.abs(r - 0.7) < 0.02 && Math.abs(t - 0.75) < 0.02 && Math.abs(b - 0.75) < 0.02) {
        updated = updated.replace(mTag, compactMargins);
      }
    }

    // 3. Determine optimal orientation (keep explicit landscape; switch wide tables to landscape A4)
    const isWideSheet =
      metrics.totalCharWidth > 88 || (metrics.maxUsedCol >= 7 && metrics.totalCharWidth > 76);
    const targetOrientation =
      existingOrientation === 'landscape'
        ? 'landscape'
        : isWideSheet
          ? 'landscape'
          : existingOrientation || 'portrait';
    const targetPaperSize =
      existingPaperSize && existingPaperSize !== '1' ? existingPaperSize : '9'; // ISO A4

    if (pageSetupMatch) {
      let nextSetup = pageSetupTag;
      nextSetup = upsertAttr(nextSetup, 'paperSize', targetPaperSize);
      nextSetup = upsertAttr(nextSetup, 'orientation', targetOrientation);
      nextSetup = upsertAttr(nextSetup, 'fitToWidth', '1');
      nextSetup = upsertAttr(nextSetup, 'fitToHeight', '0');
      // Remove scale="100" when fitToWidth is active so LibreOffice uses fitToWidth cleanly
      nextSetup = nextSetup.replace(/\s+scale=["']100["']/g, '');
      updated = updated.replace(pageSetupTag, nextSetup);
    } else {
      const newPageSetup = `<pageSetup paperSize="${targetPaperSize}" orientation="${targetOrientation}" fitToWidth="1" fitToHeight="0"/>`;
      updated = insertBeforeWorksheetTags(updated, newPageSetup, [
        'headerFooter',
        'rowBreaks',
        'colBreaks',
        'drawing',
        'legacyDrawing',
        'tableParts',
        'extLst',
      ]);
    }
  } else if (pageSetupMatch && !existingPaperSize) {
    updated = updated.replace(pageSetupTag, upsertAttr(pageSetupTag, 'paperSize', '9'));
  }

  // 4. For completely unbordered data tables, turn on print gridlines unless explicitly disabled
  if (!stylesHasVisibleBorders) {
    const printOptsMatch = /<printOptions\b[^>]*\/>/.exec(updated);
    if (printOptsMatch) {
      const explicitGrid = getAttr(printOptsMatch[0], 'gridLines');
      if (explicitGrid === null) {
        updated = updated.replace(
          printOptsMatch[0],
          upsertAttr(printOptsMatch[0], 'gridLines', '1')
        );
      }
    } else {
      updated = insertBeforeWorksheetTags(updated, '<printOptions gridLines="1"/>', [
        'pageMargins',
        'pageSetup',
        'headerFooter',
        'rowBreaks',
        'colBreaks',
        'drawing',
        'legacyDrawing',
        'tableParts',
        'extLst',
      ]);
    }
  }

  return updated;
}

/**
 * Normalizes an `.xlsx` workbook buffer in memory before LibreOffice Calc conversion
 * so columns never split horizontally across pages and A4 Portrait/Landscape matches Excel intent.
 */
export async function preprocessXlsxForPdfConversion(
  xlsxInput: Buffer | Uint8Array | ArrayBuffer
): Promise<Buffer> {
  const inputBuffer = Buffer.isBuffer(xlsxInput)
    ? xlsxInput
    : xlsxInput instanceof ArrayBuffer
      ? Buffer.from(new Uint8Array(xlsxInput))
      : Buffer.from(xlsxInput);

  try {
    const zip = await JSZip.loadAsync(inputBuffer);
    const worksheetPaths = Object.keys(zip.files).filter((p) =>
      /^xl\/worksheets\/sheet\d+\.xml$/i.test(p)
    );
    if (worksheetPaths.length === 0) {
      return inputBuffer;
    }

    const stylesXml = (await zip.file('xl/styles.xml')?.async('string')) || '';
    const stylesHasVisibleBorders = hasVisibleBordersInStylesXml(stylesXml);

    let modified = false;
    for (const sheetPath of worksheetPaths) {
      const sheetFile = zip.file(sheetPath);
      if (!sheetFile) continue;
      const origXml = await sheetFile.async('string');
      const nextXml = normalizeWorksheetXmlForPdf(origXml, stylesHasVisibleBorders);
      if (nextXml !== origXml) {
        zip.file(sheetPath, nextXml);
        modified = true;
      }
    }

    if (!modified) {
      return inputBuffer;
    }

    return await zip.generateAsync({ type: 'nodebuffer', platform: 'DOS' });
  } catch {
    return inputBuffer;
  }
}
