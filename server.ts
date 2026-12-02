import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import {
  buildMicrosoftGraphEndpoints,
  detectEngineAvailability,
  getLibreOfficePdfFilter,
  getOfficeContentType,
  isValidPdfBuffer,
  resolveConversionPipeline,
  resolveOfficeExtension,
  type OfficeFileExtension,
  type PdfConversionEngineId,
} from './src/utils/nativePdfEngine.ts';
import {
  buildBenyunComputeAgreementDocx,
  buildStandardCloudContractDocx,
} from './src/utils/sampleDocxBuilder.ts';
import { preprocessXlsxForPdfConversion } from './src/utils/excelPdfPreprocessor.ts';
import {
  getContentTypeForFile,
  resolveSafeFileInFolder,
  SignCraftSqliteStore,
} from './src/server/sqliteStore.ts';

const EXCEL_LAYOUT_CACHE_VERSION = 'v2';

const execFileAsync = promisify(execFile);
const gzipAsync = promisify(gzip);

const PORT = Number(process.env.PORT) || 3000;
const PDF_CACHE_DIR = path.join(os.tmpdir(), 'signcraft-pdf-cache');
const MAX_MEMORY_CACHE_ENTRIES = 32;

const memoryPdfCache = new Map<string, { pdf: Buffer; engine: PdfConversionEngineId }>();
const inFlightConversions = new Map<string, Promise<{ pdf: Buffer; engine: PdfConversionEngineId }>>();
const sampleDocxCache = new Map<string, Buffer>();
let cachedWorkerAsset: { raw: Buffer; gzip: Buffer } | null = null;

const SOURCEMAP_MARKER_LF = Buffer.from('\n//# sourceMappingURL=data:application/json;base64,');
const SOURCEMAP_MARKER_INLINE = Buffer.from('//# sourceMappingURL=data:application/json;base64,');
const COMPRESSIBLE_CONTENT_TYPE_RE = /^(?:text\/(?:html|css|javascript|plain)|application\/(?:javascript|ecmascript|json)|image\/svg\+xml)/i;

function stripNodeModulesInlineSourceMap(reqUrl: string, body: Buffer): Buffer {
  if (!reqUrl.startsWith('/node_modules/') || reqUrl.includes('.map')) {
    return body;
  }
  const lfIdx = body.lastIndexOf(SOURCEMAP_MARKER_LF);
  if (lfIdx !== -1) {
    return body.subarray(0, lfIdx);
  }
  const inlineIdx = body.lastIndexOf(SOURCEMAP_MARKER_INLINE);
  if (inlineIdx !== -1 && inlineIdx > body.length - 8 * 1024 * 1024) {
    return body.subarray(0, inlineIdx);
  }
  return body;
}

function createDevOptimizationMiddleware() {
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET') {
      next();
      return;
    }
    const reqPath = (req.originalUrl || req.url || '').split('?')[0];
    if (reqPath.startsWith('/api/') || reqPath === '/pdf.worker.min.mjs') {
      next();
      return;
    }

    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    const chunks: Buffer[] = [];
    let decided = false;
    let intercepting = false;

    const shouldIntercept = (): boolean => {
      if (decided) return intercepting;
      decided = true;
      if (res.statusCode !== 200) {
        intercepting = false;
        return false;
      }
      if (res.getHeader('Content-Encoding')) {
        intercepting = false;
        return false;
      }
      const ct = String(res.getHeader('Content-Type') || '');
      if (!ct || ct.includes('text/event-stream')) {
        intercepting = false;
        return false;
      }
      intercepting = COMPRESSIBLE_CONTENT_TYPE_RE.test(ct);
      return intercepting;
    };

    const toBuffer = (chunk: unknown, encoding?: BufferEncoding): Buffer | null => {
      if (chunk === undefined || chunk === null) return null;
      if (Buffer.isBuffer(chunk)) return chunk;
      if (chunk instanceof Uint8Array) return Buffer.from(chunk);
      if (typeof chunk === 'string') return Buffer.from(chunk, encoding || 'utf8');
      return Buffer.from(String(chunk));
    };

    res.write = ((
      chunk: unknown,
      encodingOrCb?: BufferEncoding | (() => void),
      cb?: () => void
    ): boolean => {
      const encoding = typeof encodingOrCb === 'string' ? encodingOrCb : undefined;
      const callback = typeof encodingOrCb === 'function' ? encodingOrCb : cb;

      if (!shouldIntercept()) {
        return origWrite(chunk as string | Buffer, encoding as BufferEncoding, callback);
      }

      const buf = toBuffer(chunk, encoding);
      if (buf && buf.length > 0) {
        chunks.push(buf);
      }
      if (callback) callback();
      return true;
    }) as typeof res.write;

    res.end = ((
      chunkOrCb?: unknown,
      encodingOrCb?: BufferEncoding | (() => void),
      cb?: () => void
    ): Response => {
      let chunk = chunkOrCb;
      let encoding = typeof encodingOrCb === 'string' ? encodingOrCb : undefined;
      let callback = typeof encodingOrCb === 'function' ? encodingOrCb : cb;
      if (typeof chunkOrCb === 'function') {
        callback = chunkOrCb as () => void;
        chunk = undefined;
        encoding = undefined;
      }

      if (!shouldIntercept()) {
        return origEnd(chunk as string | Buffer, encoding as BufferEncoding, callback);
      }

      const tail = toBuffer(chunk, encoding);
      if (tail && tail.length > 0) {
        chunks.push(tail);
      }

      const rawBody = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      const cleanBody = stripNodeModulesInlineSourceMap(req.originalUrl || req.url || '', rawBody);
      const acceptEncoding = String(req.headers['accept-encoding'] || '');
      const canGzip = /\bgzip\b/i.test(acceptEncoding) && cleanBody.length >= 1024;

      if (!canGzip) {
        if (cleanBody.length !== rawBody.length) {
          res.removeHeader('ETag');
        }
        res.setHeader('Content-Length', String(cleanBody.length));
        return origEnd(cleanBody, callback);
      }

      void gzipAsync(cleanBody, { level: 4 })
        .then((compressed) => {
          if (res.headersSent) return;
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          res.removeHeader('ETag');
          res.setHeader('Content-Length', String(compressed.length));
          origEnd(compressed, callback);
        })
        .catch(() => {
          if (res.headersSent) return;
          res.setHeader('Content-Length', String(cleanBody.length));
          origEnd(cleanBody, callback);
        });

      return res;
    }) as typeof res.end;

    next();
  };
}

