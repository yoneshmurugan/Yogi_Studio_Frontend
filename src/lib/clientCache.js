import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';

const CLIENT_CACHE_DIR = 'client-cache';
const CLIENT_PHOTOS_ROOT = 'client-photos';
const LRU_INDEX_PATH = `${CLIENT_PHOTOS_ROOT}/lru_index.json`;
const IDB_NAME = 'yogi-client-cache-v1';
const IDB_STORE = 'events';
const DOWNLOAD_CONCURRENCY = 3;
const LRU_PERSIST_DEBOUNCE_MS = 600;

export const MAX_CLIENT_CACHE_BYTES = Math.floor(1.5 * 1024 * 1024 * 1024); // ~1.5 GB

const memoryEventsCache = new Map();
const resolvedUriCache = new Map();
const eventFilesMap = new Map();
const eventScanPromises = new Map();
const queuedOrActiveKeys = new Set();
const downloadQueue = [];
const eventGenerationMap = new Map();

let cacheGeneration = 0;
let activeWorkers = 0;
let initPromise = null;
let lruPersistTimer = null;
let lruLockChain = Promise.resolve();
let lruIndex = { version: 1, totalBytes: 0, entries: {} };

function withLruLock(fn) {
  const next = lruLockChain.then(fn, fn);
  lruLockChain = next.catch(() => {});
  return next;
}

function getEventGen(safeEventId) {
  return eventGenerationMap.get(safeEventId) || 0;
}

function sanitizeSegment(value, fallback = 'default') {
  const cleaned = String(value || fallback).replace(/[^a-zA-Z0-9_-]/g, '_');
  return cleaned || fallback;
}

function normalizePhoneKey(phone) {
  const cleaned = String(phone || 'default').replace(/[^a-zA-Z0-9+_-]/g, '').trim();
  return cleaned || 'default';
}

