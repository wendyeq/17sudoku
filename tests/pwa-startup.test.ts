import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodeManifest, decodePack, gridToString, humanSolve, isValidSolution } from '../src/core/index.ts';
import { loadManifest, loadTierPack, resetMemoryPackCache } from '../src/web/packs/loader.ts';
import { STARTER_EASY_PUZZLE, STARTUP_TIMEOUTS_MS } from '../src/web/packs/starter-puzzle.ts';
import { createGameStateWithSolution } from '../src/web/state/board-state.ts';
import {
  IndexedDbStorageAdapter,
  MemoryStorageAdapter,
  type StorageAdapter,
} from '../src/web/storage/adapter.ts';
import { buildAppShellServiceWorkerSource } from '../vite.config.ts';

const ROOT_DIR = process.cwd();
const PACKS_DIR = resolve(ROOT_DIR, 'public/packs');
const MANIFEST_RAW = readFileSync(resolve(PACKS_DIR, 'pack-index.json'), 'utf8');
const EASY_RAW = readFileSync(resolve(PACKS_DIR, 'easy.txt'), 'utf8');
const MANIFEST = decodeManifest(MANIFEST_RAW);

interface MockCache {
  readonly map: Map<string, Response>;
  match(req: Request | string | URL): Promise<Response | undefined>;
  put(req: Request | string | URL, res: Response): Promise<void>;
}

function createMockCacheStorage() {
  const stores = new Map<string, MockCache>();
  const keyOf = (req: Request | string | URL): string => {
    if (typeof req === 'string') return req;
    if (req instanceof URL) return req.href;
    return req.url;
  };
  const open = async (name: string): Promise<MockCache> => {
    let store = stores.get(name);
    if (!store) {
      const map = new Map<string, Response>();
      store = {
        map,
        async match(req) {
          const hit = map.get(keyOf(req));
          return hit ? hit.clone() : undefined;
        },
        async put(req, res) {
          map.set(keyOf(req), res.clone());
        },
      };
      stores.set(name, store);
    }
    return store;
  };
  const api = {
    stores,
    open,
    async keys() {
      return Array.from(stores.keys());
    },
    async delete(name: string) {
      return stores.delete(name);
    },
    async match(req: Request | string | URL) {
      const k = keyOf(req);
      for (const store of stores.values()) {
        const hit = store.map.get(k);
        if (hit) return hit.clone();
      }
      return undefined;
    },
  };
  return api;
}

function runServiceWorkerSource(
  source: string,
  cacheStorage: ReturnType<typeof createMockCacheStorage>,
  fetchImpl: typeof fetch,
) {
  const listeners = new Map<string, (event: unknown) => void>();
  const selfMock = {
    registration: { scope: 'https://example.test/17sudoku/' },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    addEventListener(type: string, fn: (event: unknown) => void) {
      listeners.set(type, fn);
    },
  };
  const runner = new Function(
    'self',
    'caches',
    'fetch',
    'Request',
    'Response',
    'URL',
    'setTimeout',
    'clearTimeout',
    source,
  );
  runner(
    selfMock,
    cacheStorage,
    fetchImpl,
    Request,
    Response,
    URL,
    setTimeout,
    clearTimeout,
  );

  const dispatchLifecycle = async (name: 'install' | 'activate') => {
    const fn = listeners.get(name);
    expect(fn).toBeTypeOf('function');
    let pending: Promise<unknown> = Promise.resolve();
    fn!({
      waitUntil(p: Promise<unknown>) {
        pending = p;
      },
    });
    await pending;
  };

  const dispatchFetch = async (url: string, mode: RequestMode = 'cors'): Promise<Response | null> => {
    const fn = listeners.get('fetch');
    expect(fn).toBeTypeOf('function');
    let responsePromise: Promise<Response> | null = null;
    const req = new Request(url);
    Object.defineProperty(req, 'mode', { value: mode });
    fn!({
      request: req,
      respondWith(p: Promise<Response> | Response) {
        responsePromise = Promise.resolve(p);
      },
    });
    return responsePromise ? await responsePromise : null;
  };

  return { dispatchLifecycle, dispatchFetch };
}

