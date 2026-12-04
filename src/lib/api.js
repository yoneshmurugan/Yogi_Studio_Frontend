// src/lib/api.js
import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { FirebaseMessaging } from '@capacitor-firebase/messaging';
import { auth } from './firebase';
import { clearClientCache } from './clientCache';

export const CUSTOMER_TOKEN_KEY = 'studio_session_token';
export const ADMIN_TOKEN_KEY = 'adminToken';
export const ADMIN_AUTH_KEY = 'adminAuth';
const PUSH_PROMPTED_KEY = 'yogi_push_prompted_v1';
const REFRESH_THRESHOLD_DAYS = 7;

let refreshCustomerInFlight = null;
let pushRegisterInFlight = null;
let lastRegisteredCustomerPushKey = null;

/**
 * Decodes a JWT payload object safely without throwing.
 */
const decodeJwtPayload = (token) => {
  if (!token || typeof token !== 'string') return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
};

/**
 * Decodes a JWT payload and checks if it is malformed or expired.
 * Applies a 30s clock-skew buffer before expiry.
 */
export const isJwtExpired = (token) => {
  const payload = decodeJwtPayload(token);
  if (!payload || typeof payload?.exp !== 'number') return true;
  return payload.exp * 1000 <= Date.now() + 30000;
};

/**
 * Extracts customer phone number from a valid JWT payload.
 */
export const getCustomerPhoneFromToken = (token) => {
  const payload = decodeJwtPayload(token);
  return payload?.phone ? String(payload.phone) : '';
};

/**
 * Returns the age in days of a customer JWT based on its iat claim, or null if unavailable.
 */
export const getCustomerTokenAgeDays = (token) => {
  const payload = decodeJwtPayload(token);
  if (!payload || typeof payload.iat !== 'number') return null;
  const ageMs = Math.max(0, Date.now() - payload.iat * 1000);
  return ageMs / (1000 * 60 * 60 * 24);
};

/**
 * Persists a customer session JWT into both localStorage and @capacitor/preferences.
 */
export const persistCustomerToken = async (token) => {
  if (!token || typeof token !== 'string') return;
  try {
    localStorage.setItem(CUSTOMER_TOKEN_KEY, token);
  } catch {
    // Ignore storage errors in restricted environments
  }
  await Preferences.set({ key: CUSTOMER_TOKEN_KEY, value: token }).catch(() => {});
};

/**
 * Persists an admin Firebase ID token & auth flag into both localStorage and @capacitor/preferences.
 */
export const persistAdminSession = async (token) => {
  if (!token || typeof token !== 'string') return;
  try {
    localStorage.setItem(ADMIN_TOKEN_KEY, token);
    localStorage.setItem(ADMIN_AUTH_KEY, 'true');
  } catch {
    // Ignore storage errors in restricted environments
  }
  await Promise.all([
    Preferences.set({ key: ADMIN_TOKEN_KEY, value: token }).catch(() => {}),
    Preferences.set({ key: ADMIN_AUTH_KEY, value: 'true' }).catch(() => {}),
  ]);
};

/**
 * Restores auth keys from @capacitor/preferences into localStorage on native launch
 * when WKWebView / WebView localStorage was evicted, ignoring expired customer JWTs only.
 */
export const hydrateAuthStorageFromPreferences = async () => {
  if (!Capacitor.isNativePlatform()) return;

  try {
    const [custPref, adminTokenPref, adminAuthPref] = await Promise.all([
      Preferences.get({ key: CUSTOMER_TOKEN_KEY }).catch(() => ({ value: null })),
      Preferences.get({ key: ADMIN_TOKEN_KEY }).catch(() => ({ value: null })),
      Preferences.get({ key: ADMIN_AUTH_KEY }).catch(() => ({ value: null })),
    ]);

    const lsCustomerToken = localStorage.getItem(CUSTOMER_TOKEN_KEY);
    const prefCustomerToken = custPref?.value || null;

    if (lsCustomerToken && !isJwtExpired(lsCustomerToken)) {
      if (prefCustomerToken !== lsCustomerToken) {
        await Preferences.set({ key: CUSTOMER_TOKEN_KEY, value: lsCustomerToken }).catch(() => {});
      }
    } else {
      if (lsCustomerToken && isJwtExpired(lsCustomerToken)) {
        localStorage.removeItem(CUSTOMER_TOKEN_KEY);
      }
      if (prefCustomerToken) {
        if (!isJwtExpired(prefCustomerToken)) {
          localStorage.setItem(CUSTOMER_TOKEN_KEY, prefCustomerToken);
        } else {
          await Preferences.remove({ key: CUSTOMER_TOKEN_KEY }).catch(() => {});
        }
      }
    }

    const lsAdminToken = localStorage.getItem(ADMIN_TOKEN_KEY);
    const lsAdminAuth = localStorage.getItem(ADMIN_AUTH_KEY);
    const prefAdminToken = adminTokenPref?.value || null;
    const prefAdminAuth = adminAuthPref?.value || null;

    if (lsAdminAuth === 'true' && lsAdminToken) {
      if (prefAdminToken !== lsAdminToken || prefAdminAuth !== 'true') {
        await Promise.all([
          Preferences.set({ key: ADMIN_TOKEN_KEY, value: lsAdminToken }).catch(() => {}),
          Preferences.set({ key: ADMIN_AUTH_KEY, value: 'true' }).catch(() => {}),
        ]);
      }
    } else if (prefAdminAuth === 'true' && prefAdminToken) {
      localStorage.setItem(ADMIN_TOKEN_KEY, prefAdminToken);
      localStorage.setItem(ADMIN_AUTH_KEY, 'true');
    }
  } catch (err) {
    console.warn('Failed to hydrate auth storage from Preferences:', err);
  }
};