async function getSampleDocxBuffer(docId: string): Promise<Buffer | null> {
  const canonicalId =
    docId === 'doc-benyun' || docId === 'doc-1794308633541'
      ? 'doc-benyun'
      : docId === 'doc-001'
        ? 'doc-001'
        : null;
  if (!canonicalId) return null;

  const existing = sampleDocxCache.get(canonicalId);
  if (existing) return existing;

  const base64 =
    canonicalId === 'doc-001'
      ? await buildStandardCloudContractDocx()
      : await buildBenyunComputeAgreementDocx();
  const buf = Buffer.from(base64, 'base64');
  sampleDocxCache.set(canonicalId, buf);
  return buf;
}

let cachedSofficePath: string | null | undefined;
let cachedGraphToken: { token: string; expiresAtMs: number } | null = null;

async function findSofficeBinary(): Promise<string | null> {
  if (cachedSofficePath !== undefined) return cachedSofficePath;
  const candidates = ['soffice', 'libreoffice', '/usr/bin/soffice', '/usr/bin/libreoffice'];
  for (const cmd of candidates) {
    try {
      await execFileAsync(cmd, ['--version'], { timeout: 5000 });
      cachedSofficePath = cmd;
      return cmd;
    } catch {
      // try next candidate
    }
  }
  cachedSofficePath = null;
  return null;
}

let cachedCalcAvailable: boolean | undefined;

async function isLibreOfficeCalcInstalled(): Promise<boolean> {
  if (cachedCalcAvailable !== undefined) return cachedCalcAvailable;
  const probePaths = [
    '/etc/libreoffice/registry/calc.xcd',
    '/usr/lib/libreoffice/program/libscfiltlo.so',
  ];
  for (const p of probePaths) {
    try {
      await fs.access(p);
      cachedCalcAvailable = true;
      return true;
    } catch {
      // try next path
    }
  }
  cachedCalcAvailable = false;
  return false;
}

async function getCurrentEnginePipeline() {
  const soffice = await findSofficeBinary();
  const hasCalc = soffice ? await isLibreOfficeCalcInstalled() : false;
  const availability = detectEngineAvailability(process.env, {
    hasLibreOffice: Boolean(soffice),
  });
  return {
    soffice,
    hasCalc,
    availability,
    ...resolveConversionPipeline(availability),
  };
}

async function convertViaHttpGateway(
  url: string,
  token: string | undefined,
  officeBuffer: Buffer,
  ext: OfficeFileExtension,
  engineLabel: string
): Promise<Buffer> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/octet-stream',
    'X-Office-Ext': ext,
  };
  if (token?.trim()) {
    headers['Authorization'] = `Bearer ${token.trim()}`;
  }
  const resp = await fetch(url.trim(), {
    method: 'POST',
    headers,
    body: new Uint8Array(officeBuffer),
    signal: AbortSignal.timeout(45_000),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`${engineLabel} returned HTTP ${resp.status}: ${errText.slice(0, 200)}`);
  }
  const arrBuf = await resp.arrayBuffer();
  const pdfBuf = Buffer.from(arrBuf);
  if (!isValidPdfBuffer(pdfBuf)) {
    throw new Error(`${engineLabel} returned an invalid PDF payload`);
  }
  return pdfBuf;
}

