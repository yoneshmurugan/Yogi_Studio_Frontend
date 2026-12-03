import { ADMIN_TOKEN_KEY, getValidAdminToken, refreshAdminToken } from './api';
import { auth } from './firebase';

const RAW_API_BASE =
  import.meta.env.VITE_API_URL ||
  import.meta.env.VITE_API_BASE_URL ||
  'https://api.yogidigitalstudio.in/api/v1';

export const AI_API_BASE = RAW_API_BASE.replace(/\/+$/, '');

async function parseJsonSafe(res) {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

async function resolveAdminToken(forceRefresh = false) {
  if (!forceRefresh) {
    const valid = await getValidAdminToken();
    if (valid) return valid;
  }

  const refreshed = await refreshAdminToken(forceRefresh);
  if (refreshed) return refreshed;

  if (auth.currentUser) {
    try {
      const token = await auth.currentUser.getIdToken(forceRefresh);
      if (token) return token;
    } catch (err) {
      console.warn('Failed to fetch Firebase currentUser idToken:', err);
    }
  }

  if (!forceRefresh) {
    return (
      localStorage.getItem(ADMIN_TOKEN_KEY) ||
      sessionStorage.getItem(ADMIN_TOKEN_KEY) ||
      null
    );
  }

  return null;
}

/**
 * Subscribes a native device FCM token to new-batch notifications for an AI event.
 */
export async function subscribeAiEvent(eventId, deviceToken, platform) {
  const cleanId = String(eventId || '').trim();
  if (!cleanId || !deviceToken) {
    throw new Error('Missing eventId or deviceToken for AI event subscription.');
  }

  const res = await fetch(
    `${AI_API_BASE}/public/ai-events/${encodeURIComponent(cleanId)}/subscribe`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken, platform }),
    }
  );

  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(data.error || data.message || 'Failed to subscribe to event updates.');
  }
  return data;
}

/**
 * Unsubscribes a device FCM token from new-batch notifications for an AI event.
 */
export async function unsubscribeAiEvent(eventId, deviceToken) {
  const cleanId = String(eventId || '').trim();
  if (!cleanId || !deviceToken) {
    return { unsubscribed: false };
  }

  const res = await fetch(
    `${AI_API_BASE}/public/ai-events/${encodeURIComponent(cleanId)}/unsubscribe`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceToken }),
    }
  );

  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(data.error || data.message || 'Failed to unsubscribe from event updates.');
  }
  return data;
}

async function postAdminAiJson(path, body = {}, fallbackError = 'Request failed.') {
  let token = await resolveAdminToken(false);
  if (!token) {
    throw new Error('Admin authentication required. Please log in again.');
  }

  const url = `${AI_API_BASE}${path}`;
  const doPost = (bearerToken) =>
    fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${bearerToken}`,
      },
      body: JSON.stringify(body),
    });

  let res = await doPost(token);
  if (res.status === 401) {
    const refreshed = await resolveAdminToken(true);
    if (refreshed && refreshed !== token) {
      token = refreshed;
      res = await doPost(token);
    }
  }

  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(data.error || data.message || fallbackError);
  }
  return data;
}

/**
 * Registers a native device FCM token globally for test pushes and notifications.
 */
export async function registerPushDevice(deviceToken, platform) {
  if (!deviceToken) return null;

  const res = await fetch(`${AI_API_BASE}/public/push-devices/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceToken, platform }),
  });

  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(data.error || data.message || 'Failed to register push device.');
  }
  return data;
}

/**
 * Sends a manual FCM push notification to all guests subscribed to an AI event.
 */
export async function notifyAiEventGuests(eventId) {
  const cleanId = String(eventId || '').trim();
  if (!cleanId) {
    throw new Error('Event ID is required to notify guests.');
  }
  return postAdminAiJson(
    `/admin/ai-events/${encodeURIComponent(cleanId)}/notify`,
    {},
    'Failed to send guest notifications.'
  );
}

/**
 * Sends a test push notification from Admin Dashboard to all devices or a specific event.
 */
export async function sendAdminTestPush({ eventId = '', title = '', body = '' } = {}) {
  return postAdminAiJson(
    '/admin/push/test',
    {
      eventId: String(eventId || '').trim() || undefined,
      title: String(title || '').trim() || undefined,
      body: String(body || '').trim() || undefined,
    },
    'Failed to trigger test push notification.'
  );
}

/**
 * Calls the face-matching Lambda endpoint using text/plain to bypass CORS preflight.
 */
export async function matchAiFaces(payload) {
  const res = await fetch(`${AI_API_BASE}/match-face`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify(payload),
  });

  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(data.message || data.error || 'Something went wrong while matching faces.');
  }
  return data;
}
