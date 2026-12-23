import { DIFFICULTY_TIERS } from '../../core/constants.ts';
import {
  decodeDiagonalManifest,
  decodeManifest,
  decodePack,
} from '../../core/pack-codec.ts';
import type {
  DiagonalManifest,
  DiagonalTier,
  DiagonalTierManifest,
  DifficultyTier,
  PackEntry,
  PackManifest,
  PackTierManifest,
} from '../../core/types.ts';
import { DIAGONAL_TIERS } from '../../core/variants.ts';
import { getWebStorage, type StorageAdapter } from '../storage/adapter.ts';
import { STARTUP_TIMEOUTS_MS } from './starter-puzzle.ts';

export type PackUrlResolver = (file: string) => string;

let customPackUrlResolver: PackUrlResolver | null = null;

/**
 * Registers a custom pack URL resolver (e.g. chrome.runtime.getURL for MV3).
 */
export function setPackUrlResolver(resolver: PackUrlResolver | null): void {
  customPackUrlResolver = resolver;
}

/**
 * Resolves a pack filename (e.g. "pack-index.json", "easy.txt") to a fetchable URL.
 * Web default uses import.meta.env.BASE_URL.
 */
export function resolvePackUrl(file: string): string {
  const cleanFile = file.replace(/^\/+/, '');
  if (customPackUrlResolver) {
    return customPackUrlResolver(cleanFile);
  }
  const metaEnv = (import.meta as { readonly env?: { readonly BASE_URL?: string } }).env;
  const base = typeof metaEnv?.BASE_URL === 'string' ? metaEnv.BASE_URL : '/';
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  return `${normalizedBase}packs/${cleanFile}`;
}

/**
 * Computes lowercase 64-char hex SHA-256 of UTF-8 text via Web Crypto API.
 */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i++) {
    hex += view[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

export interface PackLoaderOptions {
  readonly cache?: StorageAdapter;
  readonly fetchFn?: typeof fetch;
  readonly resolveUrl?: PackUrlResolver;
  readonly forceRefresh?: boolean;
  readonly timeoutMs?: number;
}

export interface LoadedTierPack {
  readonly tier: DifficultyTier;
  readonly meta: PackTierManifest;
  readonly entries: readonly PackEntry[];
  readonly source: 'memory' | 'cache' | 'network';
}

const MANIFEST_CACHE_KEY = 'manifest:v1';
const DIAGONAL_MANIFEST_CACHE_KEY = 'diagonal-manifest:v1';
const tierCacheKey = (tier: DifficultyTier): string => `pack:${tier}`;
const diagonalTierCacheKey = (tier: DiagonalTier): string => `pack:diagonal:${tier}`;

let memoryManifest: PackManifest | null = null;
let memoryDiagonalManifest: DiagonalManifest | null = null;
const memoryPacks = new Map<string, readonly PackEntry[]>();

export function resetMemoryPackCache(): void {
  memoryManifest = null;
  memoryDiagonalManifest = null;
  memoryPacks.clear();
}

async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  timeoutMs: number,
): Promise<Response> {
  if (timeoutMs <= 0 || typeof AbortController === 'undefined') {
    return fetchFn(url);
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = globalThis.setTimeout(() => {
        controller.abort();
        reject(new Error(`请求超时 (${timeoutMs}ms): ${url}`));
      }, timeoutMs);
    });
    return await Promise.race([fetchFn(url, { signal: controller.signal }), timeoutPromise]);
  } finally {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
    }
  }
}

