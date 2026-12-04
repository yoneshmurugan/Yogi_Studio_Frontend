import { Capacitor } from '@capacitor/core';
import jsQR from 'jsqr';

const DEFAULT_WEB_HOSTS = ['www.yogidigitalstudio.in', 'yogidigitalstudio.in', 'localhost', '127.0.0.1'];

function getAllowedWebHosts() {
  const hosts = new Set(DEFAULT_WEB_HOSTS);
  try {
    const configured = import.meta.env?.VITE_WEBSITE_URL;
    if (configured) {
      const hostname = new URL(configured).hostname.toLowerCase();
      if (hostname) hosts.add(hostname);
    }
  } catch {
    // Ignore invalid VITE_WEBSITE_URL
  }
  return hosts;
}

function safeDecodeURIComponent(value) {
  if (typeof value !== 'string') return '';
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseInternalRouteTarget(pathname, searchParams) {
  const cleanPath = String(pathname || '/').replace(/\/+$/, '') || '/';
  const lowerPath = cleanPath.toLowerCase();

  // Client photo selection routes: /client/photoselection/:eventId(/folder/:folderId)?
  if (lowerPath === '/client/photoselection' || lowerPath.startsWith('/client/photoselection/')) {
    const match = cleanPath.match(/^\/client\/photoselection(?:\/([^/]+))?(?:\/folder\/([^/]+))?/i);
    const rawEvent = match?.[1] ? safeDecodeURIComponent(match[1]).trim() : '';
    const queryEvent = (searchParams.get('eventId') || '').trim();
    const eventId = rawEvent || queryEvent;
    const rawFolder = match?.[2] ? safeDecodeURIComponent(match[2]).trim() : '';
    const queryFolder = (searchParams.get('folderId') || '').trim();
    const folderId = rawFolder || queryFolder || null;

    const searchStr = searchParams.toString();
    const route = `${cleanPath}${searchStr ? `?${searchStr}` : ''}`;
    if (route.startsWith('//')) return null;

    return {
      type: 'client',
      eventId,
      folderId,
      route,
    };
  }

  // Explicit nested route param (e.g. ?route=/client/photoselection/...)
  const nestedRoute = searchParams.get('route');
  if (nestedRoute) {
    return parseScannedQrTarget(nestedRoute);
  }

  // AI search route: /ai-search?eventId=... or /open?eventId=... or /ai-search/:eventId
  if (lowerPath === '/ai-search' || lowerPath.startsWith('/ai-search/') || lowerPath === '/open' || lowerPath === '/') {
    const pathMatch = cleanPath.match(/^\/ai-search\/([^/]+)$/i);
    const rawFromPath = pathMatch?.[1] ? safeDecodeURIComponent(pathMatch[1]).trim() : '';
    const queryEventId = (searchParams.get('eventId') || '').trim();
    const eventId = queryEventId || rawFromPath;

    if (!eventId) return null;

    return {
      type: 'ai',
      eventId,
      folderId: null,
      route: `/ai-search?eventId=${encodeURIComponent(eventId)}`,
    };
  }

  return null;
}

/**
 * Parses a scanned QR string into a normalized Yogi Studio navigation target.
 * Supports:
 * - Full web URLs (https://www.yogidigitalstudio.in/ai-search?eventId=..., /client/photoselection/...)
 * - Relative app paths (/ai-search?eventId=..., /client/photoselection/...)
 * - Custom app scheme (com.yogistudio.app://ai-search?eventId=..., com.yogistudio.app://client/photoselection/...)
 * - Raw event codes (e.g., "Pava-Pramoth")
 *
 * Returns { type: 'ai' | 'client', eventId, folderId, route } or null when unrecognized.
 */
export function parseScannedQrTarget(rawValue) {
  if (typeof rawValue !== 'string') return null;
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  // Relative path starting with /
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//')) return null;
    try {
      const parsed = new URL(trimmed, 'https://www.yogidigitalstudio.in');
      return parseInternalRouteTarget(parsed.pathname, parsed.searchParams);
    } catch {
      return null;
    }
  }

  // Relative path without leading slash (e.g. ai-search?eventId=... or client/photoselection/...)
  if (/^(ai-search|client\/photoselection)\b/i.test(trimmed)) {
    try {
      const parsed = new URL(`/${trimmed}`, 'https://www.yogidigitalstudio.in');
      return parseInternalRouteTarget(parsed.pathname, parsed.searchParams);
    } catch {
      return null;
    }
  }

  // Full URL or custom URI scheme
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const protocol = parsed.protocol.toLowerCase();

      if (protocol === 'http:' || protocol === 'https:') {
        const hostname = parsed.hostname.toLowerCase();
        const allowedHosts = getAllowedWebHosts();
        const isYogiDomain =
          allowedHosts.has(hostname) || hostname.endsWith('.yogidigitalstudio.in');
        if (!isYogiDomain) return null;
        return parseInternalRouteTarget(parsed.pathname, parsed.searchParams);
      }

      if (protocol === 'com.yogistudio.app:') {
        if (parsed.searchParams.get('route')) {
          return parseScannedQrTarget(parsed.searchParams.get('route'));
        }
        const hostPart = parsed.hostname ? `/${parsed.hostname}` : '';
        const pathPart = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
        const combinedPath = `${hostPart}${pathPart}` || '/';
        const directTarget = parseInternalRouteTarget(combinedPath, parsed.searchParams);
        if (directTarget) return directTarget;

        // Also support com.yogistudio.app://event/<EVENT_ID>
        const eventPathMatch = combinedPath.match(/^\/event\/([^/]+)$/i);
        if (eventPathMatch?.[1]) {
          const eventId = safeDecodeURIComponent(eventPathMatch[1]).trim();
          if (eventId) {
            return {
              type: 'ai',
              eventId,
              folderId: null,
              route: `/ai-search?eventId=${encodeURIComponent(eventId)}`,
            };
          }
        }
        return null;
      }

      return null;
    } catch {
      return null;
    }
  }

  // Query-style payload (e.g. "eventId=Pava-Pramoth")
  if (/^eventId=/i.test(trimmed)) {
    const params = new URLSearchParams(trimmed);
    const eventId = (params.get('eventId') || '').trim();
    if (!eventId) return null;
    return {
      type: 'ai',
      eventId,
      folderId: null,
      route: `/ai-search?eventId=${encodeURIComponent(eventId)}`,
    };
  }

  // Raw EVENT_ID token (no whitespace, slashes, or URI separators)
  if (/\s|[/?#\\]/.test(trimmed)) {
    return null;
  }

  return {
    type: 'ai',
    eventId: trimmed,
    folderId: null,
    route: `/ai-search?eventId=${encodeURIComponent(trimmed)}`,
  };
}

