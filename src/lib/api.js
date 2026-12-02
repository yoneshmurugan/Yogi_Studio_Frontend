// src/lib/api.js
import { auth } from './firebase';

export const CUSTOMER_TOKEN_KEY = 'studio_session_token';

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

  let data = {};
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

export const adminFetch = async (path, options = {}) => {
  let token = null;

  if (auth.currentUser) {
    try {
      token = await auth.currentUser.getIdToken(false);
      localStorage.setItem('adminToken', token);
    } catch (err) {
      console.warn('Failed to refresh Firebase token:', err);
    }
  }

  if (!token) {
    token = localStorage.getItem('adminToken');
  }

  const headers = {
    ...options.headers,
    ...(token ? { 'Authorization': `Bearer ${token}` } : {})
  };

  const url = `${import.meta.env.VITE_API_BASE_URL}${path}`;
  const response = await fetch(url, { ...options, headers });
  
  if (response.status === 401 || response.status === 403) {
    console.error('Admin Auth Error: Token may be expired');
    localStorage.removeItem('adminToken');
    localStorage.removeItem('adminAuth');
    if (window.location.pathname.includes('/admin')) {
      window.location.reload();
    }
  }

  return response;
};