async function getMicrosoftGraphAccessToken(): Promise<string> {
  if (cachedGraphToken && Date.now() < cachedGraphToken.expiresAtMs - 60_000) {
    return cachedGraphToken.token;
  }
  const tenantId = process.env.MS_GRAPH_TENANT_ID?.trim() || '';
  const clientId = process.env.MS_GRAPH_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.MS_GRAPH_CLIENT_SECRET?.trim() || '';

  const endpoints = buildMicrosoftGraphEndpoints({
    tenantId,
    driveId: process.env.MS_GRAPH_DRIVE_ID,
    userId: process.env.MS_GRAPH_USER_ID,
    tempFileName: 'probe.docx',
  });

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    scope: 'https://graph.microsoft.com/.default',
    grant_type: 'client_credentials',
  });

  const resp = await fetch(endpoints.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(15_000),
  });

  if (!resp.ok) {
    const msg = await resp.text().catch(() => '');
    throw new Error(`Microsoft Graph token error (${resp.status}): ${msg.slice(0, 200)}`);
  }

  const json = (await resp.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error('Microsoft Graph token response missing access_token');
  }
  cachedGraphToken = {
    token: json.access_token,
    expiresAtMs: Date.now() + (Number(json.expires_in) || 3500) * 1000,
  };
  return json.access_token;
}

