/**
 * Lightweight browser-safe binary and Word HTML utilities with zero heavy parser dependencies
 * (avoids loading mammoth / pdf-lib / docx-preview / jszip on initial workspace paint).
 */

export function fileToArrayBuffer(file: File): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(new Error('Failed to read file as ArrayBuffer'));
    reader.readAsArrayBuffer(file);
  });
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

export function cleanDocumentContent(html: string): string {
  if (!html) return '';
  let cleaned = html;

  cleaned = cleaned.replace(/<div class="border-b pb-3 mb-4 text-center">[\s\S]*?<\/div>\s*/gi, '');
  cleaned = cleaned.replace(/<div class="text-center border-b pb-4 border-gray-300">[\s\S]*?<\/div>\s*/gi, '');

  cleaned = cleaned.replace(/<!--[\s\S]*?Signature Blocks[\s\S]*?-->[\s\S]*?<div class="pt-8 mt-8 border-t-2[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/gi, '');
  cleaned = cleaned.replace(/<!--[\s\S]*?Append standard signature block[\s\S]*?-->[\s\S]*?<div class="pt-8 mt-8 border-t-2[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/gi, '');
  cleaned = cleaned.replace(/<div class="pt-8 mt-8 border-t-2 border-dashed border-gray-300[\s\S]*?<\/div>\s*<\/div>/gi, '');
  cleaned = cleaned.replace(/<div class="pt-8 mt-8 border-t-2 border-dashed[\s\S]*?<\/div>\s*<\/div>/gi, '');
  cleaned = cleaned.replace(/<div id="sign-dropzone[\s\S]*?<\/div>/gi, '');
  cleaned = cleaned.replace(/<div id="sign-dropzone" data-sign-zone="party-b" class="h-0 w-0 opacity-0 pointer-events-none"><\/div>/gi, '');

  return cleaned.trim();
}

export function formatWordDocumentHtml(html: string): string {
  if (!html) return '';
  const cleaned = cleanDocumentContent(html);

  if (cleaned.includes('docx-wrapper')) {
    return cleaned;
  }

  if (typeof document === 'undefined') {
    return cleaned;
  }

  try {
    const temp = document.createElement('div');
    temp.innerHTML = cleaned;

    const paragraphs = temp.querySelectorAll('p');
    let isFirst = true;

    paragraphs.forEach((p) => {
      const text = p.textContent?.trim() || '';

      if (!text || text === '&nbsp;' || text === ' ') {
        p.classList.add('word-empty-line');
        return;
      }

      if (isFirst && (text.includes('协议') || text.includes('合同') || text.includes('单') || text.length < 40)) {
        p.classList.add('word-contract-title');
        isFirst = false;
        return;
      }
      isFirst = false;

      if (/^(?:第[一二三四五六七八九十百]+条|\d+\.|\d+\s*[\.、])/.test(text) && text.length < 50) {
        p.classList.add('word-heading');
        return;
      }

      const noIndentList = [
        '甲方', '乙方', '注册地址', '法定代表人', '联系人', '联 系 人',
        '邮箱', '邮    箱', '电话', '电    话', '统一社会信用代码', '纳税人识别号',
        '开户行', '账号', '税号', '鉴于', '本协议由', '（以下无正文', '以下无正文',
        '签订日期', '签订时间', '法定代表人或授权代表', '授权代表', '开户行账号',
        '开户行名称', '甲方发票邮寄信息', '甲方开票信息', '乙方收款银行账户信息',
      ];
      const matchNoIndent = noIndentList.some(
        (prefix) => text.startsWith(prefix) || text.includes('（签字）') || text.includes('(签字)')
      );
      if (matchNoIndent) {
        p.classList.add('word-no-indent');
      }

      if (
        (text.includes('甲方') && text.includes('乙方')) ||
        text.includes('(签字)') ||
        text.includes('（签字）') ||
        text.includes('签订日期')
      ) {
        p.classList.add('word-signature-line');
        p.classList.add('word-no-indent');
      }
    });

    return temp.innerHTML;
  } catch {
    return cleaned;
  }
}
