// src/lib/api.js
import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { auth } from './firebase';

export const CUSTOMER_TOKEN_KEY = 'studio_session_token';
export const ADMIN_TOKEN_KEY = 'adminToken';
export const ADMIN_AUTH_KEY = 'adminAuth';

/**
 * Decodes a JWT payload and checks if it is malformed or expired.
 * Applies a 30s clock-skew buffer before expiry.
 */
export const isJwtExpired = (token) => {
  if (!token || typeof token !== 'string') return true;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return true;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const payload = JSON.parse(atob(padded));
    if (typeof payload?.exp !== 'number') return true;
    return payload.exp * 1000 <= Date.now() + 30000;
  } catch {
    return true;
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
    return null;
  }
  return token;
};

/**
 * Clears stored customer auth state and optional React Query cache.
 */
export const clearCustomerSession = (queryClient) => {
  localStorage.removeItem(CUSTOMER_TOKEN_KEY);
  sessionStorage.removeItem('redirectUrl');
  if (queryClient) queryClient.clear();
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
 * Clears stored admin auth state from both localStorage and sessionStorage.
 */
export const clearAdminSession = () => {
  localStorage.removeItem(ADMIN_TOKEN_KEY);
  localStorage.removeItem(ADMIN_AUTH_KEY);
  sessionStorage.removeItem(ADMIN_TOKEN_KEY);
  sessionStorage.removeItem(ADMIN_AUTH_KEY);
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
          localStorage.setItem(ADMIN_TOKEN_KEY, res.token);
          localStorage.setItem(ADMIN_AUTH_KEY, 'true');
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
        localStorage.setItem(ADMIN_TOKEN_KEY, token);
        localStorage.setItem(ADMIN_AUTH_KEY, 'true');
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
  const isAuthed = localStorage.getItem(ADMIN_AUTH_KEY) === 'true' || sessionStorage.getItem(ADMIN_AUTH_KEY) === 'true';
  if (!isAuthed) return null;

  const stored = localStorage.getItem(ADMIN_TOKEN_KEY) || sessionStorage.getItem(ADMIN_TOKEN_KEY);
  if (stored && !isJwtExpired(stored)) {
    localStorage.setItem(ADMIN_TOKEN_KEY, stored);
    localStorage.setItem(ADMIN_AUTH_KEY, 'true');
    return stored;
  }

  const refreshed = await refreshAdminToken(true);
  if (refreshed) return refreshed;

  clearAdminSession();
  return null;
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
    clearAdminSession();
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