async function convertViaMicrosoftGraph(
  officeBuffer: Buffer,
  ext: OfficeFileExtension
): Promise<Buffer> {
  const token = await getMicrosoftGraphAccessToken();
  const endpoints = buildMicrosoftGraphEndpoints({
    tenantId: process.env.MS_GRAPH_TENANT_ID || '',
    driveId: process.env.MS_GRAPH_DRIVE_ID,
    userId: process.env.MS_GRAPH_USER_ID,
    tempFileName: `${randomUUID()}.${ext}`,
  });

  const authHeaders = {
    Authorization: `Bearer ${token}`,
  };

  try {
    const uploadResp = await fetch(endpoints.uploadUrl, {
      method: 'PUT',
      headers: {
        ...authHeaders,
        'Content-Type': getOfficeContentType(ext),
      },
      body: new Uint8Array(officeBuffer),
      signal: AbortSignal.timeout(30_000),
    });
    if (!uploadResp.ok) {
      const msg = await uploadResp.text().catch(() => '');
      throw new Error(`Microsoft Graph upload failed (${uploadResp.status}): ${msg.slice(0, 200)}`);
    }

    const pdfResp = await fetch(endpoints.pdfExportUrl, {
      method: 'GET',
      headers: authHeaders,
      signal: AbortSignal.timeout(45_000),
    });
    if (!pdfResp.ok) {
      const msg = await pdfResp.text().catch(() => '');
      throw new Error(`Microsoft Graph PDF export failed (${pdfResp.status}): ${msg.slice(0, 200)}`);
    }

    const pdfBuf = Buffer.from(await pdfResp.arrayBuffer());
    if (!isValidPdfBuffer(pdfBuf)) {
      throw new Error('Microsoft Graph returned an invalid PDF payload');
    }
    return pdfBuf;
  } finally {
    await fetch(endpoints.cleanupUrl, {
      method: 'DELETE',
      headers: authHeaders,
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
  }
}

async function convertViaLibreOffice(
  soffice: string,
  officeBuffer: Buffer,
  ext: OfficeFileExtension
): Promise<Buffer> {
  const jobId = randomUUID();
  const workDir = path.join(os.tmpdir(), `signcraft-lo-job-${jobId}`);
  const profileDir = path.join(os.tmpdir(), `signcraft-lo-profile-${jobId}`);
  const pdfFilter = getLibreOfficePdfFilter(ext);

  await fs.mkdir(workDir, { recursive: true });
  await fs.mkdir(profileDir, { recursive: true });

  const runSoffice = (args: string[]) =>
    execFileAsync(
      soffice,
      [
        '--headless',
        '--norestore',
        '--nofirststartwizard',
        `-env:UserInstallation=file://${profileDir}`,
        ...args,
      ],
      {
        timeout: 45_000,
        maxBuffer: 10 * 1024 * 1024,
      }
    );

  try {
    let targetInputPath = path.join(workDir, `input.${ext}`);
    let expectedOutputPath = path.join(workDir, 'input.pdf');

    if (ext === 'xlsx') {
      const normalized = await preprocessXlsxForPdfConversion(officeBuffer);
      await fs.writeFile(targetInputPath, normalized);
    } else if (ext === 'xls') {
      await fs.writeFile(targetInputPath, officeBuffer);
      try {
        await runSoffice(['--convert-to', 'xlsx', '--outdir', workDir, targetInputPath]);
        const intermediateXlsx = await fs.readFile(path.join(workDir, 'input.xlsx'));
        const normalized = await preprocessXlsxForPdfConversion(intermediateXlsx);
        const normalizedPath = path.join(workDir, 'normalized.xlsx');
        await fs.writeFile(normalizedPath, normalized);
        targetInputPath = normalizedPath;
        expectedOutputPath = path.join(workDir, 'normalized.pdf');
      } catch {
        // Fallback to direct .xls -> PDF if intermediate xlsx conversion fails
        targetInputPath = path.join(workDir, `input.${ext}`);
        expectedOutputPath = path.join(workDir, 'input.pdf');
      }
    } else {
      await fs.writeFile(targetInputPath, officeBuffer);
    }

    await runSoffice(['--convert-to', pdfFilter, '--outdir', workDir, targetInputPath]);

    const pdfBuffer = await fs.readFile(expectedOutputPath);
    if (!isValidPdfBuffer(pdfBuffer)) {
      throw new Error('LibreOffice generated an empty or invalid PDF');
    }
    return pdfBuffer;
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    await fs.rm(profileDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function convertOfficeBufferToPdf(
  officeBuffer: Buffer,
  ext: OfficeFileExtension
): Promise<{ pdf: Buffer; engine: PdfConversionEngineId }> {
  const pipeline = await getCurrentEnginePipeline();
  if (pipeline.availableEngines.length === 0) {
    const err = new Error('NO_CONVERSION_ENGINE_AVAILABLE');
    (err as Error & { code?: string }).code = 'LIBREOFFICE_UNAVAILABLE';
    throw err;
  }

  const hash = createHash('sha256').update(officeBuffer).digest('hex');
  const cacheVariant = ext === 'xlsx' || ext === 'xls' ? `${ext}-${EXCEL_LAYOUT_CACHE_VERSION}` : ext;
  const cacheKey = `${pipeline.primaryEngine}:${cacheVariant}:${hash}`;

  const memHit = memoryPdfCache.get(cacheKey);
  if (memHit) {
    return memHit;
  }

  await fs.mkdir(PDF_CACHE_DIR, { recursive: true });
  const diskCachePath = path.join(PDF_CACHE_DIR, `${pipeline.primaryEngine}-${cacheVariant}-${hash}.pdf`);
  try {
    const diskHit = await fs.readFile(diskCachePath);
    if (isValidPdfBuffer(diskHit)) {
      const entry = { pdf: diskHit, engine: pipeline.primaryEngine };
      rememberInMemoryCache(cacheKey, entry);
      return entry;
    }
  } catch {
    // Cache miss
  }

  const existingPromise = inFlightConversions.get(cacheKey);
  if (existingPromise) {
    return existingPromise;
  }

  const conversionPromise = (async (): Promise<{ pdf: Buffer; engine: PdfConversionEngineId }> => {
    let lastError: unknown = null;

    for (const engine of pipeline.availableEngines) {
      try {
        let pdfBuffer: Buffer;
        if (engine === 'windows-word-com' && process.env.NATIVE_WORD_CONVERTER_URL) {
          pdfBuffer = await convertViaHttpGateway(
            process.env.NATIVE_WORD_CONVERTER_URL,
            process.env.NATIVE_WORD_CONVERTER_TOKEN,
            officeBuffer,
            ext,
            'Windows Office COM'
          );
        } else if (engine === 'wps-sdk' && process.env.WPS_CONVERTER_URL) {
          pdfBuffer = await convertViaHttpGateway(
            process.env.WPS_CONVERTER_URL,
            process.env.WPS_CONVERTER_TOKEN,
            officeBuffer,
            ext,
            'WPS SDK'
          );
        } else if (engine === 'microsoft-graph') {
          pdfBuffer = await convertViaMicrosoftGraph(officeBuffer, ext);
        } else if (engine === 'libreoffice' && pipeline.soffice) {
          if ((ext === 'xlsx' || ext === 'xls') && !pipeline.hasCalc) {
            throw new Error('libreoffice-calc is not installed on this host');
          }
          pdfBuffer = await convertViaLibreOffice(pipeline.soffice, officeBuffer, ext);
        } else {
          continue;
        }

        const result = { pdf: pdfBuffer, engine };
        const resultCacheKey = `${engine}:${cacheVariant}:${hash}`;
        rememberInMemoryCache(resultCacheKey, result);
        await fs
          .writeFile(path.join(PDF_CACHE_DIR, `${engine}-${cacheVariant}-${hash}.pdf`), pdfBuffer)
          .catch(() => undefined);
        return result;
      } catch (err) {
        lastError = err;
        console.warn(`[api/office-to-pdf] Engine "${engine}" (${ext}) failed, trying next fallback:`, err);
      }
    }

    throw lastError instanceof Error ? lastError : new Error(`All ${ext.toUpperCase()}-to-PDF engines failed`);
  })();

  inFlightConversions.set(cacheKey, conversionPromise);
  try {
    return await conversionPromise;
  } finally {
    inFlightConversions.delete(cacheKey);
  }
}

function rememberInMemoryCache(
  key: string,
  entry: { pdf: Buffer; engine: PdfConversionEngineId }
): void {
  if (memoryPdfCache.size >= MAX_MEMORY_CACHE_ENTRIES) {
    const oldestKey = memoryPdfCache.keys().next().value;
    if (oldestKey) memoryPdfCache.delete(oldestKey);
  }
  memoryPdfCache.set(key, entry);
}

async function startServer() {
  const app = express();
  const store = new SignCraftSqliteStore();

  app.get('/api/health', async (_req: Request, res: Response) => {
    const pipeline = await getCurrentEnginePipeline();
    res.json({
      ok: true,
      storageEngine: 'sqlite',
      storage: store.getStatus(),
      libreOfficeAvailable: pipeline.availableEngines.length > 0,
      calcAvailable: Boolean(pipeline.nativeEngineAvailable || pipeline.hasCalc),
      nativeEngineAvailable: pipeline.nativeEngineAvailable,
      primaryEngine: pipeline.primaryEngine,
      availableEngines: pipeline.availableEngines,
      engines: {
        windowsWordCom: pipeline.availability.hasWindowsWordGateway,
        wpsSdk: pipeline.availability.hasWpsSdkOrGateway,
        microsoftGraph: pipeline.availability.hasMicrosoftGraph,
        libreoffice: pipeline.availability.hasLibreOffice,
      },
    });
  });

  // Static folder serving for uploaded seals and documents (strictly outside SQLite)
  app.get('/api/files/seals/:filename', async (req: Request, res: Response) => {
    const filePath = resolveSafeFileInFolder(store.paths.sealsDir, req.params.filename);
    if (!filePath) {
      res.status(400).json({ error: 'INVALID_FILENAME' });
      return;
    }
    try {
      const buf = await fs.readFile(filePath);
      res.setHeader('Content-Type', getContentTypeForFile(filePath));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.send(buf);
    } catch {
      res.status(404).json({ error: 'FILE_NOT_FOUND' });
    }
  });

  app.get('/api/files/documents/:filename', async (req: Request, res: Response) => {
    const filePath = resolveSafeFileInFolder(store.paths.documentsDir, req.params.filename);
    if (!filePath) {
      res.status(400).json({ error: 'INVALID_FILENAME' });
      return;
    }
    try {
      const buf = await fs.readFile(filePath);
      res.setHeader('Content-Type', getContentTypeForFile(filePath));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(buf);
    } catch {
      res.status(404).json({ error: 'FILE_NOT_FOUND' });
    }
  });

  // SQLite REST API (metadata + auth + audit in SQLite; files on disk folders)
  const dbJsonParser = express.json({ limit: '75mb' });

  app.get('/api/db/storage/status', (_req: Request, res: Response) => {
    res.json({ ok: true, ...store.getStatus() });
  });

  app.get('/api/db/bootstrap', (_req: Request, res: Response) => {
    try {
      res.json({
        users: store.listUsers(),
        seals: store.listSeals(),
        documents: store.listDocuments(),
        auditRecords: store.listAuditRecords(250),
        storage: {
          engine: 'sqlite',
          dbPath: store.paths.dbPath,
          documentsDir: store.paths.documentsDir,
          sealsDir: store.paths.sealsDir,
        },
      });
    } catch (err) {
      res.status(500).json({ error: 'BOOTSTRAP_FAILED', message: (err as Error).message });
    }
  });

  app.get('/api/db/users', (_req: Request, res: Response) => {
    try {
      res.json({ users: store.listUsers() });
    } catch (err) {
      res.status(500).json({ error: 'USERS_LIST_FAILED', message: (err as Error).message });
    }
  });

  app.post('/api/db/auth/login', dbJsonParser, (req: Request, res: Response) => {
    try {
      const { account = '', password = '' } = (req.body || {}) as {
        account?: string;
        password?: string;
      };
      const result = store.authenticate(String(account), String(password));
      if (!result.ok) {
        res.status(401).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, message: (err as Error).message });
    }
  });

  app.post('/api/db/auth/change-password', dbJsonParser, (req: Request, res: Response) => {
    try {
      const {
        userId = '',
        currentPassword = '',
        newPassword = '',
        confirmPassword = '',
      } = (req.body || {}) as {
        userId?: string;
        currentPassword?: string;
        newPassword?: string;
        confirmPassword?: string;
      };
      const result = store.changeOwnPassword(
        String(userId),
        String(currentPassword),
        String(newPassword),
        String(confirmPassword)
      );
      if (!result.valid) {
        res.status(400).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ valid: false, error: (err as Error).message });
    }
  });

  app.put('/api/db/users/:id', dbJsonParser, (req: Request, res: Response) => {
    try {
      const payload = { ...(req.body || {}), id: req.params.id };
      const user = store.upsertUser(payload);
      res.json({ user });
    } catch (err) {
      res.status(400).json({ error: 'USER_SAVE_FAILED', message: (err as Error).message });
    }
  });

  app.post('/api/db/users/:id/reset-password', dbJsonParser, (req: Request, res: Response) => {
    try {
      const { newPassword = '' } = (req.body || {}) as { newPassword?: string };
      const result = store.resetUserPassword(req.params.id, String(newPassword));
      if (!result.ok) {
        res.status(400).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  app.delete('/api/db/users/:id', (req: Request, res: Response) => {
    try {
      const deleted = store.deleteUser(req.params.id);
      res.json({ ok: deleted });
    } catch (err) {
      res.status(500).json({ error: 'USER_DELETE_FAILED', message: (err as Error).message });
    }
  });

  app.get('/api/db/seals', (_req: Request, res: Response) => {
    try {
      res.json({ seals: store.listSeals() });
    } catch (err) {
      res.status(500).json({ error: 'SEALS_LIST_FAILED', message: (err as Error).message });
    }
  });

  app.put('/api/db/seals/:id', dbJsonParser, (req: Request, res: Response) => {
    try {
      const payload = { ...(req.body || {}), id: req.params.id };
      const seal = store.upsertSeal(payload);
      res.json({ seal });
    } catch (err) {
      res.status(400).json({ error: 'SEAL_SAVE_FAILED', message: (err as Error).message });
    }
  });

  app.delete('/api/db/seals/:id', (req: Request, res: Response) => {
    try {
      const deleted = store.deleteSeal(req.params.id);
      res.json({ ok: deleted });
    } catch (err) {
      res.status(500).json({ error: 'SEAL_DELETE_FAILED', message: (err as Error).message });
    }
  });

  app.get('/api/db/documents', (_req: Request, res: Response) => {
    try {
      res.json({ documents: store.listDocuments() });
    } catch (err) {
      res.status(500).json({ error: 'DOCUMENTS_LIST_FAILED', message: (err as Error).message });
    }
  });

  app.put('/api/db/documents/:id', dbJsonParser, (req: Request, res: Response) => {
    try {
      const payload = { ...(req.body || {}), id: req.params.id };
      const document = store.upsertDocument(payload);
      res.json({ document });
    } catch (err) {
      res.status(400).json({ error: 'DOCUMENT_SAVE_FAILED', message: (err as Error).message });
    }
  });

  app.patch('/api/db/documents/:id/stamps', dbJsonParser, (req: Request, res: Response) => {
    try {
      const {
        stamps = [],
        status = 'pending',
        auditHash = '',
        updatedAt,
      } = (req.body || {}) as {
        stamps?: unknown[];
        status?: 'draft' | 'pending' | 'signed' | 'archived';
        auditHash?: string;
        updatedAt?: string;
      };
      const updated = store.updateDocumentStamps(
        req.params.id,
        Array.isArray(stamps) ? (stamps as never[]) : [],
        status,
        String(auditHash || ''),
        updatedAt
      );
      if (!updated) {
        res.status(404).json({ error: 'DOCUMENT_NOT_FOUND' });
        return;
      }
      res.json({ document: updated });
    } catch (err) {
      res.status(400).json({ error: 'STAMPS_UPDATE_FAILED', message: (err as Error).message });
    }
  });

  app.delete('/api/db/documents/:id', (req: Request, res: Response) => {
    try {
      const deleted = store.deleteDocument(req.params.id);
      res.json({ ok: deleted });
    } catch (err) {
      res.status(500).json({ error: 'DOCUMENT_DELETE_FAILED', message: (err as Error).message });
    }
  });

  app.get('/api/db/audit-records', (_req: Request, res: Response) => {
    try {
      res.json({ auditRecords: store.listAuditRecords(250) });
    } catch (err) {
      res.status(500).json({ error: 'AUDIT_LIST_FAILED', message: (err as Error).message });
    }
  });

  app.post('/api/db/audit-records', dbJsonParser, (req: Request, res: Response) => {
    try {
      const auditRecord = store.addAuditRecord(req.body || {});
      res.json({ auditRecord });
    } catch (err) {
      res.status(400).json({ error: 'AUDIT_CREATE_FAILED', message: (err as Error).message });
    }
  });

  const officeRawParser = express.raw({
    type: [
      'application/octet-stream',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-excel',
    ],
    limit: '50mb',
  });
  const officeJsonParser = express.json({ limit: '65mb' });

  const handleOfficeToPdf = async (req: Request, res: Response) => {
    try {
      let officeBuffer: Buffer | null = null;
      if (Buffer.isBuffer(req.body)) {
        officeBuffer = req.body;
      } else if (req.body && typeof req.body === 'object' && typeof req.body.base64 === 'string') {
        officeBuffer = Buffer.from(req.body.base64, 'base64');
      }

      if (!officeBuffer || officeBuffer.length === 0) {
        res.status(400).json({ error: 'Empty Office document payload' });
        return;
      }

      const rawSourceName = typeof req.headers['x-source-filename'] === 'string'
        ? req.headers['x-source-filename']
        : '';
      let decodedSourceName = rawSourceName;
      try {
        if (rawSourceName) decodedSourceName = decodeURIComponent(rawSourceName);
      } catch {
        decodedSourceName = rawSourceName;
      }

      const ext = resolveOfficeExtension({
        explicitExt:
          typeof req.headers['x-office-ext'] === 'string'
            ? req.headers['x-office-ext']
            : typeof req.query.ext === 'string'
              ? req.query.ext
              : undefined,
        fileName: decodedSourceName || undefined,
        contentType: req.headers['content-type'],
        buffer: officeBuffer,
      });

      const { pdf: pdfBuffer, engine } = await convertOfficeBufferToPdf(officeBuffer, ext);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Conversion-Engine', engine);
      res.setHeader('X-Office-Ext', ext);
      res.setHeader('Access-Control-Expose-Headers', 'X-Conversion-Engine, X-Office-Ext');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(pdfBuffer);
    } catch (err) {
      const errorObj = err as Error & { code?: string };
      if (errorObj.code === 'LIBREOFFICE_UNAVAILABLE') {
        res.status(503).json({
          error: 'CONVERSION_ENGINE_UNAVAILABLE',
          message: 'No native Office/WPS/Graph/LibreOffice converter is available on this host',
        });
        return;
      }
      console.error('[api/office-to-pdf] Conversion failed:', err);
      res.status(500).json({
        error: 'CONVERSION_FAILED',
        message: errorObj.message || 'Failed converting Office document to PDF',
      });
    }
  };

  app.post('/api/office-to-pdf', officeRawParser, officeJsonParser, handleOfficeToPdf);
  app.post('/api/docx-to-pdf', officeRawParser, officeJsonParser, handleOfficeToPdf);

  app.get('/api/sample-pdf/:docId', async (req: Request, res: Response) => {
    try {
      const pipeline = await getCurrentEnginePipeline();
      if (pipeline.availableEngines.length === 0) {
        res.setHeader('X-Pdf-Engine-Available', 'false');
        res.setHeader('Access-Control-Expose-Headers', 'X-Pdf-Engine-Available');
        res.setHeader('Cache-Control', 'public, max-age=60');
        res.status(204).end();
        return;
      }
      const docxBuffer = await getSampleDocxBuffer(req.params.docId);
      if (!docxBuffer) {
        res.status(404).json({ error: 'UNKNOWN_SAMPLE_DOCUMENT' });
        return;
      }
      const { pdf: pdfBuffer, engine } = await convertOfficeBufferToPdf(docxBuffer, 'docx');
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Conversion-Engine', engine);
      res.setHeader('X-Pdf-Engine-Available', 'true');
      res.setHeader('Access-Control-Expose-Headers', 'X-Conversion-Engine, X-Pdf-Engine-Available');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(pdfBuffer);
    } catch (err) {
      const errorObj = err as Error & { code?: string };
      if (errorObj.code === 'LIBREOFFICE_UNAVAILABLE') {
        res.setHeader('X-Pdf-Engine-Available', 'false');
        res.status(204).end();
        return;
      }
      res.status(500).json({ error: 'SAMPLE_CONVERSION_FAILED', message: errorObj.message });
    }
  });

  app.get('/api/sample-docx/:docId', async (req: Request, res: Response) => {
    try {
      const docxBuffer = await getSampleDocxBuffer(req.params.docId);
      if (!docxBuffer) {
        res.status(404).json({ error: 'UNKNOWN_SAMPLE_DOCUMENT' });
        return;
      }
      res.setHeader('Content-Type', getOfficeContentType('docx'));
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(docxBuffer);
    } catch (err) {
      res.status(500).json({ error: 'SAMPLE_DOCX_FAILED', message: (err as Error).message });
    }
  });

  app.get('/pdf.worker.min.mjs', async (req: Request, res: Response) => {
    try {
      if (!cachedWorkerAsset) {
        const workerPath = path.resolve(
          process.cwd(),
          'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'
        );
        const raw = await fs.readFile(workerPath);
        const gzipped = await gzipAsync(raw, { level: 6 });
        cachedWorkerAsset = { raw, gzip: gzipped };
      }
      const acceptEncoding = String(req.headers['accept-encoding'] || '');
      const useGzip = /\bgzip\b/i.test(acceptEncoding);
      res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
      res.setHeader('Vary', 'Accept-Encoding');
      if (useGzip) {
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Length', String(cachedWorkerAsset.gzip.length));
        res.send(cachedWorkerAsset.gzip);
      } else {
        res.setHeader('Content-Length', String(cachedWorkerAsset.raw.length));
        res.send(cachedWorkerAsset.raw);
      }
    } catch (err) {
      res.status(404).send(`Worker not found: ${(err as Error).message}`);
    }
  });

  // Unmatched /api/* routes must always return 404 JSON, never index.html
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'NOT_FOUND', message: 'API route not found' });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    const assetsDir = path.join(distDir, 'assets');
    const indexHtmlPath = path.join(distDir, 'index.html');
    const NO_CACHE_CONTROL = 'no-cache, no-store, must-revalidate';
    const IMMUTABLE_ASSET_CACHE_CONTROL = 'public, max-age=31536000, immutable';
    const HASHED_ASSET_FILENAME_RE = /[.-][a-zA-Z0-9_-]{6,}\.(?:[a-zA-Z0-9]+\.)*[a-zA-Z0-9]+$/;
    const FILE_EXTENSION_PATH_RE = /\/[^/]+\.[a-zA-Z0-9]+$/;

    app.use(
      express.static(distDir, {
        setHeaders: (res: Response, filePath: string) => {
          const resolvedPath = path.resolve(filePath);
          if (resolvedPath === indexHtmlPath || path.basename(resolvedPath) === 'index.html') {
            res.setHeader('Cache-Control', NO_CACHE_CONTROL);
          } else if (
            resolvedPath.startsWith(assetsDir + path.sep) &&
            HASHED_ASSET_FILENAME_RE.test(path.basename(resolvedPath))
          ) {
            res.setHeader('Cache-Control', IMMUTABLE_ASSET_CACHE_CONTROL);
          }
        },
      })
    );

    // Missing /assets/* or paths with file extensions must return 404, never index.html
    app.use((req: Request, res: Response, next) => {
      if (req.path === '/assets' || req.path.startsWith('/assets/')) {
        return res.status(404).type('text/plain; charset=utf-8').send('Not Found');
      }
      if (FILE_EXTENSION_PATH_RE.test(req.path)) {
        return res.status(404).type('text/plain; charset=utf-8').send('Not Found');
      }
      return next();
    });

    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', NO_CACHE_CONTROL);
      res.sendFile(indexHtmlPath, { cacheControl: false });
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
      plugins: [
        {
          name: 'disable-hmr-client-websocket',
          enforce: 'post',
          transform(code: string, id: string) {
            const cleanId = id.split('?')[0].replace(/\\/g, '/');
            if (!cleanId.endsWith('/vite/dist/client/client.mjs')) {
              return;
            }
            const nextCode = code
              .replace(
                /let wsTransport = createWebSocketModuleRunnerTransport\(\{[\s\S]*?\}\);/,
                'let wsTransport = { async connect() {}, async disconnect() {}, send() {} };'
              )
              .replace(
                'transport.connect(createHMRHandler(handleMessage));',
                '/* WebSocket HMR disabled */'
              );
            return nextCode !== code ? { code: nextCode, map: null } : undefined;
          },
        },
      ],
    });
    app.use(createDevOptimizationMiddleware());
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SignCraft server running at http://localhost:${PORT}`);
    console.log(`[Storage] SQLite DB: ${store.paths.dbPath}`);
    console.log(`[Storage] Documents Folder: ${store.paths.documentsDir}`);
    console.log(`[Storage] Seals Folder: ${store.paths.sealsDir}`);
    // Pre-warm default sample agreement PDFs + PDF.js worker cache in background
    void (async () => {
      try {
        const workerPath = path.resolve(
          process.cwd(),
          'node_modules/pdfjs-dist/build/pdf.worker.min.mjs'
        );
        const rawWorker = await fs.readFile(workerPath).catch(() => null);
        if (rawWorker && !cachedWorkerAsset) {
          const gzipped = await gzipAsync(rawWorker, { level: 6 });
          cachedWorkerAsset = { raw: rawWorker, gzip: gzipped };
        }
        const [benyunBuf, cloudBuf, pipeline] = await Promise.all([
          getSampleDocxBuffer('doc-benyun'),
          getSampleDocxBuffer('doc-001'),
          getCurrentEnginePipeline(),
        ]);
        if (pipeline.availableEngines.length === 0) return;
        if (benyunBuf) await convertOfficeBufferToPdf(benyunBuf, 'docx');
        if (cloudBuf) await convertOfficeBufferToPdf(cloudBuf, 'docx');
      } catch {
        // Non-fatal background warm-up
      }
    })();
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