/**
 * Returns a non-expired customer session token from localStorage, or clears and returns null.
 */
export const getValidCustomerToken = () => {
  const token = localStorage.getItem(CUSTOMER_TOKEN_KEY);
  if (!token) return null;
  if (isJwtExpired(token)) {
    localStorage.removeItem(CUSTOMER_TOKEN_KEY);
    Preferences.remove({ key: CUSTOMER_TOKEN_KEY }).catch(() => {});
    return null;
  }
  return token;
};

/**
 * Clears stored customer auth state from localStorage, Preferences, optional React Query cache, and clientCache.
 */
export const clearCustomerSession = async (
  queryClient,
  { clearCache = true, preserveRedirectUrl = false } = {}
) => {
  lastRegisteredCustomerPushKey = null;
  let previousToken = null;
  try {
    previousToken = localStorage.getItem(CUSTOMER_TOKEN_KEY);
    localStorage.removeItem(CUSTOMER_TOKEN_KEY);
    if (!preserveRedirectUrl) {
      sessionStorage.removeItem('redirectUrl');
    }
  } catch {
    // Ignore storage access errors
  }
  if (queryClient) queryClient.clear();

  if (
    clearCache &&
    !preserveRedirectUrl &&
    Capacitor.isNativePlatform() &&
    previousToken &&
    !isJwtExpired(previousToken)
  ) {
    FirebaseMessaging.checkPermissions()
      .then((perm) => (perm?.receive === 'granted' ? FirebaseMessaging.getToken() : null))
      .then((res) => {
        if (!res?.token) return null;
        return customerFetch(
          '/customer/push/unregister',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ deviceToken: res.token }),
          },
          previousToken
        );
      })
      .catch(() => {});
  }

  const tasks = [Preferences.remove({ key: CUSTOMER_TOKEN_KEY }).catch(() => {})];
  if (clearCache) {
    tasks.push(clearClientCache().catch(() => {}));
  }
  await Promise.all(tasks);
};

/**
 * Performs an authenticated customer API request and parses JSON safely.
 * Tags 401 responses with err.status = 401 for uniform session-expiry handling.
 */
