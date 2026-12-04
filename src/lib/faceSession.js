import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { unsubscribeAiEvent } from './apiAi';

export const ACTIVE_AI_SESSION_KEY = 'yogi_active_ai_session_v1';
const WEB_CACHE_NAME = 'yogi-ai-photos-v1';
const NATIVE_CACHE_ROOT = 'ai-cache';
const CACHE_CONCURRENCY = 4;

// Tracks active web ObjectURLs keyed by canonical remote HTTPS URL so they can
// be reused across renders and revoked cleanly on removal/reset.
const activeObjectUrls = new Map();

function sanitizeEventSegment(eventId) {
  return String(eventId || 'event').replace(/[^a-zA-Z0-9_-]/g, '_');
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

function hashPhotoUrl(url) {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  const input = String(url);
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + i) & 0xff;
    h2 = Math.imul(h2, 0x01000193);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${hex1}${hex2}${getSafeExtension(input)}`;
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

async function runWithConcurrency(items, worker, limit = CACHE_CONCURRENCY) {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    while (queue.length > 0) {
      const item = queue.shift();
      if (item !== undefined) {
        await worker(item);
      }
    }
  });
  await Promise.all(workers);
}

/**
 * Persists the single active per-event AI face session.
 */
export async function saveActiveSession(session) {
  if (!session || !session.eventId) {
    throw new Error('Cannot save active AI session without eventId.');
  }

  const normalized = {
    eventId: String(session.eventId).trim(),
    descriptor: Array.isArray(session.descriptor) ? Array.from(session.descriptor) : [],
    matchedUrls: Array.from(new Set((session.matchedUrls || []).filter(Boolean))),
    newUrls: Array.from(new Set((session.newUrls || []).filter(Boolean))),
    hasShownAll: Boolean(session.hasShownAll),
    allEventUrls: Array.from(new Set((session.allEventUrls || []).filter(Boolean))),
    downloadedUrls: Array.from(new Set((session.downloadedUrls || []).filter(Boolean))),
    lastCheckedAt: session.lastCheckedAt || null,
    updatedAt: session.updatedAt || new Date().toISOString(),
    pushToken: session.pushToken || null,
  };

  const serialized = JSON.stringify(normalized);
  if (Capacitor.isNativePlatform()) {
    await Preferences.set({ key: ACTIVE_AI_SESSION_KEY, value: serialized });
  } else {
    localStorage.setItem(ACTIVE_AI_SESSION_KEY, serialized);
  }

  return normalized;
}

/**
 * Loads the single active per-event AI face session if one exists.
 */
export async function loadActiveSession() {
  try {
    let raw = null;
    if (Capacitor.isNativePlatform()) {
      const res = await Preferences.get({ key: ACTIVE_AI_SESSION_KEY });
      raw = res?.value ?? null;
    } else {
      raw = localStorage.getItem(ACTIVE_AI_SESSION_KEY);
    }

    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.eventId) {
      return null;
    }

    return {
      eventId: String(parsed.eventId).trim(),
      descriptor: Array.isArray(parsed.descriptor) ? parsed.descriptor : [],
      matchedUrls: Array.isArray(parsed.matchedUrls) ? parsed.matchedUrls.filter(Boolean) : [],
      newUrls: Array.isArray(parsed.newUrls) ? parsed.newUrls.filter(Boolean) : [],
      hasShownAll: Boolean(parsed.hasShownAll),
      allEventUrls: Array.isArray(parsed.allEventUrls)
        ? Array.from(new Set(parsed.allEventUrls.filter(Boolean)))
        : [],
      downloadedUrls: Array.isArray(parsed.downloadedUrls)
        ? Array.from(new Set(parsed.downloadedUrls.filter(Boolean)))
        : [],
      lastCheckedAt: parsed.lastCheckedAt || null,
      updatedAt: parsed.updatedAt || null,
      pushToken: parsed.pushToken || null,
    };
  } catch (err) {
    console.warn('Failed to load active AI session:', err);
    return null;
  }
}

/**
 * Merges newly downloaded canonical photo URLs into the active session's downloadedUrls
 * and persists the updated session.
 */
export async function markPhotosDownloaded(urls, fallbackEventId = null) {
  const incoming = (Array.isArray(urls) ? urls : [urls]).filter(
    (u) => typeof u === 'string' && u.trim().length > 0
  );
  if (incoming.length === 0) {
    return loadActiveSession();
  }

  const existing = await loadActiveSession();
  if (!existing && !fallbackEventId) {
    return null;
  }

  const baseSession = existing || { eventId: String(fallbackEventId).trim() };
  const mergedDownloaded = Array.from(
    new Set([...(baseSession.downloadedUrls || []), ...incoming])
  );

  return saveActiveSession({
    ...baseSession,
    downloadedUrls: mergedDownloaded,
    updatedAt: new Date().toISOString(),
  });
}

/**
 * Downloads and stores matched photo blobs off-heap (Filesystem on native, Cache Storage on web)
 * so reopening the gallery does not re-download images from Firebase Storage.
 */
export async function cacheMatchedPhotos(eventId, urls) {
  const uniqueUrls = Array.from(new Set((urls || []).filter(Boolean)));
  if (!eventId || uniqueUrls.length === 0) return;

  if (Capacitor.isNativePlatform()) {
    const safeId = sanitizeEventSegment(eventId);
    const dirPath = `${NATIVE_CACHE_ROOT}/${safeId}`;
    await Filesystem.mkdir({
      path: dirPath,
      directory: Directory.Data,
      recursive: true,
    }).catch(() => {});

    const existingListing = await Filesystem.readdir({
      path: dirPath,
      directory: Directory.Data,
    }).catch(() => ({ files: [] }));

    const cachedFiles = new Set(
      (existingListing.files || [])
        .filter((f) => f.type !== 'directory' && (f.size === undefined || f.size > 0))
        .map((f) => f.name)
    );

    await runWithConcurrency(uniqueUrls, async (url) => {
      const filename = hashPhotoUrl(url);
      if (cachedFiles.has(filename)) return;

      try {
        const res = await fetch(url);
        if (!res.ok) return;
        const blob = await res.blob();
        if (!blob || blob.size === 0) return;
        const base64Data = await blobToBase64(blob);
        if (!base64Data) return;

        await Filesystem.writeFile({
          path: `${dirPath}/${filename}`,
          data: base64Data,
          directory: Directory.Data,
          recursive: true,
        });
      } catch (err) {
        console.warn('Failed to cache photo natively:', err);
      }
    });
    return;
  }

  if (typeof caches === 'undefined') return;

  try {
    const cache = await caches.open(WEB_CACHE_NAME);
    await runWithConcurrency(uniqueUrls, async (url) => {
      try {
        const existing = await cache.match(url);
        if (existing) return;

        const res = await fetch(url, { mode: 'cors' });
        if (!res.ok) return;
        await cache.put(url, res);
      } catch (err) {
        console.warn('Failed to cache photo in Cache Storage:', err);
      }
    });
  } catch (err) {
    console.warn('Cache Storage unavailable:', err);
  }
}

/**
 * Resolves local cached URIs / ObjectURLs for matched photo URLs,
 * falling back to the original HTTPS URL when a photo is not cached yet.
 */
export async function resolveCachedPhotoUrls(eventId, urls) {
  const uniqueUrls = Array.from(new Set((urls || []).filter(Boolean)));
  const resolvedMap = {};
  if (uniqueUrls.length === 0) return resolvedMap;

  if (!eventId) {
    for (const url of uniqueUrls) resolvedMap[url] = url;
    return resolvedMap;
  }

  if (Capacitor.isNativePlatform()) {
    const safeId = sanitizeEventSegment(eventId);
    const dirPath = `${NATIVE_CACHE_ROOT}/${safeId}`;
    const listing = await Filesystem.readdir({
      path: dirPath,
      directory: Directory.Data,
    }).catch(() => ({ files: [] }));

    const fileMap = new Map();
    for (const fileInfo of listing.files || []) {
      if (fileInfo.type !== 'directory' && (fileInfo.size === undefined || fileInfo.size > 0)) {
        fileMap.set(fileInfo.name, fileInfo.uri || null);
      }
    }

    for (const url of uniqueUrls) {
      const filename = hashPhotoUrl(url);
      if (!fileMap.has(filename)) {
        resolvedMap[url] = url;
        continue;
      }

      try {
        let uri = fileMap.get(filename);
        if (!uri) {
          const uriResult = await Filesystem.getUri({
            path: `${dirPath}/${filename}`,
            directory: Directory.Data,
          });
          uri = uriResult?.uri;
        }
        resolvedMap[url] = uri ? Capacitor.convertFileSrc(uri) : url;
      } catch {
        resolvedMap[url] = url;
      }
    }

    return resolvedMap;
  }

  if (typeof caches === 'undefined') {
    for (const url of uniqueUrls) resolvedMap[url] = url;
    return resolvedMap;
  }

  try {
    const cache = await caches.open(WEB_CACHE_NAME);
    for (const url of uniqueUrls) {
      if (activeObjectUrls.has(url)) {
        resolvedMap[url] = activeObjectUrls.get(url);
        continue;
      }

      try {
        const matched = await cache.match(url);
        if (!matched) {
          resolvedMap[url] = url;
          continue;
        }
        const blob = await matched.blob();
        if (!blob || blob.size === 0) {
          resolvedMap[url] = url;
          continue;
        }
        const objectUrl = URL.createObjectURL(blob);
        activeObjectUrls.set(url, objectUrl);
        resolvedMap[url] = objectUrl;
      } catch {
        resolvedMap[url] = url;
      }
    }
  } catch {
    for (const url of uniqueUrls) {
      if (!resolvedMap[url]) resolvedMap[url] = url;
    }
  }

  return resolvedMap;
}

/**
 * Removes a single photo from local cache and revokes its ObjectURL if allocated.
 */
export async function removeCachedPhoto(eventId, url) {
  if (!url) return;

  if (activeObjectUrls.has(url)) {
    try {
      URL.revokeObjectURL(activeObjectUrls.get(url));
    } catch {
      // Ignore revoke errors
    }
    activeObjectUrls.delete(url);
  }

  if (Capacitor.isNativePlatform()) {
    if (!eventId) return;
    const safeId = sanitizeEventSegment(eventId);
    const filename = hashPhotoUrl(url);
    await Filesystem.deleteFile({
      path: `${NATIVE_CACHE_ROOT}/${safeId}/${filename}`,
      directory: Directory.Data,
    }).catch(() => {});
    return;
  }

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(WEB_CACHE_NAME);
      await cache.delete(url);
    } catch {
      // Ignore Cache Storage delete errors
    }
  }
}

/**
 * Revokes all in-memory ObjectURLs created for web Cache Storage images.
 */
export function revokeCachedObjectUrls() {
  for (const objectUrl of activeObjectUrls.values()) {
    try {
      URL.revokeObjectURL(objectUrl);
    } catch {
      // Ignore revoke errors
    }
  }
  activeObjectUrls.clear();
}

/**
 * Deletes the saved active face vector/session, purges cached image files/cache,
 * and unsubscribes any stored push token for that event.
 */
export async function clearActiveSession() {
  const existing = await loadActiveSession();

  if (existing?.pushToken && existing?.eventId) {
    await unsubscribeAiEvent(existing.eventId, existing.pushToken).catch((err) => {
      console.warn('Failed to unsubscribe push during clearActiveSession:', err);
    });
  }

  if (Capacitor.isNativePlatform()) {
    await Preferences.remove({ key: ACTIVE_AI_SESSION_KEY }).catch(() => {});
    await Filesystem.rmdir({
      path: NATIVE_CACHE_ROOT,
      directory: Directory.Data,
      recursive: true,
    }).catch(() => {});
  }

  try {
    localStorage.removeItem(ACTIVE_AI_SESSION_KEY);
  } catch {
    // Ignore storage access errors
  }

  revokeCachedObjectUrls();

  if (!Capacitor.isNativePlatform() && typeof caches !== 'undefined') {
    await caches.delete(WEB_CACHE_NAME).catch(() => {});
  }

  return true;
}
