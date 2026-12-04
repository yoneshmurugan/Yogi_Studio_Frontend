import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { FirebaseMessaging } from '@capacitor-firebase/messaging';
import { adminFetch } from './api';
import { registerDevicePushToken } from './pushNotifications';

const RAW_API_BASE =
  import.meta.env.VITE_API_URL ||
  import.meta.env.VITE_API_BASE_URL ||
  'https://api.yogidigitalstudio.in/api/v1';

const API_BASE = RAW_API_BASE.replace(/\/+$/, '');
const LEAD_PROFILE_KEY = 'yogi_guest_lead_profile_v1';

const DUMMY_NAME_WORDS = new Set([
  'test',
  'testing',
  'asdf',
  'qwer',
  'qwerty',
  'demo',
  'guest',
  'user',
  'null',
  'none',
  'na',
  'n/a',
  'xyz',
  'abc',
  'sample',
  'admin',
]);

const SEQUENTIAL_PHONE_PATTERNS = new Set([
  '0123456789',
  '1234567890',
  '9876543210',
  '8901234567',
  '7890123456',
  '6789012345',
  '9012345678',
]);

/**
 * Validates a guest or enquiry lead name against studio CRM quality rules.
 * @param {string} name
 * @returns {{ valid: boolean, cleaned: string, error?: string }}
 */
export function validateLeadName(name) {
  const cleaned = String(name || '')
    .trim()
    .replace(/\s+/g, ' ');

  if (cleaned.length < 2 || cleaned.length > 60) {
    return {
      valid: false,
      cleaned,
      error: 'Please enter your full name (2–60 characters).',
    };
  }

  if (/\d/.test(cleaned)) {
    return {
      valid: false,
      cleaned,
      error: 'Name should not contain numbers.',
    };
  }

  const lettersOnly = cleaned.match(/[A-Za-z\u0B80-\u0BFF]/g) || [];
  if (lettersOnly.length < 2) {
    return {
      valid: false,
      cleaned,
      error: 'Please enter a valid name with at least 2 letters.',
    };
  }

  if (/(.)\1{2,}/i.test(cleaned)) {
    return {
      valid: false,
      cleaned,
      error: 'Please enter your real name without repeated characters.',
    };
  }

  const lowerWords = cleaned.toLowerCase().split(/[^a-z\u0B80-\u0BFF]+/).filter(Boolean);
  if (
    DUMMY_NAME_WORDS.has(cleaned.toLowerCase()) ||
    lowerWords.some((w) => DUMMY_NAME_WORDS.has(w))
  ) {
    return {
      valid: false,
      cleaned,
      error: 'Please enter your real name.',
    };
  }

  return { valid: true, cleaned };
}

/**
 * Validates an Indian 10-digit WhatsApp mobile number and rejects dummy patterns.
 * @param {string} phone
 * @returns {{ valid: boolean, cleaned: string, error?: string }}
 */
export function validateLeadPhone(phone) {
  let digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }

  if (!/^[6-9]\d{9}$/.test(digits)) {
    return {
      valid: false,
      cleaned: digits,
      error: 'Please enter a valid 10-digit Indian WhatsApp number (starting with 6–9).',
    };
  }

  if (/^(\d)\1{9}$/.test(digits)) {
    return {
      valid: false,
      cleaned: digits,
      error: 'Please enter a real WhatsApp number.',
    };
  }

  if (SEQUENTIAL_PHONE_PATTERNS.has(digits)) {
    return {
      valid: false,
      cleaned: digits,
      error: 'Please enter a valid WhatsApp number (sequential digits are not allowed).',
    };
  }

  if (new Set(digits.split('')).size < 3) {
    return {
      valid: false,
      cleaned: digits,
      error: 'Please enter a valid WhatsApp number.',
    };
  }

  return { valid: true, cleaned: digits };
}

/**
 * Loads the saved guest lead profile from localStorage or Capacitor Preferences.
 * @returns {Promise<object|null>}
 */
export async function loadSavedLeadProfile() {
  try {
    const rawLocal = localStorage.getItem(LEAD_PROFILE_KEY);
    if (rawLocal) {
      const parsed = JSON.parse(rawLocal);
      if (parsed && parsed.name && parsed.phone) return parsed;
    }
  } catch {
    // Fall back to Capacitor Preferences
  }

  try {
    const { value } = await Preferences.get({ key: LEAD_PROFILE_KEY });
    if (value) {
      const parsed = JSON.parse(value);
      if (parsed && parsed.name && parsed.phone) {
        try {
          localStorage.setItem(LEAD_PROFILE_KEY, value);
        } catch {
          // Ignore storage quota errors
        }
        return parsed;
      }
    }
  } catch {
    // Ignore Preferences errors
  }

  return null;
}

/**
 * Saves the guest lead profile to localStorage and Capacitor Preferences.
 * @param {object} profile
 */
export async function saveLeadProfile(profile) {
  if (!profile || !profile.name || !profile.phone) return;
  const serialized = JSON.stringify({
    ...profile,
    savedAt: new Date().toISOString(),
  });
  try {
    localStorage.setItem(LEAD_PROFILE_KEY, serialized);
  } catch {
    // Ignore storage errors
  }
  await Preferences.set({ key: LEAD_PROFILE_KEY, value: serialized }).catch(() => {});
}

