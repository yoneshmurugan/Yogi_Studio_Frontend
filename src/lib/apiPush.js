import { adminFetch } from './api';

/**
 * Safely parses JSON from an adminFetch Response and throws on non-OK HTTP status.
 */
async function parseAdminPushJson(response, fallbackMessage = 'Request failed') {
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
    const err = new Error(data.error || data.message || fallbackMessage);
    err.status = response.status;
    throw err;
  }

  return data;
}

/**
 * Sends a targeted selection reminder push notification to all registered devices for a client phone.
 */
export async function remindUserSelection(
  phone,
  { eventId, eventName, userName, message } = {}
) {
  const cleanPhone = String(phone || '').trim();
  if (!cleanPhone) {
    throw new Error('Client phone number is required to send a reminder.');
  }

  const payload = {};
  if (eventId !== undefined && eventId !== null && String(eventId).trim() !== '') {
    payload.eventId = String(eventId).trim();
  }
  if (eventName && String(eventName).trim()) {
    payload.eventName = String(eventName).trim();
  }
  if (userName && String(userName).trim()) {
    payload.userName = String(userName).trim();
  }
  if (message && String(message).trim()) {
    payload.message = String(message).trim();
  }

  const res = await adminFetch(`/admin/users/${encodeURIComponent(cleanPhone)}/remind`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  return parseAdminPushJson(res, 'Failed to send selection reminder.');
}

/**
 * Broadcasts a custom or template-based push notification from the Admin Notification Manager.
 */
export async function broadcastAdminPush({
  audience,
  targetId,
  deviceToken,
  title,
  body,
  route,
  templateId,
} = {}) {
  const payload = {
    audience: String(audience || 'all_devices').trim(),
    title: String(title || '').trim(),
    body: String(body || '').trim(),
  };

  if (targetId !== undefined && targetId !== null && String(targetId).trim() !== '') {
    payload.targetId = String(targetId).trim();
  }
  if (deviceToken && String(deviceToken).trim()) {
    payload.deviceToken = String(deviceToken).trim();
  }
  if (route && String(route).trim()) {
    payload.route = String(route).trim();
  }
  if (templateId && String(templateId).trim()) {
    payload.templateId = String(templateId).trim();
  }

  const res = await adminFetch('/admin/notifications/broadcast', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  return parseAdminPushJson(res, 'Failed to send push notification.');
}

/**
 * Fetches recent admin push campaign history and live registered device/pending client stats.
 */
export async function getAdminPushHistory() {
  const res = await adminFetch('/admin/push-history');
  return parseAdminPushJson(res, 'Failed to load push notification history.');
}
