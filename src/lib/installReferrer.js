import { Capacitor, registerPlugin } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

const InstallReferrer = registerPlugin('InstallReferrer');

const DEFERRED_CLAIM_KEY = 'yogi_deferred_link_claimed_v1';
const API_BASE = (import.meta.env?.VITE_API_BASE_URL || 'https://api.yogidigitalstudio.in/api/v1').replace(/\/+$/, '');
const ALLOWED_WEB_HOSTS = new Set(['www.yogidigitalstudio.in', 'yogidigitalstudio.in']);
const ALLOWED_SCHEMES = new Set(['https:', 'http:', 'com.yogistudio.app:']);

/**
 * Validates and normalizes an internal React Router path (only safe relative paths).
 */
export function normalizeInternalRoute(rawRoute) {
  if (!rawRoute || typeof rawRoute !== 'string') return null;
  let trimmed = rawRoute.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('com.yogistudio.app://')) {
    return parseDeepLinkToRoute(trimmed);
  }

  if (!trimmed.startsWith('/')) {
    trimmed = `/${trimmed}`;
  }
  if (trimmed.startsWith('//')) return null;
  return trimmed;
}

/**
 * Parses a Universal Link, App Link, or custom-scheme URL into an internal router path.
 */
export function parseDeepLinkToRoute(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_SCHEMES.has(parsed.protocol)) return null;

    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      if (!ALLOWED_WEB_HOSTS.has(parsed.hostname.toLowerCase())) return null;
      const route = `${parsed.pathname || '/'}${parsed.search || ''}${parsed.hash || ''}`;
      return route.startsWith('//') ? null : route;
    }

    // Custom scheme: com.yogistudio.app://ai-search?eventId=... or com.yogistudio.app:///ai-search?...
    const explicitRoute = parsed.searchParams.get('route');
    if (explicitRoute) {
      return normalizeInternalRoute(explicitRoute);
    }

    const hostPart = parsed.hostname ? `/${parsed.hostname}` : '';
    const pathPart = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
    const combinedPath = `${hostPart}${pathPart}` || '/';

    if (combinedPath === '/open' && parsed.searchParams.get('eventId')) {
      return `/ai-search?eventId=${encodeURIComponent(parsed.searchParams.get('eventId'))}`;
    }

    const route = `${combinedPath}${parsed.search || ''}${parsed.hash || ''}`;
    return route.startsWith('//') ? null : route;
  } catch {
    return null;
  }
}

/**
 * Parses a Google Play Install Referrer string into an internal route if present.
 */
export function parsePlayReferrerToRoute(referrer) {
  if (!referrer || typeof referrer !== 'string') return null;
  let candidate = referrer.trim();
  if (!candidate || candidate.includes('utm_medium=organic')) return null;

  if (!candidate.includes('=') && candidate.includes('%')) {
    try {
      candidate = decodeURIComponent(candidate);
    } catch {
      // Keep original string if malformed percent encoding
    }
  }

  if (candidate.startsWith('/')) {
    return normalizeInternalRoute(candidate);
  }

  const params = new URLSearchParams(candidate);
  const routeParam = params.get('route');
  if (routeParam) {
    return normalizeInternalRoute(routeParam);
  }

  const eventId = params.get('eventId');
  if (eventId) {
    return `/ai-search?eventId=${encodeURIComponent(eventId)}`;
  }

  return null;
}

/**
 * Marks the one-time deferred-link check as completed for this install.
 */
export async function markDeferredLinkClaimed() {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await Preferences.set({ key: DEFERRED_CLAIM_KEY, value: 'true' });
  } catch {
    // Non-fatal
  }
}

/**
 * Claims a one-time deferred deep link on first native launch via Android Play Install Referrer
 * or the backend probabilistic deferred-link claim endpoint (iOS & fallback).
 */
export async function claimDeferredDeepLink() {
  if (!Capacitor.isNativePlatform()) {
    return { route: null };
  }

  try {
    const existing = await Preferences.get({ key: DEFERRED_CLAIM_KEY });
    if (existing?.value === 'true') {
      return { route: null };
    }
  } catch {
    return { route: null };
  }

  const platform = Capacitor.getPlatform();
  let matchedRoute = null;

  try {
    if (platform === 'android') {
      try {
        const res = await InstallReferrer.getReferrer();
        const routeFromReferrer = parsePlayReferrerToRoute(res?.referrer);
        if (routeFromReferrer) {
          matchedRoute = routeFromReferrer;
        }
      } catch {
        // Fallback to server claim below
      }
    }

    if (!matchedRoute) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4500);
      try {
        const response = await fetch(`${API_BASE}/public/deferred-link/claim`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            platform,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
            screenWidth: window.screen?.width || 0,
            screenHeight: window.screen?.height || 0,
          }),
        });
        if (response.ok) {
          const data = await response.json().catch(() => null);
          if (data?.found && data?.route) {
            matchedRoute = normalizeInternalRoute(data.route);
          } else if (data?.found && data?.eventId) {
            matchedRoute = `/ai-search?eventId=${encodeURIComponent(data.eventId)}`;
          }
        }
      } catch {
        // Ignore network errors on offline first launch
      } finally {
        clearTimeout(timer);
      }
    }
  } finally {
    await markDeferredLinkClaimed();
  }

  return { route: matchedRoute };
}