export const customerFetch = async (path, options = {}, explicitToken = null) => {
  const token = explicitToken ?? localStorage.getItem(CUSTOMER_TOKEN_KEY);
  const headers = {
    ...options.headers,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const url = `${import.meta.env.VITE_API_BASE_URL}${path}`;
  const res = await fetch(url, { ...options, headers });

  if (res.status === 401) {
    const err = new Error('Your session has expired. Please sign in again.');
    err.status = 401;
    throw err;
  }

  let data;
  try {
    data = await res.json();
  } catch {
    throw new Error('Failed to parse server response');
  }

  if (!res.ok) {
    const err = new Error(data.error || 'Request failed');
    err.status = res.status;
    throw err;
  }

  return data;
};

/**
 * Clears stored admin auth state from localStorage, sessionStorage, and Preferences.
 */
export const clearAdminSession = async () => {
  try {
    localStorage.removeItem(ADMIN_TOKEN_KEY);
    localStorage.removeItem(ADMIN_AUTH_KEY);
    sessionStorage.removeItem(ADMIN_TOKEN_KEY);
    sessionStorage.removeItem(ADMIN_AUTH_KEY);
  } catch {
    // Ignore storage access errors
  }
  await Promise.all([
    Preferences.remove({ key: ADMIN_TOKEN_KEY }).catch(() => {}),
    Preferences.remove({ key: ADMIN_AUTH_KEY }).catch(() => {}),
  ]);
};

/**
 * Fetches a fresh Firebase ID token for the currently signed-in admin user
 * using Capacitor native Firebase Auth on iOS/Android or the Web SDK in browsers.
 */
export const refreshAdminToken = async (forceRefresh = false) => {
  if (Capacitor.isNativePlatform()) {
    try {
      const current = await FirebaseAuthentication.getCurrentUser();
      if (current?.user) {
        const res = await FirebaseAuthentication.getIdToken({ forceRefresh });
        if (res?.token) {
          await persistAdminSession(res.token);
          return res.token;
        }
      }
    } catch (err) {
      console.warn('Failed to refresh native Firebase admin token:', err);
    }
    return null;
  }

  if (auth.currentUser) {
    try {
      const token = await auth.currentUser.getIdToken(forceRefresh);
      if (token) {
        await persistAdminSession(token);
        return token;
      }
    } catch (err) {
      console.warn('Failed to refresh web Firebase admin token:', err);
    }
  }

  return null;
};

/**
 * Returns a valid (unexpired) admin ID token if available, refreshing if needed.
 */
export const getValidAdminToken = async () => {
  let isAuthed =
    localStorage.getItem(ADMIN_AUTH_KEY) === 'true' ||
    sessionStorage.getItem(ADMIN_AUTH_KEY) === 'true';
  let stored =
    localStorage.getItem(ADMIN_TOKEN_KEY) || sessionStorage.getItem(ADMIN_TOKEN_KEY);

  if (!isAuthed || !stored) {
    try {
      const [prefAuth, prefToken] = await Promise.all([
        Preferences.get({ key: ADMIN_AUTH_KEY }),
        Preferences.get({ key: ADMIN_TOKEN_KEY }),
      ]);
      if (prefAuth?.value === 'true' && prefToken?.value) {
        isAuthed = true;
        stored = prefToken.value;
        localStorage.setItem(ADMIN_AUTH_KEY, 'true');
        localStorage.setItem(ADMIN_TOKEN_KEY, stored);
      }
    } catch {
      // Ignore Preferences fallback errors
    }
  }

  if (!isAuthed) return null;

  if (stored && !isJwtExpired(stored)) {
    await persistAdminSession(stored);
    return stored;
  }

  const refreshed = await refreshAdminToken(true);
  if (refreshed) return refreshed;

  await clearAdminSession();
  return null;
};

/**
 * Silently renews the 365-day customer JWT when older than 7 days.
 * Never clears stored session tokens on offline or transient network failures.
 */
export const refreshCustomerSessionIfNeeded = async (explicitToken = null) => {
  const token = explicitToken || getValidCustomerToken();
  if (!token || isJwtExpired(token)) return null;

  const ageDays = getCustomerTokenAgeDays(token);
  if (ageDays === null || ageDays <= REFRESH_THRESHOLD_DAYS) {
    return token;
  }

  if (refreshCustomerInFlight) {
    return refreshCustomerInFlight;
  }

  refreshCustomerInFlight = (async () => {
    try {
      const data = await customerFetch('/customer/auth/refresh', { method: 'POST' }, token);
      if (data?.token && typeof data.token === 'string') {
        await persistCustomerToken(data.token);
        return data.token;
      }
      return token;
    } catch (err) {
      console.warn('Silent customer session refresh deferred:', err?.message || err);
      return token;
    } finally {
      refreshCustomerInFlight = null;
    }
  })();

  return refreshCustomerInFlight;
};

/**
 * Requests/checks notification permission on native mobile, retrieves the FCM token,
 * and registers it against the logged-in customer phone on the backend.
 */
export const registerCustomerPushToken = async (
  tokenOverride = null,
  { interactive = false } = {}
) => {
  if (!Capacitor.isNativePlatform()) {
    return null;
  }

  const customerToken = tokenOverride || getValidCustomerToken();
  if (!customerToken || isJwtExpired(customerToken)) {
    return null;
  }

  if (pushRegisterInFlight?.token === customerToken) {
    return pushRegisterInFlight.promise;
  }

  const promise = (async () => {
    try {
      let permissionStatus = await FirebaseMessaging.checkPermissions();
      if (permissionStatus?.receive !== 'granted') {
        const { value: promptedBefore } = await Preferences.get({ key: PUSH_PROMPTED_KEY }).catch(
          () => ({ value: null })
        );
        if (!interactive && promptedBefore === '1') {
          return null;
        }
        await Preferences.set({ key: PUSH_PROMPTED_KEY, value: '1' }).catch(() => {});
        permissionStatus = await FirebaseMessaging.requestPermissions();
      }

      if (permissionStatus?.receive !== 'granted') {
        return null;
      }

      const tokenRes = await FirebaseMessaging.getToken();
      const deviceToken = tokenRes?.token;
      if (!deviceToken) {
        return null;
      }

      const regKey = `${customerToken}:${deviceToken}`;
      if (lastRegisteredCustomerPushKey === regKey) {
        return deviceToken;
      }

      await customerFetch(
        '/customer/push/register',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceToken,
            platform: Capacitor.getPlatform(),
          }),
        },
        customerToken
      );

      lastRegisteredCustomerPushKey = regKey;
      return deviceToken;
    } catch (err) {
      console.warn('Failed to register customer push token:', err);
      return null;
    } finally {
      if (pushRegisterInFlight?.token === customerToken) {
        pushRegisterInFlight = null;
      }
    }
  })();

  pushRegisterInFlight = { token: customerToken, promise };
  return promise;
};