function hashString64(input) {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  const str = String(input);
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + i) & 0xff;
    h2 = Math.imul(h2, 0x01000193);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${hex1}${hex2}`;
}

function getSafeExtension(url) {
  try {
    const cleanPath = String(url).split('?')[0].toLowerCase();
    if (cleanPath.endsWith('.png')) return '.png';
    if (cleanPath.endsWith('.webp')) return '.webp';
    if (cleanPath.endsWith('.jpeg')) return '.jpeg';
  } catch {
    // Fallback to .jpg
  }
  return '.jpg';
}

function hashPhotoFilename(url) {
  return `${hashString64(url)}${getSafeExtension(url)}`;
}

function makePhotoCacheKey(safeEventId, remoteUrl) {
  return `${safeEventId}::${remoteUrl}`;
}

function isCacheableRemoteUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://') && !trimmed.startsWith('http://')) {
    return false;
  }
  if (trimmed.startsWith('http://localhost') || trimmed.startsWith('https://localhost')) {
    return false;
  }
  return true;
}

function recomputeTotalBytes(entriesObj) {
  let sum = 0;
  for (const entry of Object.values(entriesObj || {})) {
    if (entry && typeof entry.size === 'number' && entry.size > 0) {
      sum += entry.size;
    }
  }
  return sum;
}

/**
 * Computes oldest-accessed LRU entries to evict so total cache size fits within maxBytes.
 */
export function computeLruEvictions(entriesObj, maxBytes = MAX_CLIENT_CACHE_BYTES) {
  const entries = Object.entries(entriesObj || {});
  let totalBytes = 0;
  for (const [, entry] of entries) {
    if (entry && typeof entry.size === 'number' && entry.size > 0) {
      totalBytes += entry.size;
    }
  }

  if (totalBytes <= maxBytes) {
    return { evictKeys: [], evictedEntries: [], remainingBytes: totalBytes };
  }

  entries.sort((a, b) => (a[1]?.lastAccessedAt || 0) - (b[1]?.lastAccessedAt || 0));

  const evictKeys = [];
  const evictedEntries = [];
  let remainingBytes = totalBytes;

  for (const [key, entry] of entries) {
    if (remainingBytes <= maxBytes) break;
    const size = entry && typeof entry.size === 'number' && entry.size > 0 ? entry.size : 0;
    evictKeys.push(key);
    evictedEntries.push(entry);
    remainingBytes = Math.max(0, remainingBytes - size);
  }

  return { evictKeys, evictedEntries, remainingBytes };
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to encode blob'));
    reader.readAsDataURL(blob);
  });
}

function openClientCacheDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGet(key) {
  const db = await openClientCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSet(key, value) {
  const db = await openClientCacheDb();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbClear() {
  const db = await openClientCacheDb();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Synchronously peeks in-memory cached customer events if already loaded in this session.
 */
export function peekCachedCustomerEvents(phone) {
  const phoneHash = hashString64(normalizePhoneKey(phone));
  return memoryEventsCache.has(phoneHash) ? memoryEventsCache.get(phoneHash) : undefined;
}

/**
 * Persists normalized customer events metadata off localStorage
 * (Directory.Data on native, IndexedDB on web) to support instant offline rendering.
 */
export async function saveCachedCustomerEvents(phone, events) {
  const normalizedEvents = Array.isArray(events) ? events : [];
  const phoneHash = hashString64(normalizePhoneKey(phone));
  const payload = {
    updatedAt: new Date().toISOString(),
    events: normalizedEvents,
  };

  memoryEventsCache.set(phoneHash, normalizedEvents);

  if (Capacitor.isNativePlatform()) {
    try {
      await Filesystem.mkdir({
        path: CLIENT_CACHE_DIR,
        directory: Directory.Data,
        recursive: true,
      }).catch(() => {});

      await Filesystem.writeFile({
        path: `${CLIENT_CACHE_DIR}/events_${phoneHash}.json`,
        data: JSON.stringify(payload),
        directory: Directory.Data,
        encoding: Encoding.UTF8,
        recursive: true,
      });
    } catch (err) {
      console.warn('Failed to persist customer events cache on native:', err);
    }
    return;
  }

  await idbSet(`events_${phoneHash}`, payload).catch(() => {});
}

/**
 * Loads cached customer events metadata from local storage (Directory.Data on native, IndexedDB on web).
 */
export async function loadCachedCustomerEvents(phone) {
  const phoneHash = hashString64(normalizePhoneKey(phone));
  if (memoryEventsCache.has(phoneHash)) {
    return memoryEventsCache.get(phoneHash);
  }

  try {
    if (Capacitor.isNativePlatform()) {
      const res = await Filesystem.readFile({
        path: `${CLIENT_CACHE_DIR}/events_${phoneHash}.json`,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
      const raw = typeof res?.data === 'string' ? res.data : '';
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const events = Array.isArray(parsed?.events)
        ? parsed.events
        : Array.isArray(parsed)
          ? parsed
          : null;
      if (events) memoryEventsCache.set(phoneHash, events);
      return events;
    }

    const stored = await idbGet(`events_${phoneHash}`);
    const events = Array.isArray(stored?.events)
      ? stored.events
      : Array.isArray(stored)
        ? stored
        : null;
    if (events) memoryEventsCache.set(phoneHash, events);
    return events;
  } catch {
    return null;
  }
}

async function writeLruIndexUnsafe() {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await Filesystem.mkdir({
      path: CLIENT_PHOTOS_ROOT,
      directory: Directory.Data,
      recursive: true,
    }).catch(() => {});

    lruIndex.totalBytes = recomputeTotalBytes(lruIndex.entries);
    await Filesystem.writeFile({
      path: LRU_INDEX_PATH,
      data: JSON.stringify(lruIndex),
      directory: Directory.Data,
      encoding: Encoding.UTF8,
      recursive: true,
    });
  } catch (err) {
    console.warn('Failed to persist photo LRU index:', err);
  }
}

function schedulePersistLruIndex() {
  if (!Capacitor.isNativePlatform()) return;
  if (lruPersistTimer) clearTimeout(lruPersistTimer);
  lruPersistTimer = setTimeout(() => {
    lruPersistTimer = null;
    withLruLock(() => writeLruIndexUnsafe());
  }, LRU_PERSIST_DEBOUNCE_MS);
}

async function enforceLruBudgetUnsafe() {
  const { evictKeys, remainingBytes } = computeLruEvictions(lruIndex.entries, MAX_CLIENT_CACHE_BYTES);
  if (evictKeys.length === 0) return;

  for (const key of evictKeys) {
    const entry = lruIndex.entries[key];
    delete lruIndex.entries[key];
    resolvedUriCache.delete(key);

    if (entry?.eventId && entry?.filename) {
      eventFilesMap.get(entry.eventId)?.delete(entry.filename);
    }

    if (entry?.path) {
      await Filesystem.deleteFile({
        path: entry.path,
        directory: Directory.Data,
      }).catch(() => {});
    }
  }

  lruIndex.totalBytes = remainingBytes;
  await writeLruIndexUnsafe();
}

function ensureInitialized() {
  if (!Capacitor.isNativePlatform()) {
    return Promise.resolve();
  }
  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    try {
      const res = await Filesystem.readFile({
        path: LRU_INDEX_PATH,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
      const parsed = typeof res?.data === 'string' && res.data ? JSON.parse(res.data) : null;
      if (parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object') {
        lruIndex = {
          version: 1,
          totalBytes: recomputeTotalBytes(parsed.entries),
          entries: { ...parsed.entries },
        };
      } else {
        lruIndex = { version: 1, totalBytes: 0, entries: {} };
      }
    } catch {
      lruIndex = { version: 1, totalBytes: 0, entries: {} };
    }

    if (lruIndex.totalBytes > MAX_CLIENT_CACHE_BYTES) {
      await withLruLock(() => enforceLruBudgetUnsafe());
    }
  })();

  return initPromise;
}

function ensureEventDirScanned(safeEventId) {
  if (!Capacitor.isNativePlatform()) {
    return Promise.resolve(new Map());
  }
  if (eventFilesMap.has(safeEventId)) {
    return Promise.resolve(eventFilesMap.get(safeEventId));
  }
  if (eventScanPromises.has(safeEventId)) {
    return eventScanPromises.get(safeEventId);
  }

  const dirPath = `${CLIENT_PHOTOS_ROOT}/${safeEventId}`;
  const scanPromise = Filesystem.readdir({
    path: dirPath,
    directory: Directory.Data,
  })
    .then((listing) => {
      const fileMap = new Map();
      for (const fileInfo of listing?.files || []) {
        if (fileInfo.type !== 'directory' && (fileInfo.size === undefined || fileInfo.size > 0)) {
          fileMap.set(fileInfo.name, {
            uri: fileInfo.uri || null,
            size: typeof fileInfo.size === 'number' ? fileInfo.size : 0,
          });
        }
      }
      eventFilesMap.set(safeEventId, fileMap);
      return fileMap;
    })
    .catch(() => {
      const empty = new Map();
      eventFilesMap.set(safeEventId, empty);
      return empty;
    })
    .finally(() => {
      eventScanPromises.delete(safeEventId);
    });

  eventScanPromises.set(safeEventId, scanPromise);
  return scanPromise;
}

/**
 * Synchronously checks in-memory resolved cache for an already-resolved local photo URI.
 */
export function peekCachedPhotoUri(eventId, remoteUrl) {
  if (!Capacitor.isNativePlatform() || !eventId || !isCacheableRemoteUrl(remoteUrl)) {
    return null;
  }
  const safeEventId = sanitizeSegment(eventId, 'event');
  const cacheKey = makePhotoCacheKey(safeEventId, remoteUrl);
  return resolvedUriCache.get(cacheKey) || null;
}

/**
 * Returns local Capacitor.convertFileSrc(...) URI if cached on native disk,
 * otherwise returns the original remoteUrl. Reads readdir / LRU index once per session/event.
 */
export async function getCachedPhotoUri(eventId, remoteUrl) {
  if (!remoteUrl) return '';
  if (!Capacitor.isNativePlatform() || !eventId || !isCacheableRemoteUrl(remoteUrl)) {
    return remoteUrl;
  }

  const safeEventId = sanitizeSegment(eventId, 'event');
  const cacheKey = makePhotoCacheKey(safeEventId, remoteUrl);

  const inMem = resolvedUriCache.get(cacheKey);
  if (inMem) {
    if (lruIndex.entries[cacheKey]) {
      lruIndex.entries[cacheKey].lastAccessedAt = Date.now();
      schedulePersistLruIndex();
    }
    return inMem;
  }

  await ensureInitialized();
  const fileMap = await ensureEventDirScanned(safeEventId);
  const filename = hashPhotoFilename(remoteUrl);
  const diskInfo = fileMap.get(filename);

  if (!diskInfo) {
    if (lruIndex.entries[cacheKey]) {
      delete lruIndex.entries[cacheKey];
      lruIndex.totalBytes = recomputeTotalBytes(lruIndex.entries);
      schedulePersistLruIndex();
    }
    return remoteUrl;
  }

  try {
    const filePath = `${CLIENT_PHOTOS_ROOT}/${safeEventId}/${filename}`;
    let uri = diskInfo.uri;
    if (!uri) {
      const uriRes = await Filesystem.getUri({
        path: filePath,
        directory: Directory.Data,
      });
      uri = uriRes?.uri;
      if (uri) diskInfo.uri = uri;
    }

    if (!uri) return remoteUrl;

    const converted = Capacitor.convertFileSrc(uri);
    resolvedUriCache.set(cacheKey, converted);

    const existing = lruIndex.entries[cacheKey];
    lruIndex.entries[cacheKey] = {
      eventId: safeEventId,
      path: filePath,
      filename,
      size: existing?.size || diskInfo.size || 0,
      lastAccessedAt: Date.now(),
    };
    lruIndex.totalBytes = recomputeTotalBytes(lruIndex.entries);
    schedulePersistLruIndex();

    return converted;
  } catch {
    return remoteUrl;
  }
}

async function cachePhotoTask(task) {
  const { safeEventId, remoteUrl, cacheKey, filename } = task;
  const startCacheGen = cacheGeneration;
  const startEventGen = getEventGen(safeEventId);

  try {
    await ensureInitialized();
    const fileMap = await ensureEventDirScanned(safeEventId);

    if (startCacheGen !== cacheGeneration || startEventGen !== getEventGen(safeEventId)) {
      return;
    }

    if (resolvedUriCache.has(cacheKey) || fileMap.has(filename)) {
      if (lruIndex.entries[cacheKey]) {
        lruIndex.entries[cacheKey].lastAccessedAt = Date.now();
        schedulePersistLruIndex();
      }
      return;
    }

    const res = await fetch(remoteUrl);
    if (!res.ok) return;

    const blob = await res.blob();
    if (!blob || blob.size === 0) return;
    if (blob.type && !blob.type.startsWith('image/')) return;

    const base64Data = await blobToBase64(blob);
    if (!base64Data) return;

    if (startCacheGen !== cacheGeneration || startEventGen !== getEventGen(safeEventId)) {
      return;
    }

    const filePath = `${CLIENT_PHOTOS_ROOT}/${safeEventId}/${filename}`;
    const writeRes = await Filesystem.writeFile({
      path: filePath,
      data: base64Data,
      directory: Directory.Data,
      recursive: true,
    });

    if (startCacheGen !== cacheGeneration || startEventGen !== getEventGen(safeEventId)) {
      await Filesystem.deleteFile({ path: filePath, directory: Directory.Data }).catch(() => {});
      return;
    }

    let uri = writeRes?.uri;
    if (!uri) {
      const uriRes = await Filesystem.getUri({
        path: filePath,
        directory: Directory.Data,
      }).catch(() => null);
      uri = uriRes?.uri;
    }

    fileMap.set(filename, { uri: uri || null, size: blob.size });
    if (uri) {
      resolvedUriCache.set(cacheKey, Capacitor.convertFileSrc(uri));
    }

    await withLruLock(async () => {
      if (startCacheGen !== cacheGeneration || startEventGen !== getEventGen(safeEventId)) {
        return;
      }
      lruIndex.entries[cacheKey] = {
        eventId: safeEventId,
        path: filePath,
        filename,
        size: blob.size,
        lastAccessedAt: Date.now(),
      };
      lruIndex.totalBytes = recomputeTotalBytes(lruIndex.entries);
      if (lruIndex.totalBytes > MAX_CLIENT_CACHE_BYTES) {
        await enforceLruBudgetUnsafe();
      } else {
        schedulePersistLruIndex();
      }
    });
  } catch (err) {
    console.warn('Failed to background-cache client photo:', err);
  }
}

function pumpDownloadQueue() {
  while (activeWorkers < DOWNLOAD_CONCURRENCY && downloadQueue.length > 0) {
    const task = downloadQueue.shift();
    if (!task) continue;
    activeWorkers += 1;
    cachePhotoTask(task)
      .finally(() => {
        queuedOrActiveKeys.delete(task.cacheKey);
        activeWorkers -= 1;
        pumpDownloadQueue();
      });
  }
}

/**
 * Enqueues a remote photo for background disk caching on native mobile
 * with deduplication, max concurrency 3, and ~1.5 GB LRU eviction.
 */
export function queueCachePhoto(eventId, remoteUrl) {
  if (!Capacitor.isNativePlatform() || !eventId || !isCacheableRemoteUrl(remoteUrl)) {
    return;
  }

  const safeEventId = sanitizeSegment(eventId, 'event');
  const cacheKey = makePhotoCacheKey(safeEventId, remoteUrl);
  const filename = hashPhotoFilename(remoteUrl);

  if (resolvedUriCache.has(cacheKey) || eventFilesMap.get(safeEventId)?.has(filename)) {
    if (lruIndex.entries[cacheKey]) {
      lruIndex.entries[cacheKey].lastAccessedAt = Date.now();
      schedulePersistLruIndex();
    }
    return;
  }

  if (queuedOrActiveKeys.has(cacheKey)) {
    return;
  }

  queuedOrActiveKeys.add(cacheKey);
  downloadQueue.push({ safeEventId, remoteUrl, cacheKey, filename });
  pumpDownloadQueue();
}

/**
 * Removes all cached disk photos and LRU index records for a completed/downloaded event.
 */
export async function purgeEventPhotoCache(eventId) {
  if (!eventId) return;
  const safeEventId = sanitizeSegment(eventId, 'event');
  eventGenerationMap.set(safeEventId, getEventGen(safeEventId) + 1);

  for (let i = downloadQueue.length - 1; i >= 0; i--) {
    if (downloadQueue[i].safeEventId === safeEventId) {
      queuedOrActiveKeys.delete(downloadQueue[i].cacheKey);
      downloadQueue.splice(i, 1);
    }
  }

  const keyPrefix = `${safeEventId}::`;
  for (const key of Array.from(resolvedUriCache.keys())) {
    if (key.startsWith(keyPrefix)) resolvedUriCache.delete(key);
  }
  eventFilesMap.delete(safeEventId);
  eventScanPromises.delete(safeEventId);

  if (!Capacitor.isNativePlatform()) return;

  await ensureInitialized();
  await withLruLock(async () => {
    for (const [key, entry] of Object.entries(lruIndex.entries)) {
      if (entry?.eventId === safeEventId || key.startsWith(keyPrefix)) {
        delete lruIndex.entries[key];
      }
    }
    lruIndex.totalBytes = recomputeTotalBytes(lruIndex.entries);

    await Filesystem.rmdir({
      path: `${CLIENT_PHOTOS_ROOT}/${safeEventId}`,
      directory: Directory.Data,
      recursive: true,
    }).catch(() => {});

    await writeLruIndexUnsafe();
  });
}

/**
 * Clears all client metadata and disk photo caches (invoked on Sign Out / Delete Account).
 */
export async function clearClientCache() {
  cacheGeneration += 1;
  if (lruPersistTimer) {
    clearTimeout(lruPersistTimer);
    lruPersistTimer = null;
  }

  downloadQueue.length = 0;
  queuedOrActiveKeys.clear();
  resolvedUriCache.clear();
  eventFilesMap.clear();
  eventScanPromises.clear();
  eventGenerationMap.clear();
  memoryEventsCache.clear();
  initPromise = null;
  lruIndex = { version: 1, totalBytes: 0, entries: {} };

  if (Capacitor.isNativePlatform()) {
    await withLruLock(async () => {
      await Promise.all([
        Filesystem.rmdir({
          path: CLIENT_CACHE_DIR,
          directory: Directory.Data,
          recursive: true,
        }).catch(() => {}),
        Filesystem.rmdir({
          path: CLIENT_PHOTOS_ROOT,
          directory: Directory.Data,
          recursive: true,
        }).catch(() => {}),
      ]);
    });
    return;
  }

  await idbClear().catch(() => {});
}

/**
 * React hook resolving a remote image URL to its local cached URI on native when available,
 * falling back seamlessly to remoteUrl without blocking render or causing layout shift.
 */
export function useCachedImageSrc(eventId, remoteUrl) {
  const safeEventId = eventId ? sanitizeSegment(eventId, 'event') : '';
  const cacheKey = safeEventId && remoteUrl ? makePhotoCacheKey(safeEventId, remoteUrl) : '';
  const [resolved, setResolved] = useState({ key: '', uri: '' });

  const peeked = cacheKey ? peekCachedPhotoUri(eventId, remoteUrl) : null;

  useEffect(() => {
    if (!Capacitor.isNativePlatform() || !eventId || !remoteUrl || !cacheKey) return;
    if (peekCachedPhotoUri(eventId, remoteUrl)) return;

    let active = true;
    getCachedPhotoUri(eventId, remoteUrl)
      .then((uri) => {
        if (active && uri && uri !== remoteUrl) {
          setResolved({ key: cacheKey, uri });
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [eventId, remoteUrl, cacheKey]);

  if (!remoteUrl) return '';
  if (!Capacitor.isNativePlatform() || !eventId) return remoteUrl;
  const asyncMatch = resolved.key === cacheKey ? resolved.uri : null;
  return peeked || asyncMatch || remoteUrl;
}
