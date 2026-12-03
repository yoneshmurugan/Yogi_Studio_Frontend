import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { FirebaseMessaging } from '@capacitor-firebase/messaging';
import { registerPushDevice, subscribeAiEvent, unsubscribeAiEvent } from './apiAi';

const PUSH_PROMPTED_KEY = 'yogi_push_prompted_v1';

/**
 * Requests permission on native (prompting automatically once, or when interactive is true),
 * retrieves the FCM token, and registers the device globally with the backend.
 */
export async function registerDevicePushToken({ interactive = false } = {}) {
  if (!Capacitor.isNativePlatform()) {
    return null;
  }

  try {
    let permissionStatus = await FirebaseMessaging.checkPermissions();
    if (permissionStatus?.receive !== 'granted') {
      const { value: promptedBefore } = await Preferences.get({ key: PUSH_PROMPTED_KEY });
      if (!interactive && promptedBefore === '1') {
        return null;
      }
      await Preferences.set({ key: PUSH_PROMPTED_KEY, value: '1' });
      permissionStatus = await FirebaseMessaging.requestPermissions();
    }

    if (permissionStatus?.receive !== 'granted') {
      return null;
    }

    const tokenRes = await FirebaseMessaging.getToken();
    const token = tokenRes?.token;
    if (!token) {
      return null;
    }

    await registerPushDevice(token, Capacitor.getPlatform()).catch(() => {});
    return token;
  } catch (err) {
    console.warn('Failed to register native push token:', err);
    return null;
  }
}

/**
 * Requests notification permission on native platforms if needed, obtains the FCM token,
 * and subscribes the device to event photo updates. Returns null on web or if denied.
 */
export async function registerAiEventPush(eventId) {
  if (!Capacitor.isNativePlatform() || !eventId) {
    return null;
  }

  try {
    const token = await registerDevicePushToken({ interactive: true });
    if (!token) {
      return null;
    }

    await subscribeAiEvent(eventId, token, Capacitor.getPlatform());
    return token;
  } catch (err) {
    console.warn('Failed to register AI event push notifications:', err);
    return null;
  }
}

/**
 * Unsubscribes a device FCM token from AI event updates.
 */
export async function unregisterAiEventPush(eventId, token) {
  if (!eventId || !token) {
    return false;
  }

  try {
    await unsubscribeAiEvent(eventId, token);
    return true;
  } catch (err) {
    console.warn('Failed to unregister AI event push notifications:', err);
    return false;
  }
}

/**
 * Attaches a foreground push notification listener on native without disturbing
 * App.jsx listeners. Returns a cleanup function that removes only this handle.
 */
export function addAiPushForegroundListener(onNotification) {
  if (!Capacitor.isNativePlatform() || typeof onNotification !== 'function') {
    return () => {};
  }

  let disposed = false;
  const handlePromise = FirebaseMessaging.addListener('notificationReceived', (event) => {
    if (!disposed) {
      onNotification(event?.notification || event);
    }
  }).catch((err) => {
    console.warn('Failed to attach foreground push listener:', err);
    return null;
  });

  return () => {
    disposed = true;
    handlePromise.then((handle) => {
      if (handle && typeof handle.remove === 'function') {
        handle.remove().catch(() => {});
      }
    });
  };
}