export const adminFetch = async (path, options = {}) => {
  let token = await refreshAdminToken(false);

  if (!token) {
    const stored = localStorage.getItem(ADMIN_TOKEN_KEY) || sessionStorage.getItem(ADMIN_TOKEN_KEY);
    if (stored && isJwtExpired(stored)) {
      token = await refreshAdminToken(true);
    } else {
      token = stored;
    }
  }

  const url = `${import.meta.env.VITE_API_BASE_URL}${path}`;
  const makeRequest = (authToken) => fetch(url, {
    ...options,
    headers: {
      ...options.headers,
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    },
  });

  let response = await makeRequest(token);

  if (response.status === 401) {
    const forcedToken = await refreshAdminToken(true);
    if (forcedToken && forcedToken !== token) {
      response = await makeRequest(forcedToken);
    }
  }

  if (response.status === 401 || response.status === 403) {
    console.error('Admin Auth Error: Token expired or unauthorized');
    await clearAdminSession();
    if (window.location.pathname.includes('/admin')) {
      window.location.replace('/login');
    }
  }

  return response;
};

/**
 * Safely parses JSON from an adminFetch Response and throws on non-OK HTTP status.
 */
const parseAdminJson = async (response, fallbackMessage = 'Request failed') => {
  let data;
  try {
    data = await response.json();
  } catch {
    if (!response.ok) {
      const err = new Error(fallbackMessage);
      err.status = response.status;
      throw err;
    }
    return {};
  }

  if (!response.ok) {
    const err = new Error(data.error || fallbackMessage);
    err.status = response.status;
    throw err;
  }

  return data;
};

/**
 * Atomically persists selection progress for an event and marks a folder as saved,
 * creating an in-app notification for the Studio Admin Portal.
 */
export const saveFolderProgress = async (eventId, folderId, payload, explicitToken = null) => {
  return customerFetch(
    `/customer/events/${encodeURIComponent(eventId)}/folders/${encodeURIComponent(folderId)}/save`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    explicitToken
  );
};

/**
 * Fetches recent in-app admin notifications along with unread count.
 */
export const getAdminNotifications = async () => {
  const res = await adminFetch('/admin/notifications');
  return parseAdminJson(res, 'Failed to fetch notifications');
};

/**
 * Marks a single admin notification as read.
 */
export const markAdminNotificationRead = async (notifId) => {
  const res = await adminFetch(`/admin/notifications/${encodeURIComponent(notifId)}/read`, {
    method: 'PATCH',
  });
  return parseAdminJson(res, 'Failed to mark notification as read');
};

/**
 * Marks all admin notifications as read.
 */
export const markAllAdminNotificationsRead = async () => {
  const res = await adminFetch('/admin/notifications/read-all', {
    method: 'POST',
  });
  return parseAdminJson(res, 'Failed to mark all notifications as read');
};

/**
 * Records that the studio admin has downloaded/acknowledged a client-saved folder.
 */
export const acknowledgeFolderDownload = async (eventId, folderId, phone) => {
  const res = await adminFetch(
    `/admin/events/${encodeURIComponent(eventId)}/folders/${encodeURIComponent(folderId)}/acknowledge?phone=${encodeURIComponent(phone || '')}`,
    {
      method: 'PATCH',
    }
  );
  return parseAdminJson(res, 'Failed to acknowledge folder download');
};

