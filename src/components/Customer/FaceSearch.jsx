import { useState, useRef, useEffect, useCallback } from 'react';
import { motion, AnimatePresence, useMotionValue, useTransform } from 'framer-motion';
import {
  Camera as CameraIcon,
  Loader2,
  ArrowLeft,
  Image as ImageIcon,
  Search,
  Download,
  CheckCircle2,
  X,
  Sparkles,
  Heart,
  Shield,
  ChevronLeft,
  ChevronRight,
  Trash2,
  Bell,
  RefreshCw,
  AlertTriangle,
  QrCode,
  Upload,
  User,
  Phone,
  Calendar,
  ArrowRight,
  Lock,
} from 'lucide-react';
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import { TransformWrapper, TransformComponent } from 'react-zoom-pan-pinch';
import { extractSingleFace, detectLiveFaceBox } from '../../lib/faceApi';
import { ref, getDownloadURL } from 'firebase/storage';
import { storage } from '../../lib/firebase';
import { saveAs } from 'file-saver';
import JSZip from 'jszip';
import { saveMultipleFilesHelper, saveFileHelper } from '../../lib/nativeSave';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { Camera, CameraResultType, CameraSource, CameraDirection } from '@capacitor/camera';
import { matchAiFaces } from '../../lib/apiAi';
import {
  validateLeadName,
  validateLeadPhone,
  loadSavedLeadProfile,
  saveLeadProfile,
  clearSavedLeadProfile,
  submitAiLead,
  trackAiEventMetric,
} from '../../lib/apiLeads';
import {
  loadActiveSession,
  saveActiveSession,
  cacheMatchedPhotos,
  resolveCachedPhotoUrls,
  removeCachedPhoto,
  revokeCachedObjectUrls,
  clearActiveSession,
  markPhotosDownloaded,
} from '../../lib/faceSession';
import {
  parseScannedQrTarget,
  scanNativeQrCode,
  createWebQrDecoder,
} from '../../lib/qrScanner';
import {
  registerAiEventPush,
  addAiPushForegroundListener,
} from '../../lib/pushNotifications';
import watermarkLogo from '../../assets/Logodownlaod.png';

/* ═══════════════════════════════════════════════════════════
   VISUAL COMPONENTS
   ═══════════════════════════════════════════════════════════ */

function OrbitalRing({ radius, duration, delay, dotSize = 4, color = 'gold' }) {
  return (
    <motion.div
      animate={{ rotate: 360 }}
      transition={{ duration, repeat: Infinity, ease: 'linear', delay }}
      className="absolute inset-0 pointer-events-none"
      style={{
        width: radius * 2,
        height: radius * 2,
        left: `calc(50% - ${radius}px)`,
        top: `calc(50% - ${radius}px)`,
      }}
    >
      <div
        className="absolute rounded-full"
        style={{
          width: dotSize,
          height: dotSize,
          background: color === 'gold' ? '#f0c040' : 'rgba(255,255,255,0.3)',
          top: 0,
          left: '50%',
          transform: 'translateX(-50%)',
          boxShadow: color === 'gold' ? '0 0 8px rgba(240,192,64,0.6)' : 'none',
        }}
      />
    </motion.div>
  );
}

