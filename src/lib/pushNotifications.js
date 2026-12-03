import { Capacitor } from '@capacitor/core';
import { FirebaseMessaging } from '@capacitor-firebase/messaging';
import { subscribeAiEvent, unsubscribeAiEvent } from './apiAi';

/**
 * Requests notification permission on native platforms if needed, obtains the FCM token,
 * and subscribes the device to event photo updates. Returns null on web or if denied.
 */
export async function registerAiEventPush(eventId) {
  if (!Capacitor.isNativePlatform() || !eventId) {
    return null;
  }

  try {
    let permissionStatus = await FirebaseMessaging.checkPermissions();
    if (permissionStatus?.receive !== 'granted') {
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