/**
 * Invokes the native iOS/Android Capacitor barcode scanner for QR codes.
 * Returns the trimmed raw QR text, or null if the user cancelled scanning.
 */
export async function scanNativeQrCode() {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Native QR scanner is only available on mobile devices.');
  }

  const {
    CapacitorBarcodeScanner,
    CapacitorBarcodeScannerTypeHint,
    CapacitorBarcodeScannerCameraDirection,
    CapacitorBarcodeScannerScanOrientation,
    CapacitorBarcodeScannerAndroidScanningLibrary,
  } = await import('@capacitor/barcode-scanner');

  try {
    const result = await CapacitorBarcodeScanner.scanBarcode({
      hint: CapacitorBarcodeScannerTypeHint.QR_CODE,
      scanInstructions: 'Point camera at the Yogi Studio QR code',
      scanButton: false,
      cameraDirection: CapacitorBarcodeScannerCameraDirection.BACK,
      scanOrientation: CapacitorBarcodeScannerScanOrientation.ADAPTIVE,
      android: {
        scanningLibrary: CapacitorBarcodeScannerAndroidScanningLibrary.MLKIT,
      },
    });

    const raw = typeof result?.ScanResult === 'string' ? result.ScanResult.trim() : '';
    return raw || null;
  } catch (err) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '').toLowerCase();

    if (code === 'OS-PLUG-BARC-0006' || msg.includes('cancel')) {
      return null;
    }

    if (
      code === 'OS-PLUG-BARC-0007' ||
      msg.includes('permission') ||
      msg.includes('camera access')
    ) {
      throw new Error(
        'Camera permission is required to scan QR codes. Please allow camera access in Settings.',
        { cause: err }
      );
    }

    throw err;
  }
}

/**
 * Creates a reusable browser QR decoder using native BarcodeDetector (when available)
 * with an automatic jsQR offscreen canvas fallback.
 */
export function createWebQrDecoder() {
  let detector = null;
  let detectorChecked = false;
  let detectorSupported = false;

  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  const ctx = canvas ? canvas.getContext('2d', { willReadFrequently: true }) : null;

  const ensureDetector = async () => {
    if (detectorChecked) return detector;
    detectorChecked = true;

    if (typeof window === 'undefined' || typeof window.BarcodeDetector !== 'function') {
      return null;
    }

    try {
      if (typeof window.BarcodeDetector.getSupportedFormats === 'function') {
        const formats = await window.BarcodeDetector.getSupportedFormats();
        if (!Array.isArray(formats) || !formats.includes('qr_code')) {
          return null;
        }
      }
      detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      detectorSupported = true;
      return detector;
    } catch {
      detector = null;
      detectorSupported = false;
      return null;
    }
  };

  const decodeSourceWithJsQr = (source, width, height) => {
    if (!canvas || !ctx || !width || !height) return null;

    const maxDim = 720;
    const scale = Math.min(1, maxDim / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;

    ctx.drawImage(source, 0, 0, targetW, targetH);
    const imageData = ctx.getImageData(0, 0, targetW, targetH);
    const decoded = jsQR(imageData.data, targetW, targetH, {
      inversionAttempts: 'attemptBoth',
    });
    return decoded?.data ? String(decoded.data).trim() : null;
  };

  const decodeVideoFrame = async (videoEl) => {
    if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth || !videoEl.videoHeight) {
      return null;
    }

    const activeDetector = await ensureDetector();
    if (activeDetector && detectorSupported) {
      try {
        const results = await activeDetector.detect(videoEl);
        const rawValue = results?.[0]?.rawValue;
        if (typeof rawValue === 'string' && rawValue.trim()) {
          return rawValue.trim();
        }
      } catch {
        // Fall back to jsQR if BarcodeDetector fails on this frame/device
      }
    }

    return decodeSourceWithJsQr(videoEl, videoEl.videoWidth, videoEl.videoHeight);
  };

  const decodeImageFile = async (file) => {
    if (!file) return null;
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = objectUrl;
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = reject;
      });

      const activeDetector = await ensureDetector();
      if (activeDetector && detectorSupported) {
        try {
          const results = await activeDetector.detect(img);
          const rawValue = results?.[0]?.rawValue;
          if (typeof rawValue === 'string' && rawValue.trim()) {
            return rawValue.trim();
          }
        } catch {
          // Fallback to jsQR
        }
      }

      return decodeSourceWithJsQr(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  const destroy = () => {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  };

  return {
    decodeVideoFrame,
    decodeImageFile,
    destroy,
  };
}
