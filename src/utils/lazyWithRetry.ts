import React from 'react';

const CHUNK_RELOAD_STORAGE_KEY = 'signcraft_chunk_reload_at_v1';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

export interface RetryImportOptions {
  maxRetries?: number;
  retryDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  allowPageReloadOnChunkError?: boolean;
  onAttemptReload?: () => void;
  now?: () => number;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
}

export function isChunkOrDynamicImportError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === 'string'
        ? error
        : String(error || '');
  const lower = message.toLowerCase();
  return (
    lower.includes('failed to fetch dynamically imported module') ||
    lower.includes('importing a module script failed') ||
    lower.includes('error loading dynamically imported module') ||
    lower.includes('chunkloaderror') ||
    lower.includes('loading chunk') ||
    lower.includes('unable to preload css')
  );
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function getDefaultSessionStorage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // Ignore storage access errors in restricted iframes
  }
  return null;
}

export async function loadWithRetry<T>(
  loader: () => Promise<T>,
  moduleName: string,
  options: RetryImportOptions = {}
): Promise<T> {
  const {
    maxRetries = 2,
    retryDelayMs = 350,
    sleep = defaultSleep,
    allowPageReloadOnChunkError = false,
    onAttemptReload,
    now = () => Date.now(),
    storage = getDefaultSessionStorage(),
  } = options;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await loader();
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await sleep(retryDelayMs * (attempt + 1));
      }
    }
  }

  // Only attempt a single bounded page reload if a deploy/restart invalidated hashed chunk URLs
  if (allowPageReloadOnChunkError && isChunkOrDynamicImportError(lastError) && storage) {
    try {
      const prevReloadRaw = storage.getItem(CHUNK_RELOAD_STORAGE_KEY);
      const prevReloadAt = prevReloadRaw ? Number(prevReloadRaw) : 0;
      const currentMs = now();
      if (!Number.isFinite(prevReloadAt) || currentMs - prevReloadAt > CHUNK_RELOAD_COOLDOWN_MS) {
        storage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(currentMs));
        if (onAttemptReload) {
          onAttemptReload();
        } else if (typeof window !== 'undefined') {
          window.location.reload();
        }
        // Keep promise pending briefly while browser navigates/reloads so ErrorBoundary doesn't flash
        await sleep(5000);
      }
    } catch {
      // Fall through and let ErrorBoundary show recovery UI
    }
  }

  const normalizedError =
    lastError instanceof Error
      ? lastError
      : new Error(`模块「${moduleName}」加载失败: ${String(lastError)}`);
  throw normalizedError;
}

export function lazyWithRetry<T extends React.ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
  moduleName: string
): React.LazyExoticComponent<T> {
  return React.lazy(() =>
    loadWithRetry(loader, moduleName, {
      maxRetries: 2,
      retryDelayMs: 300,
      allowPageReloadOnChunkError: true,
    })
  );
}
