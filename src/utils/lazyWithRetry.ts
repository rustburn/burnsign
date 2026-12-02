import React from 'react';

export const CHUNK_RELOAD_STORAGE_KEY = 'signcraft_chunk_reload_date_v1';

export interface RetryImportOptions {
  maxRetries?: number;
  retryDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  allowPageReloadOnChunkError?: boolean;
  onAttemptReload?: () => void;
  now?: () => number;
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
}

export function getTodayDateKey(timestampMs: number = Date.now()): string {
  const date = new Date(timestampMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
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
    lower.includes('is not a valid javascript mime type') ||
    lower.includes('failed to fetch dynamically imported module') ||
    lower.includes('importing a module script failed') ||
    lower.includes('error loading dynamically imported module') ||
    lower.includes('failed to load module script') ||
    lower.includes('strict mime type checking') ||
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

function getDefaultSessionStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // Ignore storage access errors in restricted iframes
  }
  return null;
}

export function clearChunkReloadFlag(
  storage: Pick<Storage, 'removeItem'> | null = getDefaultSessionStorage()
): void {
  if (!storage) return;
  try {
    storage.removeItem(CHUNK_RELOAD_STORAGE_KEY);
  } catch {
    // Ignore storage access errors in restricted contexts
  }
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

  // Only attempt one automatic full-page reload per calendar day to avoid infinite loops
  if (allowPageReloadOnChunkError && isChunkOrDynamicImportError(lastError) && storage) {
    try {
      const todayKey = getTodayDateKey(now());
      const prevReloadDate = storage.getItem(CHUNK_RELOAD_STORAGE_KEY);
      if (prevReloadDate !== todayKey) {
        storage.setItem(CHUNK_RELOAD_STORAGE_KEY, todayKey);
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