describe('PWA startup hardening & resilience', () => {
  it('embeds starter easy puzzle #1 with verified solution matching public/packs/easy.txt', () => {
    const entries = decodePack(EASY_RAW);
    expect(STARTER_EASY_PUZZLE.tier).toBe('easy');
    expect(STARTER_EASY_PUZZLE.puzzleIndex).toBe(0);
    expect(STARTER_EASY_PUZZLE.entry).toEqual(entries[0]);
    expect(isValidSolution(STARTER_EASY_PUZZLE.solution)).toBe(true);

    const solved = humanSolve(STARTER_EASY_PUZZLE.entry.puzzle, { recordSteps: false });
    expect(solved.solved).toBe(true);
    expect(gridToString(solved.finalGrid)).toBe(STARTER_EASY_PUZZLE.solution);

    const state = createGameStateWithSolution(
      STARTER_EASY_PUZZLE.entry,
      { kind: 'pack', tier: 'easy', puzzleIndex: 0 },
      STARTER_EASY_PUZZLE.solution,
    );
    expect(state.status).toBe('playing');
    expect(gridToString(state.puzzle)).toBe(STARTER_EASY_PUZZLE.entry.puzzle);
    expect(gridToString(state.solution)).toBe(STARTER_EASY_PUZZLE.solution);
  });

  it('aborts hung loadManifest calls after timeoutMs and falls back to cached manifest', async () => {
    resetMemoryPackCache();
    const cache = new MemoryStorageAdapter();
    await cache.set('manifest:v1', MANIFEST_RAW);

    let aborted = false;
    const hungFetch: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true;
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });

    const t0 = performance.now();
    const mf = await loadManifest({ cache, fetchFn: hungFetch, timeoutMs: 40 });
    const elapsed = performance.now() - t0;

    expect(aborted).toBe(true);
    expect(elapsed).toBeLessThan(400);
    expect(mf.totalPuzzles).toBe(MANIFEST.totalPuzzles);
  });

  it('does not block loadManifest or loadTierPack on a stalled cache.set write', async () => {
    resetMemoryPackCache();
    const neverSettlingWriteCache: StorageAdapter = {
      async get() {
        return null;
      },
      set() {
        return new Promise<void>(() => {
          // Intentionally never resolves (simulating hung IndexedDB transaction)
        });
      },
      async remove() {},
    };

    const mf = await loadManifest({
      cache: neverSettlingWriteCache,
      fetchFn: async () => new Response(MANIFEST_RAW, { status: 200 }),
      timeoutMs: 1000,
    });
    expect(mf.totalPuzzles).toBe(MANIFEST.totalPuzzles);

    const pack = await loadTierPack('easy', mf, {
      cache: neverSettlingWriteCache,
      fetchFn: async () => new Response(EASY_RAW, { status: 200 }),
    });
    expect(pack.source).toBe('network');
    expect(pack.entries.length).toBe(mf.tiers.easy.count);
  });

  it('falls back to memory cleanly when IndexedDB open hangs or fires onblocked', async () => {
    const origIdb = globalThis.indexedDB;
    try {
      // Case 1: open() hangs without firing onsuccess/onerror
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        value: {
          open: () => ({}),
        },
      });
      const hangingAdapter = new IndexedDbStorageAdapter('test-hang', 'kv', 35);
      const t0 = performance.now();
      await hangingAdapter.set('k', 'v1');
      const got = await hangingAdapter.get<string>('k');
      expect(got).toBe('v1');
      expect(performance.now() - t0).toBeLessThan(350);

      // Case 2: open() triggers onblocked
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        value: {
          open: () => {
            const req: { onblocked?: () => void } = {};
            queueMicrotask(() => req.onblocked?.());
            return req;
          },
        },
      });
      const blockedAdapter = new IndexedDbStorageAdapter('test-blocked', 'kv', 200);
      await blockedAdapter.set('k2', 'v2');
      expect(await blockedAdapter.get<string>('k2')).toBe('v2');
    } finally {
      Object.defineProperty(globalThis, 'indexedDB', {
        configurable: true,
        value: origIdb,
      });
    }
  });

  it('SW retains previous cache across deploys (no 404 black screen), skips reload for hashed assets, and falls back on nav timeout', async () => {
    const cacheStorage = createMockCacheStorage();
    const seenCacheModes = new Map<string, RequestCache>();
    let liveVersion = 'v1';

    const makeFetch = (hangNav = false): typeof fetch => {
      return async (input, init) => {
        const req = input instanceof Request ? input : new Request(input, init);
        seenCacheModes.set(new URL(req.url).pathname, req.cache);
        const path = new URL(req.url).pathname;

        if (hangNav && path === '/17sudoku/') {
          return new Promise<Response>(() => {});
        }
        if (path === '/17sudoku/' || path === '/17sudoku/index.html') {
          return new Response(`<html>${liveVersion}</html>`, { status: 200 });
        }
        if (
          path === '/17sudoku/manifest.webmanifest' ||
          path === '/17sudoku/favicon.svg' ||
          path.startsWith('/17sudoku/icons/')
        ) {
          return new Response('ok', { status: 200 });
        }
        if (path === `/17sudoku/assets/index-${liveVersion}.js`) {
          return new Response(`console.log("${liveVersion}")`, { status: 200 });
        }
        return new Response('Not Found', { status: 404 });
      };
    };

    // Deploy v1
    const sw1 = runServiceWorkerSource(
      buildAppShellServiceWorkerSource('v1', ['./assets/index-v1.js'], 40),
      cacheStorage,
      makeFetch(),
    );
    await sw1.dispatchLifecycle('install');
    await sw1.dispatchLifecycle('activate');

    // Hashed assets must NOT use cache: 'reload' (avoiding first-load double transfer)
    expect(seenCacheModes.get('/17sudoku/')).toBe('reload');
    expect(seenCacheModes.get('/17sudoku/assets/index-v1.js')).not.toBe('reload');

    // Deploy v2: GitHub Pages deletes index-v1.js (returns 404 on network)
    liveVersion = 'v2';
    const sw2 = runServiceWorkerSource(
      buildAppShellServiceWorkerSource('v2', ['./assets/index-v2.js'], 40),
      cacheStorage,
      makeFetch(),
    );
    await sw2.dispatchLifecycle('install');
    await sw2.dispatchLifecycle('activate');

    // Previous v1 cache is retained so an in-flight v1 HTML requesting index-v1.js still gets 200 OK
    expect(cacheStorage.stores.has('17sudoku-shell-v2')).toBe(true);
    expect(cacheStorage.stores.has('17sudoku-shell-v1')).toBe(true);
    const oldAssetRes = await sw2.dispatchFetch('https://example.test/17sudoku/assets/index-v1.js');
    expect(oldAssetRes?.status).toBe(200);
    expect(await oldAssetRes?.text()).toContain('v1');

    // Navigation Network-First gets fresh v2 HTML when online
    const navOnline = await sw2.dispatchFetch('https://example.test/17sudoku/', 'navigate');
    expect(navOnline?.status).toBe(200);
    expect(await navOnline?.text()).toContain('v2');

    // Deploy v3: v1 is pruned while v3 and v2 are retained
    liveVersion = 'v3';
    const sw3 = runServiceWorkerSource(
      buildAppShellServiceWorkerSource('v3', ['./assets/index-v3.js'], 40),
      cacheStorage,
      makeFetch(),
    );
    await sw3.dispatchLifecycle('install');
    await sw3.dispatchLifecycle('activate');
    expect(cacheStorage.stores.has('17sudoku-shell-v3')).toBe(true);
    expect(cacheStorage.stores.has('17sudoku-shell-v2')).toBe(true);
    expect(cacheStorage.stores.has('17sudoku-shell-v1')).toBe(false);

    // Navigation timeout falls back to cached v3 shell promptly
    const sw3Hung = runServiceWorkerSource(
      buildAppShellServiceWorkerSource('v3', ['./assets/index-v3.js'], 40),
      cacheStorage,
      makeFetch(true),
    );
    const t0 = performance.now();
    const navFallback = await sw3Hung.dispatchFetch('https://example.test/17sudoku/', 'navigate');
    expect(navFallback?.status).toBe(200);
    expect(await navFallback?.text()).toContain('v3');
    expect(performance.now() - t0).toBeLessThan(350);
  });

  it('ships non-empty static skeleton & boot watchdog in index.html and light-dark-free tokens.css', () => {
    const html = readFileSync(resolve(ROOT_DIR, 'index.html'), 'utf8');
    expect(html).toContain('class="boot-page"');
    expect(html).toContain('id="boot-fallback"');
    expect(html).toContain('window.__17S_BOOT__');
    expect(html).toContain(String(STARTUP_TIMEOUTS_MS.bootFallback));

    const tokensCss = readFileSync(resolve(ROOT_DIR, 'src/web/styles/tokens.css'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );
    expect(tokensCss).not.toContain('light-dark(');
    expect(tokensCss).not.toContain('&:has(');
    expect(tokensCss).toContain('@media (prefers-color-scheme: dark)');
    expect(tokensCss).toContain(":root[data-theme='dark']");
  });
});