export async function loadManifest(options: PackLoaderOptions = {}): Promise<PackManifest> {
  if (memoryManifest && !options.forceRefresh) {
    return memoryManifest;
  }

  const cache = options.cache ?? getWebStorage().packCache;
  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
  const url = (options.resolveUrl ?? resolvePackUrl)('pack-index.json');
  const timeoutMs = options.timeoutMs ?? STARTUP_TIMEOUTS_MS.manifestFetch;

  try {
    const response = await fetchWithTimeout(fetchFn, url, timeoutMs);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} while fetching ${url}`);
    }
    const raw = await response.text();
    const manifest = decodeManifest(raw);
    memoryManifest = manifest;
    // Non-blocking background write so IndexedDB latency never stalls startup
    void cache.set(MANIFEST_CACHE_KEY, raw).catch(() => {});
    return manifest;
  } catch (networkErr) {
    const cachedRaw = await cache.get<string>(MANIFEST_CACHE_KEY);
    if (cachedRaw) {
      const manifest = decodeManifest(cachedRaw);
      memoryManifest = manifest;
      return manifest;
    }
    throw new Error(`无法加载题库清单 (${url}): ${(networkErr as Error).message}`);
  }
}

export async function loadTierPack(
  tier: DifficultyTier,
  manifestArg?: PackManifest,
  options: PackLoaderOptions = {},
): Promise<LoadedTierPack> {
  const manifest = manifestArg ?? (await loadManifest(options));
  const tierMeta = manifest.tiers[tier];
  const memKey = `${tier}:${tierMeta.sha256}`;

  if (!options.forceRefresh) {
    const memHit = memoryPacks.get(memKey);
    if (memHit) {
      return {
        tier,
        meta: tierMeta,
        entries: memHit,
        source: 'memory',
      };
    }
  }

  const cache = options.cache ?? getWebStorage().packCache;
  const storageKey = tierCacheKey(tier);

  if (!options.forceRefresh) {
    const cachedText = await cache.get<string>(storageKey);
    if (cachedText !== null) {
      const cachedHash = await sha256Hex(cachedText);
      if (cachedHash === tierMeta.sha256) {
        const entries = decodePack(cachedText);
        memoryPacks.set(memKey, entries);
        return {
          tier,
          meta: tierMeta,
          entries,
          source: 'cache',
        };
      }
      // SHA-256 mismatch -> invalidate stale/corrupted cache entry
      void cache.remove(storageKey).catch(() => {});
    }
  }

  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
  const url = (options.resolveUrl ?? resolvePackUrl)(tierMeta.file);
  const response = await fetchFn(url);
  if (!response.ok) {
    throw new Error(`无法加载题库分片 ${tierMeta.file}: HTTP ${response.status}`);
  }
  const rawText = await response.text();
  const actualHash = await sha256Hex(rawText);
  if (actualHash !== tierMeta.sha256) {
    throw new Error(
      `题库分片 ${tierMeta.file} 校验失败 (expected ${tierMeta.sha256.slice(0, 12)}…, got ${actualHash.slice(0, 12)}…)`,
    );
  }

  const entries = decodePack(rawText);
  // Non-blocking background persistence (sync in MemoryStorageAdapter, async in IndexedDB)
  void cache.set(storageKey, rawText).catch(() => {});
  memoryPacks.set(memKey, entries);

  return {
    tier,
    meta: tierMeta,
    entries,
    source: 'network',
  };
}

export interface LoadedDiagonalTierPack {
  readonly tier: DiagonalTier;
  readonly meta: DiagonalTierManifest;
  readonly entries: readonly PackEntry[];
  readonly source: 'memory' | 'cache' | 'network';
}

export async function loadDiagonalManifest(
  options: PackLoaderOptions = {},
): Promise<DiagonalManifest> {
  if (memoryDiagonalManifest && !options.forceRefresh) {
    return memoryDiagonalManifest;
  }

  const cache = options.cache ?? getWebStorage().packCache;
  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
  const url = (options.resolveUrl ?? resolvePackUrl)('diagonal-index.json');
  const timeoutMs = options.timeoutMs ?? STARTUP_TIMEOUTS_MS.manifestFetch;

  try {
    const response = await fetchWithTimeout(fetchFn, url, timeoutMs);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} while fetching ${url}`);
    }
    const raw = await response.text();
    const manifest = decodeDiagonalManifest(raw);
    memoryDiagonalManifest = manifest;
    void cache.set(DIAGONAL_MANIFEST_CACHE_KEY, raw).catch(() => {});
    return manifest;
  } catch (networkErr) {
    const cachedRaw = await cache.get<string>(DIAGONAL_MANIFEST_CACHE_KEY);
    if (cachedRaw) {
      const manifest = decodeDiagonalManifest(cachedRaw);
      memoryDiagonalManifest = manifest;
      return manifest;
    }
    throw new Error(`无法加载对角线题库清单 (${url}): ${(networkErr as Error).message}`);
  }
}

export async function loadDiagonalTierPack(
  tier: DiagonalTier,
  manifestArg?: DiagonalManifest,
  options: PackLoaderOptions = {},
): Promise<LoadedDiagonalTierPack> {
  const manifest = manifestArg ?? (await loadDiagonalManifest(options));
  const tierMeta = manifest.tiers[tier];
  const memKey = `diagonal:${tier}:${tierMeta.sha256}`;

  if (!options.forceRefresh) {
    const memHit = memoryPacks.get(memKey);
    if (memHit) {
      return {
        tier,
        meta: tierMeta,
        entries: memHit,
        source: 'memory',
      };
    }
  }

  const cache = options.cache ?? getWebStorage().packCache;
  const storageKey = diagonalTierCacheKey(tier);

  if (!options.forceRefresh) {
    const cachedText = await cache.get<string>(storageKey);
    if (cachedText !== null) {
      const cachedHash = await sha256Hex(cachedText);
      if (cachedHash === tierMeta.sha256) {
        const entries = decodePack(cachedText);
        memoryPacks.set(memKey, entries);
        return {
          tier,
          meta: tierMeta,
          entries,
          source: 'cache',
        };
      }
      void cache.remove(storageKey).catch(() => {});
    }
  }

  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
  const url = (options.resolveUrl ?? resolvePackUrl)(tierMeta.file);
  const response = await fetchFn(url);
  if (!response.ok) {
    throw new Error(`无法加载对角线题库分片 ${tierMeta.file}: HTTP ${response.status}`);
  }
  const rawText = await response.text();
  const actualHash = await sha256Hex(rawText);
  if (actualHash !== tierMeta.sha256) {
    throw new Error(
      `对角线题库分片 ${tierMeta.file} 校验失败 (expected ${tierMeta.sha256.slice(0, 12)}…, got ${actualHash.slice(0, 12)}…)`,
    );
  }

  const entries = decodePack(rawText);
  void cache.set(storageKey, rawText).catch(() => {});
  memoryPacks.set(memKey, entries);

  return {
    tier,
    meta: tierMeta,
    entries,
    source: 'network',
  };
}

export async function clearPackCache(cacheArg?: StorageAdapter): Promise<void> {
  resetMemoryPackCache();
  const cache = cacheArg ?? getWebStorage().packCache;
  await cache.remove(MANIFEST_CACHE_KEY);
  await cache.remove(DIAGONAL_MANIFEST_CACHE_KEY);
  for (const tier of DIFFICULTY_TIERS) {
    await cache.remove(tierCacheKey(tier));
  }
  for (const tier of DIAGONAL_TIERS) {
    await cache.remove(diagonalTierCacheKey(tier));
  }
}