/**
 * Clears the saved guest lead profile from localStorage and Capacitor Preferences.
 */
export async function clearSavedLeadProfile() {
  try {
    localStorage.removeItem(LEAD_PROFILE_KEY);
  } catch {
    // Ignore storage errors
  }
  await Preferences.remove({ key: LEAD_PROFILE_KEY }).catch(() => {});
}

async function parseResponseJson(res, fallbackMessage = 'Request failed') {
  let data;
  try {
    data = await res.json();
  } catch {
    if (!res.ok) {
      const err = new Error(fallbackMessage);
      err.status = res.status;
      throw err;
    }
    return {};
  }

  if (!res.ok) {
    const err = new Error(data?.error || data?.message || fallbackMessage);
    err.status = res.status;
    throw err;
  }

  return data;
}

/**
 * Submits or updates an AI Photo Search guest lead on the backend.
 */
export async function submitAiLead(payload) {
  const res = await fetch(`${API_BASE}/public/leads`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      platform: payload?.platform || Capacitor.getPlatform(),
    }),
  });
  return parseResponseJson(res, 'Failed to save guest details.');
}

/**
 * Submits a website/app "Check Date & Request Quote" enquiry.
 */
export async function submitWebsiteEnquiry(payload) {
  const res = await fetch(`${API_BASE}/public/enquiries`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...payload,
      platform: payload?.platform || Capacitor.getPlatform(),
    }),
  });
  return parseResponseJson(res, 'Failed to submit enquiry.');
}

/**
 * Records an anonymous AI event funnel metric ('scan' or 'download').
 */
export async function trackAiEventMetric(eventId, action) {
  const cleanId = String(eventId || '').trim();
  if (!cleanId || (action !== 'scan' && action !== 'download')) return null;

  try {
    const res = await fetch(
      `${API_BASE}/public/ai-events/${encodeURIComponent(cleanId)}/track`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      }
    );
    return await parseResponseJson(res, 'Failed to track AI event metric.');
  } catch {
    return null;
  }
}

/**
 * Lists CRM leads for the Studio Admin Portal.
 */
export async function listAdminLeads(filters = {}) {
  const params = new URLSearchParams();
  if (filters.source) params.set('source', filters.source);
  if (filters.eventId) params.set('eventId', filters.eventId);
  if (filters.status) params.set('status', filters.status);
  if (filters.hotOnly) params.set('hotOnly', 'true');
  const qs = params.toString();
  const res = await adminFetch(`/admin/leads${qs ? `?${qs}` : ''}`);
  return parseResponseJson(res, 'Failed to load CRM leads.');
}

/**
 * Updates a CRM lead's status, follow-up notes, or convertedClientPhone.
 */
export async function updateAdminLead(phone, updates) {
  const cleanPhone = String(phone || '').trim();
  if (!cleanPhone) throw new Error('Lead phone number is required.');
  const res = await adminFetch(`/admin/leads/${encodeURIComponent(cleanPhone)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(updates || {}),
  });
  return parseResponseJson(res, 'Failed to update lead.');
}

/**
 * Deletes a CRM lead by phone number.
 */
export async function deleteAdminLead(phone) {
  const cleanPhone = String(phone || '').trim();
  if (!cleanPhone) throw new Error('Lead phone number is required.');
  const res = await adminFetch(`/admin/leads/${encodeURIComponent(cleanPhone)}`, {
    method: 'DELETE',
  });
  return parseResponseJson(res, 'Failed to delete lead.');
}

/**
 * Fetches AI event funnel stats (scansCount, downloadsCount, leadsCount) by eventId.
 */
export async function getAdminAiEventStats() {
  const res = await adminFetch('/admin/ai-events/stats');
  return parseResponseJson(res, 'Failed to load AI event stats.');
}

/**
 * Registers the current native admin device FCM token for hot-lead push alerts.
 */
export async function registerAdminPushToken() {
  if (!Capacitor.isNativePlatform()) {
    return null;
  }
  try {
    const token = await registerDevicePushToken({ interactive: false });
    if (!token) return null;

    const res = await adminFetch('/admin/push/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deviceToken: token,
        platform: Capacitor.getPlatform(),
      }),
    });
    await parseResponseJson(res, 'Failed to register admin push token.');
    return token;
  } catch (err) {
    console.warn('Failed to register admin push token:', err);
    return null;
  }
}

/**
 * Unregisters the current native admin device FCM token on admin logout.
 */
export async function unregisterAdminPushToken() {
  if (!Capacitor.isNativePlatform()) {
    return;
  }
  try {
    const perm = await FirebaseMessaging.checkPermissions();
    if (perm?.receive !== 'granted') return;
    const tokenRes = await FirebaseMessaging.getToken();
    const deviceToken = tokenRes?.token;
    if (!deviceToken) return;

    await adminFetch('/admin/push/unregister', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken }),
    });
  } catch {
    // Non-fatal on logout
  }
}