function TiltCard({ children, className, disabled }) {
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const rotateX = useTransform(y, [-150, 150], [5, -5]);
  const rotateY = useTransform(x, [-150, 150], [-5, 5]);

  const handleMouse = (e) => {
    if (disabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    x.set(e.clientX - rect.left - rect.width / 2);
    y.set(e.clientY - rect.top - rect.height / 2);
  };
  const handleLeave = () => {
    x.set(0);
    y.set(0);
  };

  return (
    <motion.div
      onMouseMove={handleMouse}
      onMouseLeave={handleLeave}
      style={{ rotateX, rotateY, transformStyle: 'preserve-3d', perspective: 1000 }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

function ScanLine() {
  return (
    <motion.div
      animate={{ top: ['0%', '100%', '0%'] }}
      transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut' }}
      className="absolute left-0 right-0 h-[1px] pointer-events-none z-20"
      style={{ background: 'linear-gradient(90deg, transparent, rgba(255,215,0,0.15), transparent)' }}
    />
  );
}

/* ═══════════════════════════════════════════════════════════
   FIREBASE INDEX & CONFIG RESOLUTION HELPERS
   ═══════════════════════════════════════════════════════════ */

function getStorageBucket() {
  return (
    import.meta.env.VITE_FIREBASE_STORAGE_BUCKET ||
    storage.app?.options?.storageBucket ||
    'yogistudio-2a41a.appspot.com'
  );
}

function buildRestMediaUrl(bucket, storagePath) {
  return `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(storagePath)}?alt=media`;
}

function getTimeoutSignalPromise(ms = 3000) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));
}

async function fetchManifestForCandidate(candidate, bucket) {
  const path = `events/${candidate}/manifest.json`;
  const directUrl = buildRestMediaUrl(bucket, path);

  try {
    const res = await fetch(`${directUrl}&cb=${Date.now()}`, { method: 'GET', cache: 'no-store' });
    if (res.ok) {
      const manifest = await res.json();
      if (manifest && Array.isArray(manifest.batches)) {
        return { type: 'manifest', url: directUrl, manifest, resolvedEventId: candidate };
      }
    }
  } catch {
    // Fall back to getDownloadURL below
  }

  const sdkUrl = await Promise.race([
    getDownloadURL(ref(storage, path)),
    getTimeoutSignalPromise(3000),
  ]);
  const separator = sdkUrl.includes('?') ? '&' : '?';
  const sdkRes = await fetch(`${sdkUrl}${separator}cb=${Date.now()}`, { cache: 'no-store' });
  if (!sdkRes.ok) {
    throw new Error('manifest fetch failed');
  }
  const manifest = await sdkRes.json();
  if (!manifest || !Array.isArray(manifest.batches)) {
    throw new Error('invalid manifest');
  }
  return { type: 'manifest', url: sdkUrl, manifest, resolvedEventId: candidate };
}

async function fetchLegacyIndexForCandidate(candidate, bucket) {
  const path = `events/${candidate}/face_index.json`;
  const directUrl = buildRestMediaUrl(bucket, path);

  try {
    const headRes = await fetch(directUrl, { method: 'HEAD' });
    if (headRes.ok) {
      return { type: 'legacy', url: directUrl, manifest: null, resolvedEventId: candidate };
    }
  } catch {
    // Fall back to getDownloadURL below
  }

  const sdkUrl = await Promise.race([
    getDownloadURL(ref(storage, path)),
    getTimeoutSignalPromise(3000),
  ]);
  return { type: 'legacy', url: sdkUrl, manifest: null, resolvedEventId: candidate };
}

async function resolveEventSource(rawId) {
  const cleanId = rawId ? rawId.trim() : '';
  if (!cleanId) {
    throw new Error('Please enter an Event Code.');
  }

  const candidates = Array.from(new Set([cleanId, cleanId.toLowerCase(), cleanId.toUpperCase()]));
  const bucket = getStorageBucket();

  try {
    return await Promise.any(candidates.map((c) => fetchManifestForCandidate(c, bucket)));
  } catch {
    // Fallback to legacy face_index.json
  }

  try {
    return await Promise.any(candidates.map((c) => fetchLegacyIndexForCandidate(c, bucket)));
  } catch {
    throw new Error(`Event '${cleanId}' not found. Double-check your Event Code.`);
  }
}

async function fetchEventAiConfig(resolvedEventId) {
  if (!resolvedEventId) return { allowShowAll: false };
  const bucket = getStorageBucket();
  const path = `events/${resolvedEventId}/ai_config.json`;
  const directUrl = buildRestMediaUrl(bucket, path);

  try {
    const res = await fetch(`${directUrl}&cb=${Date.now()}`, { method: 'GET', cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      return { allowShowAll: !!data?.allowShowAll };
    }
  } catch {
    // Try SDK download URL fallback
  }

  try {
    const sdkUrl = await Promise.race([
      getDownloadURL(ref(storage, path)),
      getTimeoutSignalPromise(2500),
    ]);
    const separator = sdkUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${sdkUrl}${separator}cb=${Date.now()}`, { cache: 'no-store' });
    if (res.ok) {
      const data = await res.json();
      return { allowShowAll: !!data?.allowShowAll };
    }
  } catch {
    // Config is optional
  }

  return { allowShowAll: false };
}

async function fetchBatchPhotoUrls(batches = []) {
  const batchLists = await Promise.all(
    (batches || []).map(async (batch) => {
      try {
        const batchUrl =
          batch.url || (batch.path ? await getDownloadURL(ref(storage, batch.path)) : null);
        if (!batchUrl) return [];
        const res = await fetch(batchUrl);
        if (!res.ok) return [];
        const batchData = await res.json();
        return (batchData.photos || []).map((p) => p.photoUrl).filter(Boolean);
      } catch {
        return [];
      }
    })
  );
  return Array.from(new Set(batchLists.flat()));
}

/* ═══════════════════════════════════════════════════════════
   MAIN COMPONENT
   ═══════════════════════════════════════════════════════════ */
export default function FaceSearch() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const urlEventId = (searchParams.get('eventId') || '').trim();

  const [eventId, setEventId] = useState(urlEventId);
  const [status, setStatus] = useState('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const [matchedPhotos, setMatchedPhotos] = useState([]);
  const [displayUrlMap, setDisplayUrlMap] = useState({});
  const [newBadgeUrls, setNewBadgeUrls] = useState(() => new Set());
  const [downloadedUrls, setDownloadedUrls] = useState(() => new Set());
  const [allowShowAll, setAllowShowAll] = useState(false);
  const [hasShownAll, setHasShownAll] = useState(false);
  const [isLoadingAll, setIsLoadingAll] = useState(false);

  const [downloadStatus, setDownloadStatus] = useState('idle');
  const [downloadProgress, setDownloadProgress] = useState({ current: 0, total: 0, statusText: '' });
  const [hasDownloaded, setHasDownloaded] = useState(false);
  const [showPostDownloadModal, setShowPostDownloadModal] = useState(false);
  const [selectedImageIdx, setSelectedImageIdx] = useState(null);
  const [isSingleDownloading, setIsSingleDownloading] = useState(false);

  // Per-event session, delta updates, push & switching modal
  const [activeSession, setActiveSession] = useState(null);
  const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
  const [updateBanner, setUpdateBanner] = useState(null); // { tone: 'success' | 'info' | 'error', text }
  const [pushToast, setPushToast] = useState(null);
  const [pushOptIn, setPushOptIn] = useState(true);
  const [isRemovingIndex, setIsRemovingIndex] = useState(false);
  const [switchModal, setSwitchModal] = useState(null); // { oldEventId, newEventId, autoTriggerCamera? }

  // QR Scanner States
  const [isQrScanning, setIsQrScanning] = useState(false);
  const [isWebQrOpen, setIsWebQrOpen] = useState(false);
  const [hasWebQrStream, setHasWebQrStream] = useState(false);
  const [webQrError, setWebQrError] = useState('');

  // Guest Lead Gate States
  const [savedLeadProfile, setSavedLeadProfile] = useState(null);
  const [leadForm, setLeadForm] = useState({
    name: '',
    phone: '',
    shootInterest: '',
    eventDate: '',
    marketingOptIn: true,
  });
  const [leadError, setLeadError] = useState('');
  const [isSubmittingLead, setIsSubmittingLead] = useState(false);
  const [bgMatchState, setBgMatchState] = useState('idle'); // 'idle' | 'matching' | 'ready' | 'error'
  const pendingMatchRef = useRef(null);

  // Custom JS Masonry State to bypass Safari CSS columns bugs
  const [columnsCount, setColumnsCount] = useState(
    typeof window !== 'undefined' && window.innerWidth >= 768 ? 3 : 2
  );

  useEffect(() => {
    const handleResize = () => setColumnsCount(window.innerWidth >= 768 ? 3 : 2);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Camera Assistant States
  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cameraMsg, setCameraMsg] = useState('Initializing camera...');
  const [cameraProgress, setCameraProgress] = useState(0);

  const imgRef = useRef(null);
  const fileInputRef = useRef(null);
  const touchStartX = useRef(0);
  const resultsRef = useRef(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const requestRef = useRef(null);
  const goodFramesCount = useRef(0);
  const resolvedSourceRef = useRef(null);
  const isCheckingUpdatesRef = useRef(false);
  const lastCheckAttemptRef = useRef(0);
  const shouldScrollResultsRef = useRef(false);
  const activeEventIdRef = useRef(urlEventId);
  const qrVideoRef = useRef(null);
  const qrStreamRef = useRef(null);
  const qrDecoderRef = useRef(null);
  const qrFileInputRef = useRef(null);

  useEffect(() => {
    let active = true;
    loadSavedLeadProfile().then((profile) => {
      if (active && profile) {
        setSavedLeadProfile(profile);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const applyMatchedGalleryState = useCallback((resolvedEventId, saved, photos) => {
    setActiveSession(saved);
    setEventId(resolvedEventId);
    setMatchedPhotos(photos);
    setNewBadgeUrls(new Set());
    setDownloadedUrls(new Set());
    setHasShownAll(false);
    setHasDownloaded(false);
    shouldScrollResultsRef.current = true;
    setStatus('complete');
    Haptics.notification({ type: NotificationType.Success }).catch(() => {});
  }, []);

  const closeWebQrScanner = useCallback(() => {
    if (qrStreamRef.current) {
      qrStreamRef.current.getTracks().forEach((track) => track.stop());
      qrStreamRef.current = null;
    }
    if (qrDecoderRef.current) {
      qrDecoderRef.current.destroy();
      qrDecoderRef.current = null;
    }
    setHasWebQrStream(false);
    setIsWebQrOpen(false);
    setWebQrError('');
  }, []);

  const closeCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setIsCameraOpen(false);
    if (requestRef.current) {
      cancelAnimationFrame(requestRef.current);
      requestRef.current = null;
    }
  }, []);

  // Revoke any Web ObjectURLs and stop camera streams on unmount
  useEffect(() => {
    return () => {
      closeCamera();
      closeWebQrScanner();
      revokeCachedObjectUrls();
    };
  }, [closeCamera, closeWebQrScanner]);

  useEffect(() => {
    activeEventIdRef.current = eventId;
  }, [eventId]);

  const hydrateFromSession = useCallback(async (session) => {
    setActiveSession(session);
    setEventId(session.eventId);
    activeEventIdRef.current = session.eventId;

    const showAllActive = Boolean(
      session.hasShownAll && Array.isArray(session.allEventUrls) && session.allEventUrls.length > 0
    );
    const restoredPhotos = showAllActive ? session.allEventUrls : session.matchedUrls || [];

    setHasShownAll(showAllActive);
    setMatchedPhotos(restoredPhotos);
    setNewBadgeUrls(new Set(session.newUrls || []));
    setDownloadedUrls(new Set(session.downloadedUrls || []));
    setHasDownloaded((session.downloadedUrls || []).length > 0);
    setStatus('complete');
    setErrorMsg('');

    const resolved = await resolveCachedPhotoUrls(session.eventId, restoredPhotos);
    setDisplayUrlMap(resolved);

    fetchEventAiConfig(session.eventId)
      .then((cfg) => setAllowShowAll(cfg.allowShowAll))
      .catch(() => {});
  }, []);

  const runSilentManifestCheck = useCallback(async (sessionArg = null, { force = false } = {}) => {
    const session = sessionArg || (await loadActiveSession());
    const hasDescriptor = Array.isArray(session?.descriptor) && session.descriptor.length > 0;
    if (!session || !session.eventId || (!hasDescriptor && !session.hasShownAll)) {
      return;
    }

    const now = Date.now();
    if (isCheckingUpdatesRef.current) return;
    if (!force && now - lastCheckAttemptRef.current < 5000) return;

    isCheckingUpdatesRef.current = true;
    lastCheckAttemptRef.current = now;
    setIsCheckingUpdates(true);

    try {
      const source = await resolveEventSource(session.eventId);
      if (source.type !== 'manifest' || !source.manifest) {
        return;
      }

      const manifestUpdatedMs = source.manifest.updatedAt
        ? new Date(source.manifest.updatedAt).getTime()
        : 0;
      const lastCheckedMs = session.lastCheckedAt
        ? new Date(session.lastCheckedAt).getTime()
        : 0;

      if (!manifestUpdatedMs || manifestUpdatedMs <= lastCheckedMs) {
        if (force) {
          setUpdateBanner({
            tone: 'info',
            text: 'Your gallery is already up to date.',
          });
        }
        return;
      }

      let freshMatchUrls = [];
      let checkedThrough = source.manifest.updatedAt || new Date().toISOString();

      if (hasDescriptor) {
        const data = await matchAiFaces({
          eventId: session.eventId,
          manifestUrl: source.url,
          selfieVector: session.descriptor,
          since: session.lastCheckedAt || undefined,
        });

        const returned = Array.isArray(data.newPhotos)
          ? data.newPhotos
          : Array.isArray(data.photos)
            ? data.photos
            : [];
        const existingMatchSet = new Set(session.matchedUrls || []);
        freshMatchUrls = Array.from(new Set(returned.filter((u) => u && !existingMatchSet.has(u))));
        checkedThrough = data.checkedThrough || checkedThrough;
      }

      let freshAllUrls = [];
      if (session.hasShownAll) {
        const unreadBatches = (source.manifest.batches || []).filter((batch) => {
          if (!lastCheckedMs || !batch?.createdAt) return true;
          const batchMs = new Date(batch.createdAt).getTime();
          return Number.isNaN(batchMs) || batchMs > lastCheckedMs;
        });

        if (unreadBatches.length > 0) {
          const unreadBatchUrls = await fetchBatchPhotoUrls(unreadBatches);
          const existingAllSet = new Set(session.allEventUrls || []);
          freshAllUrls = Array.from(new Set(unreadBatchUrls.filter((u) => u && !existingAllSet.has(u))));
        }
      }

      const mergedMatchedUrls =
        freshMatchUrls.length > 0
          ? [...freshMatchUrls, ...(session.matchedUrls || [])]
          : session.matchedUrls || [];
      const mergedAllEventUrls = session.hasShownAll
        ? [...freshAllUrls, ...(session.allEventUrls || [])]
        : session.allEventUrls || [];

      const activeFreshUrls = session.hasShownAll ? freshAllUrls : freshMatchUrls;

      if (freshMatchUrls.length > 0 || freshAllUrls.length > 0) {
        const urlsToCache = Array.from(new Set([...freshMatchUrls, ...freshAllUrls]));
        const nextNewBadges = activeFreshUrls.length > 0 ? activeFreshUrls : session.newUrls || [];
        const updatedSession = await saveActiveSession({
          ...session,
          matchedUrls: mergedMatchedUrls,
          allEventUrls: mergedAllEventUrls,
          newUrls: nextNewBadges,
          lastCheckedAt: checkedThrough,
          updatedAt: new Date().toISOString(),
        });

        setActiveSession(updatedSession);
        const displayedList = session.hasShownAll ? mergedAllEventUrls : mergedMatchedUrls;
        setMatchedPhotos(displayedList);
        setNewBadgeUrls(new Set(nextNewBadges));

        const addedCount = activeFreshUrls.length || freshMatchUrls.length;
        const msg = `${addedCount} new photo${addedCount === 1 ? '' : 's'} found and added!`;
        setUpdateBanner({ tone: 'success', text: msg });
        setPushToast(msg);
        setTimeout(() => setPushToast(null), 5000);

        Haptics.notification({ type: NotificationType.Success }).catch(() => {});

        await cacheMatchedPhotos(session.eventId, urlsToCache);
        const resolved = await resolveCachedPhotoUrls(session.eventId, displayedList);
        setDisplayUrlMap(resolved);
      } else {
        const updatedSession = await saveActiveSession({
          ...session,
          lastCheckedAt: checkedThrough,
          updatedAt: new Date().toISOString(),
        });
        setActiveSession(updatedSession);
        setUpdateBanner({
          tone: 'info',
          text: 'Checked new photos — no new photos of you in this upload yet.',
        });
      }
    } catch (err) {
      console.warn('Silent manifest check failed:', err);
      if (force) {
        setUpdateBanner({
          tone: 'error',
          text: err.message || 'Could not check for new photos right now.',
        });
      }
    } finally {
      isCheckingUpdatesRef.current = false;
      setIsCheckingUpdates(false);
    }
  }, []);

  // Reactive route/query handling + active per-event session hydration
  useEffect(() => {
    let cancelled = false;

    const syncRouteAndSession = async () => {
      const session = await loadActiveSession();
      if (cancelled) return;

      if (session) {
        await hydrateFromSession(session);
        if (cancelled) return;

        if (urlEventId && urlEventId.toLowerCase() !== session.eventId.toLowerCase()) {
          setSwitchModal({ oldEventId: session.eventId, newEventId: urlEventId });
        } else {
          setSwitchModal(null);
          runSilentManifestCheck(session);
        }
      } else {
        setActiveSession(null);
        setSwitchModal(null);
        if (urlEventId) {
          setEventId(urlEventId);
          setErrorMsg('');
        }
      }
    };

    syncRouteAndSession();

    return () => {
      cancelled = true;
    };
  }, [urlEventId, location.key, hydrateFromSession, runSilentManifestCheck]);

  // Listen for app resume, tab visibility, and foreground push notifications
  useEffect(() => {
    const handleResumeCheck = async () => {
      const session = await loadActiveSession();
      if (session && (!urlEventId || urlEventId.toLowerCase() === session.eventId.toLowerCase())) {
        runSilentManifestCheck(session);
      }
    };

    const handleVisibility = () => {
      if (!document.hidden) {
        handleResumeCheck();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    let appStateHandlePromise = null;
    if (Capacitor.isNativePlatform()) {
      appStateHandlePromise = CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          handleResumeCheck();
        }
      }).catch(() => null);
    }

    const removePushListener = addAiPushForegroundListener((notification) => {
      const notifEventId = notification?.data?.eventId;
      loadActiveSession().then((session) => {
        if (
          session &&
          (!notifEventId || String(notifEventId).toLowerCase() === session.eventId.toLowerCase())
        ) {
          runSilentManifestCheck(session, { force: true });
        }
      });
    });

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      removePushListener();
      if (appStateHandlePromise) {
        appStateHandlePromise.then((handle) => {
          if (handle && typeof handle.remove === 'function') {
            handle.remove().catch(() => {});
          }
        });
      }
    };
  }, [urlEventId, runSilentManifestCheck]);

  const processImageCapture = useCallback(async (dataUrl) => {
    try {
      setStatus('analyzing');
      Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
      const img = new Image();
      img.src = dataUrl;
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = rej;
      });

      // Yield main thread so 'Analyzing' UI paints before WebGL locks the frame
      await new Promise((r) => setTimeout(r, 150));

      const descriptor = await extractSingleFace(img);
      if (!descriptor) throw new Error('No face detected. Try a clearer, well-lit photo.');
      img.src = '';

      setStatus('fetching');
      let source = resolvedSourceRef.current;
      const cleanId = (activeEventIdRef.current || eventId || '').trim();
      if (!source || source.resolvedEventId.toLowerCase() !== cleanId.toLowerCase()) {
        source = await resolveEventSource(cleanId);
        resolvedSourceRef.current = source;
      }

      const resolvedEventId = source.resolvedEventId;
      activeEventIdRef.current = resolvedEventId;
      const vectorArray = Array.from(descriptor);

      // Fire-and-forget scan metric
      trackAiEventMetric(resolvedEventId, 'scan');

      const payload =
        source.type === 'manifest'
          ? {
              eventId: resolvedEventId,
              manifestUrl: source.url,
              selfieVector: vectorArray,
            }
          : {
              eventId: resolvedEventId,
              indexUrl: source.url,
              selfieVector: vectorArray,
            };

      // Immediately start background face matching + caching
      const matchPromise = (async () => {
        const data = await matchAiFaces(payload);
        const photos = Array.from(new Set((data.photos || data.newPhotos || []).filter(Boolean)));
        const checkedThrough =
          data.checkedThrough || source.manifest?.updatedAt || new Date().toISOString();

        // Clear any stale prior session before saving the newly active event
        await clearActiveSession();

        let pushToken = null;
        if (Capacitor.isNativePlatform() && pushOptIn) {
          pushToken = await registerAiEventPush(resolvedEventId);
        }

        const saved = await saveActiveSession({
          eventId: resolvedEventId,
          descriptor: vectorArray,
          matchedUrls: photos,
          newUrls: [],
          hasShownAll: false,
          allEventUrls: [],
          downloadedUrls: [],
          lastCheckedAt: checkedThrough,
          updatedAt: new Date().toISOString(),
          pushToken,
        });

        // Cache matched photos off-heap in background so reopen renders instantaneously
        if (photos.length > 0) {
          cacheMatchedPhotos(resolvedEventId, photos).then(async () => {
            const resolvedMap = await resolveCachedPhotoUrls(resolvedEventId, photos);
            setDisplayUrlMap(resolvedMap);
          });
        }

        return { resolvedEventId, saved, photos };
      })();

      const existingLeadProfile = savedLeadProfile || (await loadSavedLeadProfile());

      if (existingLeadProfile) {
        const nameCheck = validateLeadName(existingLeadProfile.name);
        const phoneCheck = validateLeadPhone(existingLeadProfile.phone);

        if (nameCheck.valid && phoneCheck.valid) {
          setSavedLeadProfile(existingLeadProfile);
          try {
            await submitAiLead({
              ...existingLeadProfile,
              eventId: resolvedEventId,
              source: 'ai_guest',
            });
            const result = await matchPromise;
            applyMatchedGalleryState(result.resolvedEventId, result.saved, result.photos);
            return;
          } catch (leadErr) {
            // If backend rejected a stale cached profile (400), clear it and re-open gate cleanly
            if (leadErr?.status >= 400 && leadErr?.status < 500) {
              await clearSavedLeadProfile();
              setSavedLeadProfile(null);
            } else {
              // Network/transient outage fallback: still allow photo reveal
              const result = await matchPromise;
              applyMatchedGalleryState(result.resolvedEventId, result.saved, result.photos);
              return;
            }
          }
        } else {
          await clearSavedLeadProfile();
          setSavedLeadProfile(null);
        }
      }

      // New guest: show luxury Lead Gate while background match runs
      setBgMatchState('matching');
      setLeadError('');
      pendingMatchRef.current = { promise: matchPromise, eventId: resolvedEventId };
      matchPromise.then(
        () => setBgMatchState('ready'),
        () => setBgMatchState('error')
      );
      setStatus('lead_gate');
    } catch (err) {
      console.error(err);
      Haptics.notification({ type: NotificationType.Error }).catch(() => {});
      setStatus('error');
      setErrorMsg(`Error: ${err.message}`);
    }
  }, [eventId, pushOptIn, savedLeadProfile, applyMatchedGalleryState]);

  const handleLeadGateSubmit = async (e) => {
    e.preventDefault();
    setLeadError('');

    const nameCheck = validateLeadName(leadForm.name);
    if (!nameCheck.valid) {
      setLeadError(nameCheck.error);
      return;
    }

    const phoneCheck = validateLeadPhone(leadForm.phone);
    if (!phoneCheck.valid) {
      setLeadError(phoneCheck.error);
      return;
    }

    setIsSubmittingLead(true);
    try {
      const targetEventId = pendingMatchRef.current?.eventId || activeEventIdRef.current || eventId;
      const profile = {
        name: nameCheck.cleaned,
        phone: phoneCheck.cleaned,
        shootInterest: leadForm.shootInterest || '',
        eventDate: leadForm.eventDate.trim(),
        marketingOptIn: Boolean(leadForm.marketingOptIn),
      };

      try {
        await submitAiLead({
          ...profile,
          eventId: targetEventId,
          source: 'ai_guest',
        });
      } catch (leadErr) {
        // Never swallow backend 4xx validation errors or cache rejected profiles
        if (leadErr?.status >= 400 && leadErr?.status < 500) {
          setLeadError(leadErr.message || 'Please check your name and WhatsApp number.');
          return;
        }
        // On transient network failures only, keep flow unblocked while logging error
        console.warn('submitAiLead network warning:', leadErr);
      }

      await saveLeadProfile(profile);
      setSavedLeadProfile(profile);

      if (pendingMatchRef.current?.promise) {
        const result = await pendingMatchRef.current.promise;
        pendingMatchRef.current = null;
        applyMatchedGalleryState(result.resolvedEventId, result.saved, result.photos);
      } else {
        setStatus('complete');
      }
    } catch (err) {
      console.error(err);
      Haptics.notification({ type: NotificationType.Error }).catch(() => {});
      setStatus('error');
      setErrorMsg(`Error: ${err.message}`);
    } finally {
      setIsSubmittingLead(false);
    }
  };

  const handleSwitchGuestProfile = async () => {
    await clearSavedLeadProfile();
    setSavedLeadProfile(null);
    setLeadForm({
      name: '',
      phone: '',
      shootInterest: '',
      eventDate: '',
      marketingOptIn: true,
    });
  };

  const handleAutoCapture = useCallback(() => {
    if (!videoRef.current) return;
    Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
    const canvas = document.createElement('canvas');
    canvas.width = videoRef.current.videoWidth;
    canvas.height = videoRef.current.videoHeight;
    const ctx = canvas.getContext('2d');

    // Mirror draw for front camera
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);

    closeCamera();

    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    processImageCapture(dataUrl);
  }, [closeCamera, processImageCapture]);

  // Live Camera tracking Loop
  useEffect(() => {
    if (isCameraOpen && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      let lastTime = 0;

      const loop = async (time) => {
        if (!isCameraOpen) return;

        if (time - lastTime < 100) {
          requestRef.current = requestAnimationFrame(loop);
          return;
        }
        lastTime = time;

        if (videoRef.current && videoRef.current.readyState === 4) {
          try {
            const detection = await detectLiveFaceBox(videoRef.current);
            if (!detection) {
              setCameraMsg('Face not found. Look into the camera.');
              setCameraProgress(0);
              goodFramesCount.current = 0;
            } else {
              const { box, score } = detection;
              const vW = videoRef.current.videoWidth;
              const vH = videoRef.current.videoHeight;

              const boxW = (box.width / vW) * 100;
              const boxX = (box.x / vW) * 100 + boxW / 2;
              const boxY = (box.y / vH) * 100 + ((box.height / vH) * 100) / 2;

              let isGood = true;

              if (score < 0.55) {
                setCameraMsg('Poor lighting or angle. Face the camera clearly.');
                isGood = false;
              } else if (boxW < 18) {
                setCameraMsg('Too far! Move closer for better quality.');
                isGood = false;
              } else if (boxW > 60) {
                setCameraMsg('Too close! Move slightly back.');
                isGood = false;
              } else if (Math.abs(boxX - 50) > 15 || Math.abs(boxY - 50) > 18) {
                setCameraMsg('Center your face in the oval.');
                isGood = false;
              }

              if (isGood) {
                setCameraMsg('Perfect! Hold still...');
                goodFramesCount.current += 1;
                setCameraProgress(Math.min((goodFramesCount.current / 18) * 100, 100));

                if (goodFramesCount.current >= 18) {
                  cancelAnimationFrame(requestRef.current);
                  handleAutoCapture();
                  return;
                }
              } else {
                goodFramesCount.current = 0;
                setCameraProgress(0);
              }
            }
          } catch {
            // Keep tracking loop resilient on transient detection errors
          }
        }
        requestRef.current = requestAnimationFrame(loop);
      };

      videoRef.current.onloadedmetadata = () => {
        videoRef.current?.play();
        requestRef.current = requestAnimationFrame(loop);
      };
    }

    return () => {
      if (requestRef.current) cancelAnimationFrame(requestRef.current);
    };
  }, [isCameraOpen, handleAutoCapture]);

  // Auto-scroll to results after fresh scan
  useEffect(() => {
    if (status === 'complete' && matchedPhotos.length > 0 && shouldScrollResultsRef.current) {
      shouldScrollResultsRef.current = false;
      setTimeout(() => {
        resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 400);
    }
  }, [status, matchedPhotos.length]);

  // Lightbox keyboard nav
  useEffect(() => {
    if (selectedImageIdx === null) return;
    const handleKey = (e) => {
      if (e.key === 'Escape') setSelectedImageIdx(null);
      if (e.key === 'ArrowRight') setSelectedImageIdx((i) => Math.min(i + 1, matchedPhotos.length - 1));
      if (e.key === 'ArrowLeft') setSelectedImageIdx((i) => Math.max(i - 1, 0));
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [selectedImageIdx, matchedPhotos.length]);

  const handleTouchStart = (e) => {
    touchStartX.current = e.touches[0].clientX;
  };
  const handleTouchEnd = (e) => {
    const diff = touchStartX.current - e.changedTouches[0].clientX;
    if (Math.abs(diff) > 50) {
      if (diff > 0) setSelectedImageIdx((i) => Math.min(i + 1, matchedPhotos.length - 1));
      else setSelectedImageIdx((i) => Math.max(i - 1, 0));
    }
  };

  const getDisplayUrl = (remoteUrl) => displayUrlMap[remoteUrl] || remoteUrl;

  // Remove false positive photo
  const removePhoto = async (e, idxToRemove) => {
    e.stopPropagation();
    const removedUrl = matchedPhotos[idxToRemove];
    const nextPhotos = matchedPhotos.filter((_, idx) => idx !== idxToRemove);
    setMatchedPhotos(nextPhotos);

    setNewBadgeUrls((prev) => {
      const next = new Set(prev);
      next.delete(removedUrl);
      return next;
    });

    if (activeSession) {
      const nextNewUrls = (activeSession.newUrls || []).filter((u) => u !== removedUrl);
      const nextMatched = activeSession.hasShownAll
        ? (activeSession.matchedUrls || []).filter((u) => u !== removedUrl)
        : nextPhotos;
      const nextAllEventUrls = activeSession.hasShownAll
        ? nextPhotos
        : activeSession.allEventUrls || [];
      const updated = await saveActiveSession({
        ...activeSession,
        matchedUrls: nextMatched,
        allEventUrls: nextAllEventUrls,
        newUrls: nextNewUrls,
        updatedAt: new Date().toISOString(),
      }).catch(() => null);
      if (updated) setActiveSession(updated);
      await removeCachedPhoto(activeSession.eventId, removedUrl);
    }
  };

  // Reusable Watermark Helper (prefers cached local display URI, falls back to remote HTTPS)
  const applyWatermark = (primaryUrl, fallbackUrl = null) =>
    new Promise((resolve) => {
      const loadAndDraw = (srcUrl, allowFallback) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          const MAX_DIM = 1600;
          let width = img.width;
          let height = img.height;
          if (width > height && width > MAX_DIM) {
            height *= MAX_DIM / width;
            width = MAX_DIM;
          } else if (height > MAX_DIM) {
            width *= MAX_DIM / height;
            height = MAX_DIM;
          }

          const wm = new Image();
          wm.src = watermarkLogo;
          wm.onload = () => {
            const c = document.createElement('canvas');
            c.width = width;
            c.height = height;
            const ctx = c.getContext('2d');
            ctx.drawImage(img, 0, 0, width, height);
            const wmW = width * 0.15;
            const wmH = wm.height * (wmW / wm.width);
            const pad = width * 0.03;
            ctx.globalAlpha = 0.9;
            ctx.drawImage(wm, width - wmW - pad, height - wmH - pad, wmW, wmH);
            c.toBlob((b) => resolve(b), 'image/jpeg', 0.75);
          };
          wm.onerror = () => {
            const c = document.createElement('canvas');
            c.width = width;
            c.height = height;
            c.getContext('2d').drawImage(img, 0, 0, width, height);
            c.toBlob((b) => resolve(b), 'image/jpeg', 0.75);
          };
        };
        img.onerror = () => {
          if (allowFallback && fallbackUrl && fallbackUrl !== srcUrl) {
            loadAndDraw(fallbackUrl, false);
          } else {
            resolve(null);
          }
        };
        img.src = srcUrl;
      };

      loadAndDraw(primaryUrl, true);
    });

  // Download all with watermark
  const handleDownloadAll = async () => {
    if (matchedPhotos.length === 0) return;
    Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
    setDownloadStatus('downloading');
    setDownloadProgress({ current: 0, total: matchedPhotos.length, statusText: '' });

    try {
      const downloadedRemoteUrls = [];
      if (Capacitor.isNativePlatform()) {
        const blobItems = [];
        for (let idx = 0; idx < matchedPhotos.length; idx++) {
          const remoteUrl = matchedPhotos[idx];
          const blob = await applyWatermark(getDisplayUrl(remoteUrl), remoteUrl);
          if (blob) {
            blobItems.push({ blob, filename: `${eventId}_YogiStudio_Photo_${idx + 1}.jpg` });
            downloadedRemoteUrls.push(remoteUrl);
          }
          setDownloadProgress({ current: idx + 1, total: matchedPhotos.length, statusText: '' });
        }
        if (blobItems.length > 0) {
          const savedOk = await saveMultipleFilesHelper(blobItems, 'Yogi Studio Memories');
          if (savedOk === false) {
            downloadedRemoteUrls.length = 0;
          }
        }
      } else {
        const zip = new JSZip();
        for (let idx = 0; idx < matchedPhotos.length; idx++) {
          const remoteUrl = matchedPhotos[idx];
          const blob = await applyWatermark(getDisplayUrl(remoteUrl), remoteUrl);
          if (blob) {
            zip.file(`${eventId}_YogiStudio_Photo_${idx + 1}.jpg`, blob);
            downloadedRemoteUrls.push(remoteUrl);
          }
          setDownloadProgress({ current: idx + 1, total: matchedPhotos.length, statusText: '' });
        }
        setDownloadProgress({
          current: matchedPhotos.length,
          total: matchedPhotos.length,
          statusText: 'Zipping...',
        });
        const zipBlob = await zip.generateAsync({ type: 'blob' });
        saveAs(zipBlob, `${eventId}_YogiStudio_Memories.zip`);
      }

      if (downloadedRemoteUrls.length > 0) {
        trackAiEventMetric(activeSession?.eventId || eventId, 'download');
        const updatedSession = await markPhotosDownloaded(
          downloadedRemoteUrls,
          activeSession?.eventId || eventId
        ).catch(() => null);
        if (updatedSession) {
          setActiveSession(updatedSession);
          setDownloadedUrls(new Set(updatedSession.downloadedUrls || downloadedRemoteUrls));
        } else {
          setDownloadedUrls((prev) => new Set([...prev, ...downloadedRemoteUrls]));
        }
      }

      Haptics.notification({ type: NotificationType.Success }).catch(() => {});
      setDownloadStatus('done');
      setHasDownloaded(true);
      setShowPostDownloadModal(true);
      setTimeout(() => setDownloadStatus('idle'), 3000);
    } catch (err) {
      console.error(err);
      setDownloadStatus('idle');
    }
  };

  // Show All Event Images (supports both manifest.json batches and legacy face_index.json)
  const handleShowAllImages = async () => {
    const targetId = (activeEventIdRef.current || eventId || '').trim();
    if (!targetId) return;
    setIsLoadingAll(true);
    // Preserve intentional 15-second delay synced from main
    await new Promise((resolve) => setTimeout(resolve, 15000));

    setStatus('checking');
    setErrorMsg('');
    try {
      const source = await resolveEventSource(targetId);
      const resolvedEventId = source.resolvedEventId;
      let allUrls = [];

      if (source.type === 'manifest' && source.manifest) {
        allUrls = await fetchBatchPhotoUrls(source.manifest.batches || []);
      } else {
        const res = await fetch(source.url);
        if (!res.ok) throw new Error('Failed to load event photos.');
        const data = await res.json();
        allUrls = Array.from(new Set((data.photos || []).map((p) => p.photoUrl).filter(Boolean)));
      }

      const existingSession =
        activeSession && activeSession.eventId.toLowerCase() === resolvedEventId.toLowerCase()
          ? activeSession
          : await loadActiveSession().catch(() => null);
      const baseSession =
        existingSession && existingSession.eventId.toLowerCase() === resolvedEventId.toLowerCase()
          ? existingSession
          : {
              eventId: resolvedEventId,
              descriptor: [],
              matchedUrls: [],
              newUrls: [],
              downloadedUrls: [],
            };

      const nextCheckedAt =
        source.manifest?.updatedAt || baseSession.lastCheckedAt || new Date().toISOString();
      const savedSession = await saveActiveSession({
        ...baseSession,
        eventId: resolvedEventId,
        hasShownAll: true,
        allEventUrls: allUrls,
        lastCheckedAt: nextCheckedAt,
        updatedAt: new Date().toISOString(),
      });

      setActiveSession(savedSession);
      setEventId(resolvedEventId);
      activeEventIdRef.current = resolvedEventId;
      setMatchedPhotos(allUrls);
      setHasShownAll(true);
      setStatus('complete');

      cacheMatchedPhotos(resolvedEventId, allUrls).then(async () => {
        const resolved = await resolveCachedPhotoUrls(resolvedEventId, allUrls);
        setDisplayUrlMap(resolved);
      });

      setTimeout(() => {
        resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 400);
    } catch (err) {
      console.error(err);
      setErrorMsg('Failed to load images.');
      setStatus(activeSession ? 'complete' : 'idle');
    } finally {
      setIsLoadingAll(false);
    }
  };

  const triggerCamera = useCallback(
    async (overrideEventId = null) => {
      const rawCandidate = typeof overrideEventId === 'string' ? overrideEventId : eventId;
      const cleanTargetId = rawCandidate ? rawCandidate.trim() : '';
      if (!cleanTargetId) {
        setErrorMsg('Please enter an Event Code.');
        return;
      }

      activeEventIdRef.current = cleanTargetId;
      setEventId(cleanTargetId);
      setErrorMsg('');
      setUpdateBanner(null);
      setStatus('checking');
      setMatchedPhotos([]);
      setDisplayUrlMap({});
      setNewBadgeUrls(new Set());
      setDownloadedUrls(new Set());
      setHasShownAll(false);
      setHasDownloaded(false);

      try {
        const source = await resolveEventSource(cleanTargetId);
        resolvedSourceRef.current = source;
        activeEventIdRef.current = source.resolvedEventId;
        setEventId(source.resolvedEventId);

        const cfg = await fetchEventAiConfig(source.resolvedEventId);
        setAllowShowAll(cfg.allowShowAll);
      } catch (error) {
        setStatus('error');
        setErrorMsg(error.message || 'Event not found. Double-check your Event Code.');
        return;
      }

      setStatus('idle');

      // Android: Use native Capacitor Camera (getUserMedia isn't reliable in Android WebView)
      if (Capacitor.getPlatform() === 'android') {
        try {
          const image = await Camera.getPhoto({
            quality: 92,
            allowEditing: false,
            resultType: CameraResultType.DataUrl,
            source: CameraSource.Camera,
            direction: CameraDirection.Front,
            presentationStyle: 'fullscreen',
            saveToGallery: false,
          });
          if (image.dataUrl) {
            await processImageCapture(image.dataUrl);
          }
        } catch (err) {
          if (err?.message?.includes('cancelled') || err?.message?.includes('cancel')) {
            setStatus('idle');
          } else {
            console.error('Native camera error:', err);
            setStatus('error');
            setErrorMsg('Camera error. Please try again or use the file upload.');
            fileInputRef.current?.click();
          }
        }
        return;
      }

      // Web / iOS: Live Yogi AI Camera Assistant
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user' },
        });
        streamRef.current = stream;
        setCameraMsg('Initializing AI engine...');
        setCameraProgress(0);
        goodFramesCount.current = 0;
        setIsCameraOpen(true);
      } catch {
        Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
        console.warn('Camera denied/unavailable. Falling back to file upload.');
        fileInputRef.current?.click();
      }
    },
    [eventId, processImageCapture]
  );

  const handleConfirmSwitchEvent = async () => {
    if (!switchModal) return;
    const nextEvent = switchModal.newEventId;
    const shouldAutoCam = Boolean(switchModal.autoTriggerCamera);
    await clearActiveSession();
    setSwitchModal(null);
    setActiveSession(null);
    setMatchedPhotos([]);
    setDisplayUrlMap({});
    setNewBadgeUrls(new Set());
    setDownloadedUrls(new Set());
    setUpdateBanner(null);
    setHasShownAll(false);
    setAllowShowAll(false);
    setHasDownloaded(false);
    setSelectedImageIdx(null);
    setErrorMsg('');
    setStatus('idle');
    setEventId(nextEvent);
    activeEventIdRef.current = nextEvent;
    resolvedSourceRef.current = null;

    if (shouldAutoCam && nextEvent) {
      await triggerCamera(nextEvent);
    }
  };

  const handleCancelSwitchEvent = () => {
    if (!switchModal) return;
    const oldEvent = switchModal.oldEventId;
    setSwitchModal(null);
    setSearchParams({ eventId: oldEvent }, { replace: true });
  };

  const handleRemoveFaceIndex = async () => {
    setIsRemovingIndex(true);
    Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
    try {
      await clearActiveSession();
      setActiveSession(null);
      setMatchedPhotos([]);
      setDisplayUrlMap({});
      setNewBadgeUrls(new Set());
      setDownloadedUrls(new Set());
      setHasShownAll(false);
      setAllowShowAll(false);
      setHasDownloaded(false);
      setUpdateBanner(null);
      setStatus('idle');
      setEventId('');
      activeEventIdRef.current = '';
      navigate('/');
    } finally {
      setIsRemovingIndex(false);
    }
  };

  const handleScannedQrRaw = useCallback(
    async (rawValue) => {
      const target = parseScannedQrTarget(rawValue);
      if (!target) {
        setErrorMsg('Unrecognized QR code. Scan a Yogi Studio event or photo selection QR code.');
        return;
      }

      setErrorMsg('');

      if (target.type === 'client') {
        Haptics.notification({ type: NotificationType.Success }).catch(() => {});
        navigate(target.route);
        return;
      }

      if (!target.eventId) {
        setErrorMsg('This QR code does not contain an Event Code.');
        return;
      }

      Haptics.notification({ type: NotificationType.Success }).catch(() => {});

      const existing = activeSession || (await loadActiveSession().catch(() => null));
      if (existing && existing.eventId) {
        if (existing.eventId.toLowerCase() === target.eventId.toLowerCase()) {
          await hydrateFromSession(existing);
          await runSilentManifestCheck(existing, { force: true });
          return;
        }
        setSwitchModal({
          oldEventId: existing.eventId,
          newEventId: target.eventId,
          autoTriggerCamera: true,
        });
        return;
      }

      setEventId(target.eventId);
      activeEventIdRef.current = target.eventId;
      await triggerCamera(target.eventId);
    },
    [activeSession, hydrateFromSession, navigate, runSilentManifestCheck, triggerCamera]
  );

  // Web QR camera decoding loop when modal is open
  useEffect(() => {
    if (!isWebQrOpen) return;

    let cancelled = false;
    let timerId = null;

    if (!qrDecoderRef.current) {
      qrDecoderRef.current = createWebQrDecoder();
    }

    const startAndLoop = async () => {
      if (qrVideoRef.current && qrStreamRef.current) {
        qrVideoRef.current.srcObject = qrStreamRef.current;
        try {
          await qrVideoRef.current.play();
        } catch {
          // Video playback may resolve automatically once metadata loads
        }
      }

      const tick = async () => {
        if (cancelled) return;
        if (qrVideoRef.current && qrStreamRef.current && qrDecoderRef.current) {
          try {
            const decoded = await qrDecoderRef.current.decodeVideoFrame(qrVideoRef.current);
            if (decoded && !cancelled) {
              closeWebQrScanner();
              await handleScannedQrRaw(decoded);
              return;
            }
          } catch {
            // Continue scanning frames
          }
        }
        if (!cancelled) {
          timerId = setTimeout(tick, 180);
        }
      };

      timerId = setTimeout(tick, 200);
    };

    startAndLoop();

    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    };
  }, [isWebQrOpen, closeWebQrScanner, handleScannedQrRaw]);

  const handleScanQrClick = async () => {
    if (isProcessing || isQrScanning) return;
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    setErrorMsg('');

    if (Capacitor.isNativePlatform()) {
      setIsQrScanning(true);
      try {
        const scanned = await scanNativeQrCode();
        if (scanned) {
          await handleScannedQrRaw(scanned);
        }
      } catch (err) {
        setErrorMsg(err?.message || 'Unable to open QR scanner.');
      } finally {
        setIsQrScanning(false);
      }
      return;
    }

    setWebQrError('');
    if (!qrDecoderRef.current) {
      qrDecoderRef.current = createWebQrDecoder();
    }

    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error('Live camera is unavailable in this browser. Upload a QR photo instead.');
      }
      let stream = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true });
      }
      qrStreamRef.current = stream;
      setHasWebQrStream(true);
      setIsWebQrOpen(true);
    } catch (err) {
      qrStreamRef.current = null;
      setHasWebQrStream(false);
      setWebQrError(
        err?.message ||
          'Camera access was denied or unavailable. You can still upload a QR code image below.'
      );
      setIsWebQrOpen(true);
    }
  };

  const handleQrImageUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      if (!qrDecoderRef.current) {
        qrDecoderRef.current = createWebQrDecoder();
      }
      const decoded = await qrDecoderRef.current.decodeImageFile(file);
      if (!decoded) {
        setWebQrError('No QR code found in that image. Try a clearer crop.');
        return;
      }
      closeWebQrScanner();
      await handleScannedQrRaw(decoded);
    } catch {
      setWebQrError('Could not read QR code from that image.');
    }
  };

  const handleFileCapture = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    e.target.value = '';
    try {
      const dataUrl = await new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = (ev) => res(ev.target.result);
        r.onerror = rej;
        r.readAsDataURL(file);
      });
      await processImageCapture(dataUrl);
    } catch (err) {
      console.error(err);
      setStatus('error');
      setErrorMsg(err.message || 'Something went wrong.');
    }
  };

  // Derived state
  const steps = [
    { id: 'upload', label: 'Selfie', icon: CameraIcon },
    { id: 'analyze', label: 'Analysing', icon: Sparkles },
    { id: 'search', label: 'Searching', icon: Search },
    { id: 'results', label: 'Found', icon: Heart },
  ];
  const activeStep =
    status === 'idle' || status === 'error'
      ? -1
      : status === 'capturing'
        ? 0
        : status === 'analyzing'
          ? 1
          : status === 'fetching'
            ? 2
            : status === 'complete'
              ? 3
              : -1;
  const isProcessing = ['checking', 'capturing', 'analyzing', 'fetching'].includes(status);
  const isComplete = status === 'complete';

  const titleWord1 = 'Find Your';
  const titleWord2 = 'Moments';

  /* ═══════════════════════════════════════════════════════════
     RENDER
     ═══════════════════════════════════════════════════════════ */
  return (
    <div className="min-h-screen bg-[#020202] relative overflow-x-hidden">
      {/* Cinematic Background (Lightweight GPU-friendly gradients without SVG turbulence filter) */}
      <div className="fixed inset-0 pointer-events-none z-0">
        <div
          className="absolute -top-[200px] -right-[200px] w-[700px] h-[700px] rounded-full"
          style={{ background: 'radial-gradient(circle, rgba(212,160,23,0.06) 0%, transparent 60%)' }}
        />
        <div
          className="absolute -bottom-[200px] -left-[200px] w-[600px] h-[600px] rounded-full"
          style={{ background: 'radial-gradient(circle, rgba(245,158,11,0.04) 0%, transparent 60%)' }}
        />
        <div
          className="absolute top-1/3 left-1/2 -translate-x-1/2 w-[500px] h-[500px] rounded-full"
          style={{ background: 'radial-gradient(circle, rgba(255,215,0,0.04) 0%, transparent 60%)' }}
        />

        <div
          className="absolute inset-0 opacity-[0.025]"
          style={{
            backgroundImage: `
              linear-gradient(rgba(255,215,0,0.15) 1px, transparent 1px),
              linear-gradient(90deg, rgba(255,215,0,0.15) 1px, transparent 1px)
            `,
            backgroundSize: '80px 80px',
          }}
        />
      </div>

      {/* Floating Toast for New Push / New Batch Matches */}
      <AnimatePresence>
        {pushToast && (
          <motion.div
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className="fixed top-20 left-1/2 -translate-x-1/2 z-[70] px-5 py-3 rounded-full bg-gold text-black font-semibold text-sm shadow-[0_10px_40px_rgba(212,175,55,0.4)] flex items-center gap-2"
          >
            <Sparkles className="w-4 h-4" />
            <span>{pushToast}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="relative z-10 pt-32 md:pt-24 pb-20 px-4 md:px-6 flex flex-col items-center min-h-screen">
        {/* Back */}
        <motion.button
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          onClick={() => navigate(-1)}
          className="fixed top-20 md:top-6 left-4 md:left-8 z-20 flex items-center gap-2 text-gray-600 hover:text-white transition-all bg-black/60 backdrop-blur-2xl rounded-full px-4 py-2 border border-zinc-800/40 hover:border-gold/20"
        >
          <ArrowLeft className="w-4 h-4" />
          <span className="text-sm hidden md:inline">Back</span>
        </motion.button>

        {/* Hero Section */}
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.9 }}
          className="w-full max-w-lg mx-auto text-center mb-6 pt-2"
        >
          <div className="relative w-28 h-28 mx-auto mb-8">
            <OrbitalRing radius={52} duration={12} delay={0} dotSize={4} color="gold" />
            <OrbitalRing radius={44} duration={8} delay={1} dotSize={3} color="white" />
            <OrbitalRing radius={60} duration={18} delay={0.5} dotSize={3} color="gold" />

            <motion.div
              animate={{ scale: [1, 1.6, 1], opacity: [0.1, 0, 0.1] }}
              transition={{ duration: 3, repeat: Infinity }}
              className="absolute inset-2 bg-gold/20 rounded-2xl blur-md"
            />

            <motion.div
              initial={{ scale: 0, rotateY: 180 }}
              animate={{ scale: 1, rotateY: 0 }}
              transition={{ type: 'spring', stiffness: 150, damping: 15, delay: 0.2 }}
              className="absolute inset-4 bg-[#080808] rounded-2xl flex items-center justify-center border border-gold/20 shadow-[0_0_50px_rgba(255,215,0,0.08),inset_0_1px_0_rgba(255,255,255,0.05)]"
            >
              <ScanLine />
              <motion.div animate={{ scale: [1, 1.08, 1] }} transition={{ duration: 3, repeat: Infinity }}>
                <ScanFaceIcon className="w-10 h-10 text-gold drop-shadow-[0_0_10px_rgba(255,215,0,0.3)]" />
              </motion.div>
            </motion.div>
          </div>

          <h1 className="text-3xl md:text-5xl font-serif text-white mb-4 tracking-tight leading-tight">
            <span className="block">
              {titleWord1.split('').map((char, i) => (
                <motion.span
                  key={i}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.35 + i * 0.03, duration: 0.35 }}
                  className="inline-block"
                  style={{ marginRight: char === ' ' ? '0.3em' : '0' }}
                >
                  {char}
                </motion.span>
              ))}
            </span>
            <motion.span
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.7, duration: 0.6, ease: 'easeOut' }}
              className="block mt-1"
            >
              <span className="relative inline-block">
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-amber-300 via-gold to-amber-400">
                  {titleWord2}
                </span>
                <motion.span
                  animate={{ scaleX: [0, 1, 1, 0], originX: ['0%', '0%', '100%', '100%'] }}
                  transition={{ duration: 4, repeat: Infinity, ease: 'easeInOut', times: [0, 0.3, 0.7, 1] }}
                  className="absolute -bottom-1 left-0 right-0 h-[2px] bg-gradient-to-r from-amber-400 via-gold to-amber-300"
                />
              </span>
            </motion.span>
          </h1>

          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.9 }}
            className="text-gray-600 text-sm md:text-base max-w-[280px] mx-auto leading-relaxed"
          >
            One selfie. Every photo of you. Instantly.
          </motion.p>
        </motion.div>

        {/* Progress Steps */}
        <AnimatePresence>
          {activeStep >= 0 && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto', marginBottom: 20 }}
              exit={{ opacity: 0, height: 0, marginBottom: 0 }}
              className="w-full max-w-xs mx-auto overflow-hidden"
            >
              <div className="flex items-center justify-between">
                {steps.map((step, idx) => {
                  const StepIcon = step.icon;
                  const isActive = idx === activeStep;
                  const isDone = idx < activeStep;
                  return (
                    <div key={step.id} className="flex flex-col items-center flex-1 relative">
                      {idx > 0 && <div className="absolute top-4 -left-1/2 right-1/2 h-[1px] bg-zinc-800/60" />}
                      {idx > 0 && isDone && (
                        <motion.div
                          initial={{ scaleX: 0 }}
                          animate={{ scaleX: 1 }}
                          className="absolute top-4 -left-1/2 right-1/2 h-[1px] bg-gold origin-left z-[1]"
                          transition={{ duration: 0.5 }}
                        />
                      )}
                      <motion.div
                        animate={
                          isActive
                            ? {
                                scale: [1, 1.2, 1],
                                boxShadow: [
                                  '0 0 0px rgba(255,215,0,0)',
                                  '0 0 25px rgba(255,215,0,0.25)',
                                  '0 0 0px rgba(255,215,0,0)',
                                ],
                              }
                            : {}
                        }
                        transition={isActive ? { duration: 2, repeat: Infinity } : {}}
                        className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center transition-all duration-500 ${
                          isDone
                            ? 'bg-gold text-black'
                            : isActive
                              ? 'bg-gold/15 text-gold border-2 border-gold/50'
                              : 'bg-zinc-900/60 text-zinc-700 border border-zinc-800/60'
                        }`}
                      >
                        {isDone ? <CheckCircle2 className="w-4 h-4" /> : <StepIcon className="w-3.5 h-3.5" />}
                      </motion.div>
                      <span
                        className={`text-[10px] mt-1.5 font-medium transition-colors duration-500 ${
                          isDone ? 'text-gold' : isActive ? 'text-white' : 'text-zinc-700'
                        }`}
                      >
                        {step.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Main Card */}
        <TiltCard className="w-full max-w-lg mx-auto" disabled={isComplete}>
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.25, duration: 0.6, ease: 'easeOut' }}
          >
            <div className="relative rounded-[28px] transition-all duration-500">
              <div className="relative bg-[#0a0a0a] rounded-[28px] p-5 md:p-8 overflow-hidden border border-zinc-800/40">
                <div className="absolute inset-0 bg-gradient-to-b from-gold/[0.02] to-transparent pointer-events-none rounded-[27px]" />
                <div className="absolute inset-0 rounded-[27px] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] pointer-events-none" />

                <div className="relative space-y-5">
                  <div>
                    <label className="block text-[10px] font-bold text-gray-600 mb-2.5 uppercase tracking-[0.25em]">
                      Event Code
                    </label>
                    <div className={isComplete ? 'relative group' : 'flex items-center gap-2.5'}>
                      <div className="relative group flex-1">
                        <input
                          type="text"
                          value={eventId}
                          onChange={(e) => setEventId(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && eventId && !isProcessing && !isComplete) {
                              e.preventDefault();
                              triggerCamera();
                            }
                          }}
                          placeholder="Enter your event code"
                          className="w-full bg-[#050505] border border-zinc-800/60 rounded-xl px-4 py-3.5 pr-11 text-white text-base focus:outline-none focus:border-gold/30 focus:shadow-[0_0_0_3px_rgba(255,215,0,0.04),0_0_25px_rgba(255,215,0,0.04)] transition-all placeholder:text-zinc-800 tracking-wide group-hover:border-zinc-700/80 disabled:opacity-60"
                          disabled={isProcessing || isComplete}
                        />
                        <AnimatePresence>
                          {eventId && (
                            <motion.div
                              initial={{ scale: 0, rotate: -90 }}
                              animate={{ scale: 1, rotate: 0 }}
                              exit={{ scale: 0, rotate: 90 }}
                              className="absolute right-3 top-1/2 -translate-y-1/2"
                            >
                              <div className="w-6 h-6 bg-gold/10 rounded-full flex items-center justify-center border border-gold/20 shadow-[0_0_10px_rgba(255,215,0,0.1)]">
                                <CheckCircle2 className="w-3 h-3 text-gold" />
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </div>

                      {!isComplete && (
                        <motion.button
                          type="button"
                          whileTap={!isProcessing && !isQrScanning ? { scale: 0.94 } : {}}
                          onClick={handleScanQrClick}
                          disabled={isProcessing || isQrScanning}
                          title="Scan Event QR Code"
                          aria-label="Scan Event QR Code"
                          className="flex-shrink-0 h-[50px] px-3.5 rounded-xl bg-gold/10 hover:bg-gold/20 border border-gold/35 hover:border-gold/60 text-gold flex items-center justify-center gap-1.5 transition-all shadow-[0_0_20px_rgba(212,175,55,0.08)] disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          {isQrScanning ? (
                            <Loader2 className="w-5 h-5 animate-spin" />
                          ) : (
                            <QrCode className="w-5 h-5" />
                          )}
                          <span className="text-xs font-semibold tracking-wide hidden sm:inline">
                            Scan QR
                          </span>
                        </motion.button>
                      )}
                    </div>
                  </div>

                  {/* Push opt-in toggle before scanning */}
                  {!isComplete && (
                    <label className="flex items-start gap-3 p-3.5 rounded-xl bg-[#050505] border border-zinc-800/60 cursor-pointer hover:border-gold/30 transition-colors">
                      <input
                        type="checkbox"
                        checked={pushOptIn}
                        onChange={(e) => setPushOptIn(e.target.checked)}
                        disabled={isProcessing}
                        className="mt-0.5 h-4 w-4 rounded accent-[#d4af37] cursor-pointer"
                      />
                      <div className="text-left">
                        <span className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
                          <Bell className="w-3.5 h-3.5 text-gold" />
                          Notify me when new photos arrive
                        </span>
                        <span className="block text-[11px] text-zinc-500 mt-0.5">
                          {Capacitor.isNativePlatform()
                            ? 'Receive an alert when the photographer uploads new batches. Your selfie vector stays strictly on this device.'
                            : 'Saves your face vector on this device for instant new-batch checks (push alerts available on mobile app).'}
                        </span>
                      </div>
                    </label>
                  )}

                  {savedLeadProfile && !isComplete && (
                    <div className="flex items-center justify-between px-3.5 py-2 rounded-xl bg-zinc-900/50 border border-zinc-800/70 text-[11px] text-zinc-400">
                      <span>
                        Guest profile: <strong className="text-zinc-200 font-medium">{savedLeadProfile.name}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={handleSwitchGuestProfile}
                        disabled={isProcessing}
                        className="text-gold hover:text-yellow-300 underline underline-offset-2 transition-colors disabled:opacity-50"
                      >
                        Not {savedLeadProfile.name.split(' ')[0]}? Switch
                      </button>
                    </div>
                  )}

                  {/* Error */}
                  <AnimatePresence>
                    {errorMsg && (
                      <motion.div
                        initial={{ opacity: 0, y: -8, height: 0 }}
                        animate={{ opacity: 1, y: 0, height: 'auto' }}
                        exit={{ opacity: 0, y: -8, height: 0 }}
                        className="p-3.5 bg-red-950/20 border border-red-900/30 rounded-xl text-red-400 text-sm flex items-start gap-2.5"
                      >
                        <X className="w-4 h-4 mt-0.5 flex-shrink-0 opacity-70" />
                        <span>{errorMsg}</span>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <input
                    type="file"
                    accept="image/*"
                    capture="user"
                    ref={fileInputRef}
                    className="hidden"
                    onChange={handleFileCapture}
                  />

                  {/* CTA / Active Session Controls */}
                  {!isComplete ? (
                    <motion.button
                      whileTap={!isProcessing ? { scale: 0.97 } : {}}
                      whileHover={!isProcessing && eventId ? { boxShadow: '0 0 40px rgba(255,215,0,0.12)' } : {}}
                      onClick={() => triggerCamera()}
                      disabled={isProcessing || !eventId}
                      className="w-full relative overflow-hidden rounded-xl py-4 font-semibold text-base flex flex-col items-center justify-center disabled:cursor-not-allowed transition-all duration-300 gap-1"
                      style={{
                        background: isProcessing
                          ? 'linear-gradient(135deg, #0a0a0a, #0f0f0f)'
                          : 'linear-gradient(135deg, #b8860b, #d4a017, #f0c040)',
                        color: isProcessing ? '#d4a017' : '#000',
                        opacity: !eventId ? 0.25 : 1,
                        border: isProcessing
                          ? '1px solid rgba(255,215,0,0.12)'
                          : '1px solid rgba(255,215,0,0.3)',
                      }}
                    >
                      {isProcessing && (
                        <motion.div
                          animate={{ x: ['-100%', '250%'] }}
                          transition={{ duration: 1.5, repeat: Infinity, ease: 'easeInOut' }}
                          className="absolute inset-y-0 w-1/4 bg-gradient-to-r from-transparent via-gold/8 to-transparent"
                        />
                      )}
                      <span className="flex items-center gap-2.5">
                        {status === 'idle' || status === 'error' ? (
                          <>
                            <CameraIcon className="w-5 h-5" /> Take Selfie &amp; Search
                          </>
                        ) : status === 'checking' ? (
                          <>
                            <Loader2 className="w-5 h-5 animate-spin" /> Verifying Event...
                          </>
                        ) : status === 'analyzing' ? (
                          <>
                            <Sparkles className="w-5 h-5 text-gold" /> AI Processing Face...
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-5 h-5 animate-pulse" /> Finding your moments...
                          </>
                        )}
                      </span>
                      {isProcessing && (
                        <motion.span
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 0.5 }}
                          className="text-[11px] font-normal"
                        >
                          {status === 'checking'
                            ? 'Connecting to Yogi Studio servers...'
                            : status === 'analyzing'
                              ? 'This may take a moment. Please wait...'
                              : 'Scanning the event gallery...'}
                        </motion.span>
                      )}
                    </motion.button>
                  ) : (
                    <div className="space-y-3">
                      <div className="w-full flex items-center justify-between gap-2 px-4 py-3.5 rounded-xl bg-[#050505] border border-emerald-900/40 text-emerald-400">
                        <div className="flex items-center gap-2.5">
                          <CheckCircle2 className="w-5 h-5 flex-shrink-0" />
                          <span className="font-medium text-sm">
                            {isCheckingUpdates ? 'Checking for new photos...' : 'Saved on this device'}
                          </span>
                        </div>
                        {activeSession?.pushToken && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-gold/10 text-gold border border-gold/20 flex items-center gap-1">
                            <Bell className="w-3 h-3" /> Alerts On
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          onClick={() => runSilentManifestCheck(activeSession, { force: true })}
                          disabled={isCheckingUpdates || !activeSession?.descriptor?.length}
                          className="w-full py-2.5 px-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-xs font-medium transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 text-gold ${isCheckingUpdates ? 'animate-spin' : ''}`} />
                          <span>{isCheckingUpdates ? 'Checking...' : 'Check for New Photos'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={handleRemoveFaceIndex}
                          disabled={isRemovingIndex}
                          className="w-full py-2.5 px-3 rounded-xl bg-red-950/30 hover:bg-red-900/40 border border-red-800/50 text-red-300 hover:text-white text-xs font-semibold transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                        >
                          {isRemovingIndex ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                          <span>Remove Face Index</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Privacy pill */}
                  <div className="flex justify-center pt-1">
                    <div className="flex items-center gap-1.5 bg-[#050505] rounded-full px-3.5 py-1.5 border border-zinc-900/80">
                      <Shield className="w-3 h-3 text-emerald-600/60" />
                      <span className="text-[10px] text-zinc-600">
                        Face vector stored locally on your device only
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </TiltCard>

        {/* Subtle status banner for silent batch check results */}
        <AnimatePresence>
          {updateBanner && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className={`w-full max-w-lg mx-auto mt-4 px-4 py-3 rounded-xl border text-xs sm:text-sm flex items-center justify-between gap-3 ${
                updateBanner.tone === 'success'
                  ? 'bg-emerald-950/30 border-emerald-800/50 text-emerald-300'
                  : updateBanner.tone === 'error'
                    ? 'bg-red-950/30 border-red-800/50 text-red-300'
                    : 'bg-zinc-900/70 border-zinc-800 text-zinc-300'
              }`}
            >
              <span>{updateBanner.text}</span>
              <button
                type="button"
                onClick={() => setUpdateBanner(null)}
                className="text-current opacity-60 hover:opacity-100"
              >
                <X className="w-4 h-4" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Results */}
        {status === 'complete' && matchedPhotos.length > 0 && (
          <div ref={resultsRef} className="w-full max-w-2xl mx-auto mt-12 scroll-mt-6">
            <div className="h-[1px] bg-gradient-to-r from-transparent via-gold/20 to-transparent mb-10" />

            {/* Results header */}
            <div className="text-center mb-10">
              <div className="relative w-16 h-16 mx-auto mb-5">
                <div className="relative w-full h-full bg-[#0a0a0a] rounded-full flex items-center justify-center border border-gold/15 shadow-[0_0_30px_rgba(255,215,0,0.06)]">
                  <Heart className="w-7 h-7 text-gold" />
                </div>
              </div>
              <h2 className="text-2xl md:text-4xl font-serif text-white mb-3 tracking-tight">
                We found{' '}
                <span className="text-transparent bg-clip-text bg-gradient-to-r from-gold to-amber-300 font-bold">
                  {matchedPhotos.length}
                </span>{' '}
                of your moments
              </h2>
              <p className="text-zinc-600 text-sm italic tracking-wide">
                &quot;Every smile, every glance — preserved forever.&quot;
              </p>
            </div>

            {/* Download & Remove actions */}
            <div className="flex flex-col items-center justify-center mb-8">
              <div className="flex items-center gap-2 text-zinc-400 mb-5 bg-zinc-900/50 px-4 py-2 rounded-full border border-zinc-800/80 shadow-lg">
                <Trash2 className="w-3.5 h-3.5 text-red-400" />
                <span className="text-xs font-medium tracking-wide">
                  Hint: Remove photos that aren&apos;t yours before downloading
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3">
                <button
                  onClick={handleDownloadAll}
                  disabled={downloadStatus !== 'idle'}
                  className="flex items-center gap-2.5 px-7 py-3 bg-[#0a0a0a] backdrop-blur-xl border border-zinc-800/60 rounded-full text-white font-medium hover:bg-gold hover:text-black hover:border-gold transition-all duration-300 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {downloadStatus === 'downloading' ? (
                    <div className="flex flex-col items-center justify-center w-full min-w-[200px] px-2 py-1">
                      <div className="flex items-center gap-2 mb-1.5">
                        <Loader2 className="w-4 h-4 animate-spin text-gold" />
                        <span className="text-sm font-medium">
                          {downloadProgress.statusText
                            ? downloadProgress.statusText
                            : `Downloading ${downloadProgress.current} / ${downloadProgress.total}`}
                        </span>
                      </div>
                      <div className="w-full bg-zinc-800 rounded-full h-1.5 overflow-hidden">
                        <div
                          className="h-full bg-gold transition-all duration-200"
                          style={{
                            width: `${downloadProgress.total > 0 ? (downloadProgress.current / downloadProgress.total) * 100 : 0}%`,
                          }}
                        />
                      </div>
                    </div>
                  ) : downloadStatus === 'done' ? (
                    <>
                      <CheckCircle2 className="w-4 h-4 text-green-500" />
                      <span>Memories Saved!</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span>Save All Memories</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleRemoveFaceIndex}
                  disabled={isRemovingIndex}
                  className="flex items-center gap-2 px-5 py-3 rounded-full bg-red-950/30 hover:bg-red-900/50 border border-red-800/50 text-red-300 hover:text-white text-sm font-medium transition-colors disabled:opacity-50"
                >
                  {isRemovingIndex ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Trash2 className="w-4 h-4" />
                  )}
                  <span>Remove Face Index</span>
                </button>
              </div>
            </div>

            {/* Masonry Gallery (No staggered Framer Motion delays so scrolling large galleries is silky smooth) */}
            <div className="flex gap-1.5 md:gap-3 w-full">
              {Array.from({ length: columnsCount }).map((_, colIdx) => (
                <div key={colIdx} className="flex-1 flex flex-col gap-1.5 md:gap-3">
                  {matchedPhotos
                    .map((url, idx) => ({ url, originalIdx: idx }))
                    .filter((_, idx) => idx % columnsCount === colIdx)
                    .map(({ url, originalIdx }) => {
                      const displaySrc = getDisplayUrl(url);
                      const isNewPhoto = newBadgeUrls.has(url);
                      const isDownloadedPhoto = downloadedUrls.has(url);
                      return (
                        <div
                          key={url}
                          className={`w-full rounded-xl md:rounded-2xl overflow-hidden cursor-pointer group relative transition-all hover:scale-[1.01] duration-300 bg-zinc-950 ${
                            isDownloadedPhoto
                              ? 'ring-2 ring-emerald-500 border border-emerald-400/70 shadow-[0_0_20px_rgba(16,185,129,0.25)]'
                              : 'shadow-[0_4px_20px_rgba(0,0,0,0.4)]'
                          }`}
                          onClick={() => setSelectedImageIdx(originalIdx)}
                        >
                          <img
                            src={displaySrc}
                            loading="lazy"
                            decoding="async"
                            alt={`Photo ${originalIdx + 1}`}
                            className="block w-full h-auto object-cover"
                            onError={(e) => {
                              if (e.currentTarget.src !== url) {
                                e.currentTarget.src = url;
                              }
                            }}
                          />

                          {/* Hover overlay */}
                          <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300" />

                          {/* Expand icon */}
                          <div className="absolute bottom-3 right-3 opacity-0 group-hover:opacity-100 transition-all duration-300 translate-y-2 group-hover:translate-y-0">
                            <div className="w-9 h-9 bg-black/40 backdrop-blur-xl rounded-full flex items-center justify-center border border-white/10 shadow-lg">
                              <Search className="w-4 h-4 text-white" />
                            </div>
                          </div>

                          {/* Downloaded badge */}
                          {isDownloadedPhoto && (
                            <div className="absolute bottom-2.5 left-2.5 z-10 pointer-events-none">
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold tracking-wide bg-emerald-500/90 text-black px-2.5 py-0.5 rounded-full shadow-[0_2px_10px_rgba(16,185,129,0.4)] backdrop-blur-sm">
                                Saved ✓
                              </span>
                            </div>
                          )}

                          {/* Remove Photo */}
                          <div className="absolute top-2.5 right-2.5 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition-opacity duration-300">
                            <button
                              onClick={(e) => removePhoto(e, originalIdx)}
                              className="w-8 h-8 bg-black/60 hover:bg-red-500/80 backdrop-blur-xl text-white rounded-full flex items-center justify-center border border-white/10 transition-colors"
                              aria-label="Remove photo"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          {/* New badge or Counter */}
                          {isNewPhoto ? (
                            <div className="absolute top-2.5 left-2.5">
                              <span className="text-[10px] font-bold uppercase tracking-wider bg-gold text-black px-2.5 py-0.5 rounded-full shadow-lg">
                                New
                              </span>
                            </div>
                          ) : (
                            <div className="absolute top-2.5 left-2.5 opacity-0 group-hover:opacity-100 transition-opacity duration-300">
                              <span className="text-[10px] bg-black/40 backdrop-blur-xl text-white/60 px-2.5 py-1 rounded-full border border-white/5 font-medium">
                                {originalIdx + 1} / {matchedPhotos.length}
                              </span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              ))}
            </div>

            {/* Bottom branding & CTA */}
            <div className="mt-10 text-center flex flex-col items-center">
              <div className="w-full h-[1px] bg-gradient-to-r from-transparent via-zinc-800/60 to-transparent mb-6" />

              {allowShowAll && (
                <div className="mb-8">
                  <button
                    onClick={handleShowAllImages}
                    disabled={hasShownAll || isLoadingAll}
                    className={`px-6 py-2.5 bg-zinc-900 border border-zinc-800 text-sm font-medium rounded-full transition-colors shadow-sm ${
                      hasShownAll
                        ? 'text-gray-600 opacity-50 grayscale cursor-not-allowed'
                        : 'text-gray-300 hover:bg-zinc-800'
                    }`}
                  >
                    {isLoadingAll ? (
                      <div className="flex items-center justify-center gap-2">
                        <Loader2 className="w-4 h-4 animate-spin text-gold" />
                        <span>Loading Photos...</span>
                      </div>
                    ) : (
                      'Show All Event Images'
                    )}
                  </button>
                </div>
              )}

              <AnimatePresence>
                {hasDownloaded && (
                  <motion.div
                    initial={{ opacity: 0, y: 20, height: 0 }}
                    animate={{ opacity: 1, y: 0, height: 'auto' }}
                    className="mb-8 overflow-hidden"
                  >
                    <h3 className="text-white font-serif text-xl md:text-2xl mb-4">Loved your photos?</h3>
                    <button
                      onClick={() => {
                        window.scrollTo(0, 0);
                        navigate('/');
                      }}
                      className="px-8 py-3 bg-gradient-to-r from-gold to-yellow-600 text-black font-medium rounded-full hover:scale-105 transition-all shadow-[0_0_30px_rgba(255,215,0,0.2)]"
                    >
                      Discover Yogi Studio
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>

              <p className="text-zinc-700 text-[11px] tracking-[0.15em] uppercase">
                Powered by Yogi Studio AI
              </p>
            </div>
          </div>
        )}

        {/* No matches */}
        {status === 'complete' && matchedPhotos.length === 0 && (
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="w-full max-w-lg mx-auto mt-10 text-center p-8 md:p-12 bg-[#080808] border border-zinc-900/60 rounded-3xl"
          >
            <div className="w-16 h-16 bg-zinc-900 rounded-full flex items-center justify-center mx-auto mb-4 border border-zinc-800">
              <ImageIcon className="w-7 h-7 text-zinc-700" />
            </div>
            <h3 className="text-lg font-serif text-white mb-2">No matches found yet</h3>
            <p className="text-gray-500 text-sm leading-relaxed max-w-xs mx-auto">
              We haven&apos;t spotted your face in the photos uploaded so far. Keep this event saved to check future uploads automatically, or remove your face index to rescan.
            </p>

            <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
              {allowShowAll && (
                <button
                  onClick={handleShowAllImages}
                  disabled={hasShownAll || isLoadingAll}
                  className={`px-6 py-2.5 bg-zinc-800 border border-zinc-700 text-sm font-medium rounded-full transition-colors shadow-sm w-full sm:w-auto ${
                    hasShownAll
                      ? 'text-gray-500 opacity-50 grayscale cursor-not-allowed'
                      : 'text-white hover:bg-zinc-700'
                  }`}
                >
                  {isLoadingAll ? (
                    <div className="flex items-center justify-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-white" />
                      <span>Loading Photos...</span>
                    </div>
                  ) : (
                    'View All Event Images'
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={handleRemoveFaceIndex}
                disabled={isRemovingIndex}
                className="px-6 py-2.5 rounded-full bg-red-950/40 hover:bg-red-900/50 border border-red-800/50 text-red-300 hover:text-white text-sm font-medium transition-colors w-full sm:w-auto flex items-center justify-center gap-2"
              >
                <Trash2 className="w-4 h-4" />
                <span>Remove Face Index</span>
              </button>
            </div>
          </motion.div>
        )}
      </div>

      {/* Switch Event 1-Tap Confirmation Modal */}
      <AnimatePresence>
        {switchModal && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 12 }}
              className="w-full max-w-md bg-[#0e0e0e] border border-gold/30 rounded-3xl p-6 text-center shadow-2xl"
            >
              <div className="w-12 h-12 rounded-full bg-gold/10 border border-gold/30 flex items-center justify-center mx-auto mb-4">
                <AlertTriangle className="w-6 h-6 text-gold" />
              </div>
              <h3 className="text-xl font-serif text-white mb-2">
                Replace saved {switchModal.oldEventId} photos &amp; switch to {switchModal.newEventId}?
              </h3>
              <p className="text-zinc-400 text-sm mb-6 leading-relaxed">
                This device keeps one active event at a time. Switching will clear your saved face index and cached photos for{' '}
                <span className="text-white font-medium">{switchModal.oldEventId}</span>.
              </p>
              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  onClick={handleCancelSwitchEvent}
                  className="flex-1 py-3 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-sm font-medium transition-colors"
                >
                  Keep {switchModal.oldEventId}
                </button>
                <button
                  type="button"
                  onClick={handleConfirmSwitchEvent}
                  className="flex-1 py-3 px-4 rounded-xl bg-gradient-to-r from-amber-500 via-gold to-amber-500 text-black text-sm font-bold hover:opacity-90 transition-opacity"
                >
                  Replace &amp; Switch
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Fullscreen Lightbox */}
      <AnimatePresence>
        {selectedImageIdx !== null && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 backdrop-blur-xl"
            onClick={() => setSelectedImageIdx(null)}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            {/* Top bar */}
            <div className="absolute top-0 left-0 right-0 p-4 flex items-center justify-between z-[60]">
              <div className="flex items-center gap-2">
                <span className="text-white/30 text-sm font-medium bg-white/5 backdrop-blur-sm px-3 py-1.5 rounded-full border border-white/5">
                  {selectedImageIdx + 1} / {matchedPhotos.length}
                </span>
                {downloadedUrls.has(matchedPhotos[selectedImageIdx]) && (
                  <span className="text-[11px] font-bold bg-emerald-500/90 text-black px-2.5 py-1 rounded-full shadow">
                    Saved ✓
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3">
                <button
                  disabled={isSingleDownloading}
                  className="p-2.5 bg-white/5 backdrop-blur-sm rounded-full text-white/60 hover:text-white hover:bg-white/10 transition-all border border-white/5 disabled:opacity-50"
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (isSingleDownloading) return;
                    setIsSingleDownloading(true);
                    try {
                      const remoteUrl = matchedPhotos[selectedImageIdx];
                      const displayUrl = getDisplayUrl(remoteUrl);
                      const blob = await applyWatermark(displayUrl, remoteUrl);
                      let savedOk = false;
                      if (blob) {
                        savedOk = await saveFileHelper(
                          blob,
                          `${eventId}_Photo_${selectedImageIdx + 1}.jpg`,
                          'Yogi Studio Photo'
                        );
                      } else {
                        const rawBlob = await fetch(remoteUrl).then((r) => r.blob());
                        savedOk = await saveFileHelper(
                          rawBlob,
                          `${eventId}_Photo_${selectedImageIdx + 1}.jpg`,
                          'Yogi Studio Photo'
                        );
                      }
                      if (savedOk !== false && remoteUrl) {
                        const updatedSession = await markPhotosDownloaded(
                          [remoteUrl],
                          activeSession?.eventId || eventId
                        ).catch(() => null);
                        if (updatedSession) {
                          setActiveSession(updatedSession);
                          setDownloadedUrls(
                            new Set(updatedSession.downloadedUrls || [remoteUrl])
                          );
                        } else {
                          setDownloadedUrls((prev) => new Set([...prev, remoteUrl]));
                        }
                        setHasDownloaded(true);
                      }
                      Haptics.notification({ type: NotificationType.Success }).catch(() => {});
                    } finally {
                      setIsSingleDownloading(false);
                    }
                  }}
                >
                  {isSingleDownloading ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <Download className="w-5 h-5" />
                  )}
                </button>
                <button
                  disabled={isSingleDownloading}
                  className="p-2.5 bg-white/5 backdrop-blur-sm rounded-full text-white/60 hover:text-white hover:bg-white/10 transition-all border border-white/5"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedImageIdx(null);
                  }}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Navigation arrows */}
            {selectedImageIdx > 0 && (
              <button
                className="absolute left-2 md:left-6 top-1/2 -translate-y-1/2 z-[60] p-2.5 md:p-3 bg-white/5 backdrop-blur-md rounded-full text-white/40 hover:text-white hover:bg-white/10 transition-all border border-white/5"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedImageIdx((i) => i - 1);
                }}
              >
                <ChevronLeft className="w-5 h-5 md:w-6 md:h-6" />
              </button>
            )}
            {selectedImageIdx < matchedPhotos.length - 1 && (
              <button
                className="absolute right-2 md:right-6 top-1/2 -translate-y-1/2 z-[60] p-2.5 md:p-3 bg-white/5 backdrop-blur-md rounded-full text-white/40 hover:text-white hover:bg-white/10 transition-all border border-white/5"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedImageIdx((i) => i + 1);
                }}
              >
                <ChevronRight className="w-5 h-5 md:w-6 md:h-6" />
              </button>
            )}

            {/* Image */}
            <AnimatePresence mode="wait">
              <motion.div
                key={selectedImageIdx}
                initial={{ scale: 0.93, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.93, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 350, damping: 30 }}
                className="absolute inset-0 w-full h-full flex items-center justify-center overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
                <TransformWrapper
                  initialScale={1}
                  minScale={1}
                  maxScale={5}
                  centerOnInit={true}
                  doubleClick={{ mode: 'zoomIn', step: 1.5 }}
                >
                  <TransformComponent
                    wrapperStyle={{ width: '100%', height: '100%' }}
                    contentStyle={{
                      width: '100%',
                      height: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <img
                      src={getDisplayUrl(matchedPhotos[selectedImageIdx])}
                      className="max-w-[100vw] max-h-[100vh] object-contain"
                      draggable={false}
                      onError={(e) => {
                        const fallback = matchedPhotos[selectedImageIdx];
                        if (fallback && e.currentTarget.src !== fallback) {
                          e.currentTarget.src = fallback;
                        }
                      }}
                    />
                  </TransformComponent>
                </TransformWrapper>
              </motion.div>
            </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Luxury Gold Lead Gate Overlay */}
      <AnimatePresence>
        {status === 'lead_gate' && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[85] flex items-center justify-center p-4 bg-black/90 backdrop-blur-md overflow-y-auto"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 16 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 16 }}
              transition={{ type: 'spring', damping: 24, stiffness: 280 }}
              className="relative w-full max-w-md bg-gradient-to-b from-[#111] via-[#090909] to-black border border-gold/35 rounded-3xl p-6 sm:p-8 shadow-[0_0_60px_rgba(212,175,55,0.18)] my-auto"
            >
              <div className="flex items-center justify-center gap-2 mb-4">
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-gold/10 border border-gold/25 text-[11px] font-medium text-gold">
                  {bgMatchState === 'matching' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Scanning event photos in background...</span>
                    </>
                  ) : bgMatchState === 'ready' ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-emerald-300">Gallery ready to reveal!</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Unlock your event gallery</span>
                    </>
                  )}
                </div>
              </div>

              <div className="text-center mb-6">
                <h2 className="text-2xl font-serif text-white mb-1.5">
                  Reveal Your <span className="text-gold italic">Moments</span>
                </h2>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  Enter your name &amp; WhatsApp number once to unlock your private AI photo gallery.
                </p>
              </div>

              <form onSubmit={handleLeadGateSubmit} className="space-y-4">
                <div>
                  <label className="block text-[10px] font-bold text-zinc-400 uppercase tracking-[0.2em] mb-1.5">
                    Full Name *
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-gold/60 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      value={leadForm.name}
                      onChange={(e) => setLeadForm((prev) => ({ ...prev, name: e.target.value }))}
                      placeholder="e.g. Karthik Raja"
                      className="w-full bg-[#050505] border border-zinc-800 rounded-xl pl-10 pr-4 py-3 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-gold/50"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-bold text-zinc-400 uppercase tracking-[0.2em] mb-1.5">
                    WhatsApp Number *
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-gold/60 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      inputMode="numeric"
                      required
                      value={leadForm.phone}
                      onChange={(e) => setLeadForm((prev) => ({ ...prev, phone: e.target.value }))}
                      placeholder="10-digit WhatsApp number"
                      className="w-full bg-[#050505] border border-zinc-800 rounded-xl pl-10 pr-4 py-3 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-gold/50"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold text-zinc-400 uppercase tracking-[0.2em] mb-1.5">
                      Planning a shoot / event?
                    </label>
                    <select
                      value={leadForm.shootInterest}
                      onChange={(e) =>
                        setLeadForm((prev) => ({ ...prev, shootInterest: e.target.value }))
                      }
                      className="w-full bg-[#050505] border border-zinc-800 rounded-xl px-3 py-3 text-xs text-white focus:outline-none focus:border-gold/50"
                    >
                      <option value="">Optional — Just browsing</option>
                      <option value="Wedding/Reception">Wedding / Reception</option>
                      <option value="Pre-Wedding/Outdoor">Pre-Wedding / Outdoor</option>
                      <option value="Puberty/Naming Ceremony">Puberty / Naming Ceremony</option>
                      <option value="Maternity/Baby">Maternity / Baby</option>
                      <option value="Family Portraits/Albums">Family Portraits / Albums</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-bold text-zinc-400 uppercase tracking-[0.2em] mb-1.5">
                      Event Date / Month
                    </label>
                    <div className="relative">
                      <Calendar className="w-3.5 h-3.5 text-gold/60 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={leadForm.eventDate}
                        onChange={(e) =>
                          setLeadForm((prev) => ({ ...prev, eventDate: e.target.value }))
                        }
                        placeholder="e.g. Feb 2027 (optional)"
                        className="w-full bg-[#050505] border border-zinc-800 rounded-xl pl-8 pr-3 py-3 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-gold/50"
                      />
                    </div>
                  </div>
                </div>

                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#050505] border border-zinc-800/80 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={leadForm.marketingOptIn}
                    onChange={(e) =>
                      setLeadForm((prev) => ({ ...prev, marketingOptIn: e.target.checked }))
                    }
                    className="mt-0.5 h-4 w-4 rounded accent-[#d4af37] cursor-pointer"
                  />
                  <span className="text-[11px] text-zinc-300 leading-snug">
                    Share event photo alerts &amp; Yogi Studio offers on WhatsApp
                  </span>
                </label>

                {leadError && (
                  <div className="p-3 rounded-xl bg-red-950/30 border border-red-900/40 text-red-300 text-xs">
                    {leadError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isSubmittingLead}
                  className="w-full py-3.5 rounded-xl bg-gradient-to-r from-[#b8860b] via-[#d4a017] to-[#f0c040] text-black font-semibold text-sm flex items-center justify-center gap-2 shadow-[0_0_25px_rgba(212,175,55,0.25)] hover:brightness-105 transition-all disabled:opacity-60"
                >
                  {isSubmittingLead ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>
                        {bgMatchState === 'matching' ? 'Finishing AI Match...' : 'Unlocking Gallery...'}
                      </span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-4 h-4" />
                      <span>Reveal My Photos</span>
                    </>
                  )}
                </button>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Post-Download Modal */}
      <AnimatePresence>
        {showPostDownloadModal && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              transition={{ type: 'spring', damping: 25, stiffness: 300 }}
              className="relative w-full max-w-sm bg-gradient-to-b from-[#111] to-black border border-gold/30 rounded-3xl p-8 text-center shadow-[0_0_50px_rgba(255,215,0,0.15)] overflow-hidden"
            >
              <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-gold/10 via-transparent to-transparent pointer-events-none" />

              <button
                onClick={() => setShowPostDownloadModal(false)}
                className="absolute top-4 right-4 p-2 text-zinc-500 hover:text-white transition-colors z-10"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="w-16 h-16 mx-auto bg-gold/10 rounded-full flex items-center justify-center mb-6 border border-gold/20 shadow-[0_0_20px_rgba(255,215,0,0.2)]">
                <Heart className="w-8 h-8 text-gold" />
              </div>

              <h2 className="text-2xl font-serif text-white mb-3">Memories Saved!</h2>
              <p className="text-zinc-400 text-sm mb-7 leading-relaxed">
                Loved your event photos? Yogi Digital Studio crafts timeless weddings, pre-weddings &amp; family portraits.
              </p>

              <button
                onClick={() => {
                  setShowPostDownloadModal(false);
                  const params = new URLSearchParams();
                  if (savedLeadProfile?.name) params.set('name', savedLeadProfile.name);
                  if (savedLeadProfile?.phone) params.set('phone', savedLeadProfile.phone);
                  const qs = params.toString();
                  navigate(qs ? `/contact?${qs}` : '/contact');
                }}
                className="w-full py-3.5 px-4 bg-gradient-to-r from-gold to-yellow-600 text-black font-semibold rounded-xl hover:scale-[1.02] transition-all shadow-[0_0_20px_rgba(255,215,0,0.2)] mb-3 flex items-center justify-center gap-2 text-sm"
              >
                <span>Book Yogi Studio for Your Function</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                onClick={() => {
                  setShowPostDownloadModal(false);
                  navigate('/#portfolio');
                }}
                className="w-full py-3 px-4 bg-zinc-900 hover:bg-zinc-800 border border-gold/30 text-gold font-medium rounded-xl transition-all mb-3 text-sm"
              >
                Explore Portfolio &amp; Albums
              </button>

              <button
                onClick={() => setShowPostDownloadModal(false)}
                className="text-zinc-500 text-xs font-medium uppercase tracking-widest hover:text-white transition-colors py-2"
              >
                Maybe Later
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <img ref={imgRef} className="hidden" alt="" />

      {/* Web QR Code Scanner Modal */}
      <AnimatePresence>
        {isWebQrOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[95] flex items-center justify-center p-4 bg-black/90 backdrop-blur-md"
            onClick={closeWebQrScanner}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-[#0b0b0b] border border-gold/30 rounded-3xl overflow-hidden shadow-2xl"
            >
              <div className="px-5 py-4 border-b border-zinc-800/80 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <QrCode className="w-5 h-5 text-gold" />
                  <h3 className="text-white font-serif text-lg">Scan Event QR Code</h3>
                </div>
                <button
                  type="button"
                  onClick={closeWebQrScanner}
                  className="w-8 h-8 rounded-full bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white flex items-center justify-center transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                {hasWebQrStream ? (
                  <div className="relative w-full aspect-square rounded-2xl overflow-hidden bg-black border border-zinc-800">
                    <video
                      ref={qrVideoRef}
                      playsInline
                      muted
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 pointer-events-none flex items-center justify-center">
                      <div className="w-56 h-56 rounded-2xl border-2 border-gold/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.48)] relative overflow-hidden">
                        <motion.div
                          animate={{ top: ['6%', '94%', '6%'] }}
                          transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
                          className="absolute left-2 right-2 h-[2px] bg-gold shadow-[0_0_12px_rgba(212,175,55,0.9)]"
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-6 rounded-2xl bg-[#050505] border border-zinc-800 text-center space-y-2">
                    <QrCode className="w-10 h-10 text-gold/70 mx-auto" />
                    <p className="text-sm text-zinc-300">
                      Live webcam preview unavailable
                    </p>
                  </div>
                )}

                {webQrError && (
                  <p className="text-xs text-amber-300 bg-amber-950/30 border border-amber-800/40 rounded-xl px-3.5 py-2.5 text-center">
                    {webQrError}
                  </p>
                )}

                <input
                  ref={qrFileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleQrImageUpload}
                  className="hidden"
                />

                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => qrFileInputRef.current?.click()}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-200 text-xs font-medium flex items-center justify-center gap-2 transition-colors"
                  >
                    <Upload className="w-4 h-4 text-gold" />
                    <span>Upload QR Image</span>
                  </button>
                  <button
                    type="button"
                    onClick={closeWebQrScanner}
                    className="py-2.5 px-4 rounded-xl bg-zinc-900/60 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-white text-xs font-medium transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Live AI Camera Assistant */}
      <AnimatePresence>
        {isCameraOpen && (
          <motion.div
            initial={{ opacity: 0, y: 100 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 100 }}
            className="fixed inset-0 z-[100] bg-black overflow-hidden flex flex-col"
          >
            <div className="absolute top-0 left-0 right-0 p-6 z-10 flex justify-between items-center bg-gradient-to-b from-black/80 to-transparent">
              <h2 className="text-white font-serif text-xl tracking-wide">Yogi Studio AI Selfie Assistant</h2>
              <button
                onClick={closeCamera}
                className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center backdrop-blur-md"
              >
                <X className="w-5 h-5 text-white" />
              </button>
            </div>

            <div className="relative flex-1 w-full flex items-center justify-center bg-[#050505]">
              <video
                ref={videoRef}
                className="absolute inset-0 w-full h-full object-cover"
                style={{ transform: 'scaleX(-1)' }}
                playsInline
                muted
              />

              <div className="absolute inset-0 z-10 pointer-events-none flex flex-col items-center justify-center">
                <div className="w-[85vw] max-w-[360px] h-[55vh] max-h-[450px] rounded-[150px] border-[3px] border-gold/40 shadow-[0_0_0_9999px_rgba(0,0,0,0.65)] relative overflow-hidden transition-all duration-300">
                  <motion.div
                    animate={{ top: ['0%', '100%', '0%'] }}
                    transition={{ duration: 3, repeat: Infinity, ease: 'linear' }}
                    className="absolute left-0 right-0 h-[2px] bg-gold/50 z-20 shadow-[0_0_20px_rgba(255,215,0,0.8)]"
                  />
                </div>

                <div className="absolute bottom-[10vh] left-0 right-0 flex flex-col items-center">
                  <motion.div
                    animate={{ scale: cameraProgress === 100 ? [1, 1.1, 1] : 1 }}
                    className={`px-6 py-3.5 rounded-full backdrop-blur-md border shadow-2xl transition-colors duration-300 ${
                      cameraProgress > 0
                        ? 'bg-green-500/20 border-green-500/50 text-green-400'
                        : 'bg-black/60 border-white/20 text-white'
                    }`}
                  >
                    <span className="font-medium text-lg tracking-wide">{cameraMsg}</span>
                  </motion.div>

                  <div className="w-48 h-1.5 bg-black/50 rounded-full mt-6 overflow-hidden border border-white/10 relative">
                    <motion.div
                      className="h-full bg-gradient-to-r from-amber-400 to-gold"
                      initial={{ width: 0 }}
                      animate={{ width: `${cameraProgress}%` }}
                      transition={{ ease: 'linear', duration: 0.1 }}
                    />
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function ScanFaceIcon(props) {
  return (
    <svg
      {...props}
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 7V5a2 2 0 0 1 2-2h2" />
      <path d="M17 3h2a2 2 0 0 1 2 2v2" />
      <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
      <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
      <path d="M8 14s1.5 2 4 2 4-2 4-2" />
      <path d="M9 9h.01" />
      <path d="M15 9h.01" />
    </svg>
  );
}
