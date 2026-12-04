import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ChevronLeft, ChevronRight, Camera, Calendar, Folder, FileImage, CheckCircle2,
  ArrowLeft, LogOut, UserX, AlertTriangle, Heart, X, Save, Loader2, FolderCheck, Star, Sparkles
} from 'lucide-react';
import WelcomeHeader from './WelcomeHeader';
import FolderGrid from './FolderGrid';
import PhotoGrid from './PhotoGrid';
import GalleryLightbox from './GalleryLightbox';
import StickyActionBar from './StickyActionBar';
import SelectionSummaryDrawer from './SelectionSummaryDrawer';
import FinaliseModal from './FinaliseModal';
import SuccessScreen from './SuccessScreen';
import UndoToast from './UndoToast';
import { Routes, Route, useNavigate, useParams, useSearchParams, Navigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { getAuth, deleteUser, signOut } from 'firebase/auth';
import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import {
  getValidCustomerToken,
  clearCustomerSession,
  customerFetch,
  saveFolderProgress,
  getCustomerPhoneFromToken,
  refreshCustomerSessionIfNeeded,
  registerCustomerPushToken,
} from '../../lib/api';
import {
  loadCachedCustomerEvents,
  peekCachedCustomerEvents,
  saveCachedCustomerEvents,
  purgeEventPhotoCache,
  useCachedImageSrc,
  queueCachePhoto,
} from '../../lib/clientCache';

const computeFolderSignature = (folder, selectedIds, rejectedIds, comments) => {
  const photos = folder?.photos || [];
  const sel = [];
  const rej = [];
  const com = [];
  for (const p of photos) {
    if (selectedIds.has(p.id)) sel.push(p.id);
    if (rejectedIds.has(p.id)) rej.push(p.id);
    const c = comments?.[p.id];
    if (c && c.trim() !== '') com.push([p.id, c]);
  }
  return JSON.stringify([sel, rej, com]);
};

const formatSavedTimestamp = (iso) => {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
};

function CachedEventCoverAvatar({ eventId, src }) {
  const resolvedSrc = useCachedImageSrc(eventId, src);
  return (
    <img
      src={resolvedSrc}
      alt="Profile"
      onLoad={() => {
        if (eventId && src) queueCachePhoto(eventId, src);
      }}
      className="w-full h-full object-cover"
    />
  );
}

export default function CustomerPortal() {
  return (
    <Routes>
      <Route path="photoselection" element={<CustomerPortalInner />} />
      <Route path="photoselection/:eventId" element={<CustomerPortalInner />} />
      <Route path="photoselection/:eventId/folder/:folderId" element={<CustomerPortalInner />} />
      <Route path="*" element={<Navigate to="photoselection" replace />} />
    </Routes>
  );
}

function CustomerPortalInner() {
  const navigate = useNavigate();
  const { eventId, folderId } = useParams();
  const [searchParams] = useSearchParams();
  const queryFolderId = searchParams.get('folderId');
  const queryClient = useQueryClient();
  const [token] = useState(() => getValidCustomerToken());
  const customerPhone = useMemo(() => getCustomerPhoneFromToken(token), [token]);
  const isRedirectingRef = useRef(false);

  const [bootstrappedCache, setBootstrappedCache] = useState(() => {
    const peeked = token ? peekCachedCustomerEvents(customerPhone) : undefined;
    return {
      ready: !token || peeked !== undefined,
      events: peeked ?? null,
    };
  });

  useEffect(() => {
    if (!token) return;
    refreshCustomerSessionIfNeeded(token).catch(() => {});
    registerCustomerPushToken(token).catch(() => {});
  }, [token]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    loadCachedCustomerEvents(customerPhone)
      .then((cached) => {
        if (!active) return;
        setBootstrappedCache({ ready: true, events: cached });
        if (Array.isArray(cached) && cached.length > 0) {
          queryClient.setQueryData(
            ['customer', 'events', token],
            (existing) => existing ?? cached,
            { updatedAt: 0 }
          );
        }
      })
      .catch(() => {
        if (active) setBootstrappedCache({ ready: true, events: null });
      });

    return () => {
      active = false;
    };
  }, [token, customerPhone, queryClient]);

  const handleSessionExpired = useCallback(async (alertMessage) => {
    if (isRedirectingRef.current) return;
    isRedirectingRef.current = true;
    const redirectTarget = `${window.location.pathname}${window.location.search}`;
    await clearCustomerSession(queryClient, { clearCache: false, preserveRedirectUrl: true }).catch(() => {});
    sessionStorage.setItem('redirectUrl', redirectTarget);
    if (alertMessage) alert(alertMessage);
    navigate('/login', { replace: true });
  }, [navigate, queryClient]);

  const { data: eventsData, isLoading, error: queryError, dataUpdatedAt, refetch } = useQuery({
    queryKey: ['customer', 'events', token],
    queryFn: async () => {
      if (!token) throw new Error('No session token');
      const data = await customerFetch('/customer/events/current', {}, token);
      const fetchedEvents = data.events || [];
      saveCachedCustomerEvents(customerPhone, fetchedEvents).catch(() => {});
      return fetchedEvents;
    },
    enabled: !!token,
    initialData: () => (token ? peekCachedCustomerEvents(customerPhone) ?? undefined : undefined),
    initialDataUpdatedAt: 0,
    retry: (failureCount, err) => err?.status !== 401 && failureCount < 1,
  });

  const events = useMemo(
    () => eventsData ?? bootstrappedCache.events ?? [],
    [eventsData, bootstrappedCache.events]
  );
  const error = queryError?.message || '';

  const purgedEventsRef = useRef(new Set());
  useEffect(() => {
    events.forEach((ev) => {
      if (
        ev?.id &&
        (ev.status === 'complete' || ev.status === 'downloaded') &&
        !purgedEventsRef.current.has(String(ev.id))
      ) {
        purgedEventsRef.current.add(String(ev.id));
        purgeEventPhotoCache(ev.id).catch(() => {});
      }
    });
  }, [events]);

  const [eventOverrides, setEventOverrides] = useState({});
  const activeEvent = useMemo(() => {
    if (!eventId || events.length === 0) return null;
    const base = events.find((e) => String(e.id) === String(eventId));
    if (!base) return null;
    const override = eventOverrides[String(base.id)];
    return override ? { ...base, ...override } : base;
  }, [eventId, events, eventOverrides]);

  const [showCustomerDeleteConfirm, setShowCustomerDeleteConfirm] = useState(false);
  const [isDeletingCustomer, setIsDeletingCustomer] = useState(false);
  const [lightboxIdx, setLightboxIdx]   = useState(null);  // null = closed
  const [drawerOpen, setDrawerOpen]     = useState(false);
  const [finaliseOpen, setFinaliseOpen] = useState(false);
  const [submitted, setSubmitted]       = useState(false);

  // Undo state
  const [undoToast, setUndoToast]       = useState({ visible: false, message: '', action: null });
  const undoTimerRef = useRef(null);

  const handleCustomerLogout = async () => {
    flushPendingProgress(false);
    await clearCustomerSession(queryClient);
    try {
      if (Capacitor.isNativePlatform()) {
        await FirebaseAuthentication.signOut();
      } else {
        const auth = getAuth();
        if (auth.currentUser) await signOut(auth);
      }
    } catch(e) { console.error("Sign out error", e); }
    navigate('/');
  };

  const handleCustomerDeleteAccount = async () => {
    try {
      setIsDeletingCustomer(true);
      if (Capacitor.isNativePlatform()) {
        // Native deletion using Capacitor Firebase Auth
        await FirebaseAuthentication.deleteUser();
        await clearCustomerSession(queryClient);
        navigate('/');
      } else {
        // Web deletion using Firebase JS SDK
        const auth = getAuth();
        const user = auth.currentUser;
        if (user) {
          await deleteUser(user);
          await clearCustomerSession(queryClient);
          navigate('/');
        } else {
          alert('Could not authenticate your session. Please sign out and log back in to delete your account.');
        }
      }
    } catch (err) {
      console.error(err);
      alert('Failed to delete account. You may need to sign out and log back in to verify your identity before deleting.');
    } finally {
      setIsDeletingCustomer(false);
    }
  };

  const activeFolderId = folderId ?? queryFolderId ?? null;

  // Global selection state (event-wide)
  const [selectedIds, setSelectedIds]   = useState(new Set());
  const [rejectedIds, setRejectedIds]   = useState(new Set());
  const [comments, setComments]         = useState({});
  const [folderProgress, setFolderProgress] = useState({});
  const [savedFolderSnapshots, setSavedFolderSnapshots] = useState({});
  const [savingFolderId, setSavingFolderId] = useState(null);
  const [folderSaveError, setFolderSaveError] = useState('');
  const [folderSaveNotice, setFolderSaveNotice] = useState('');
  const [dirtyTick, setDirtyTick] = useState(0);

  const isMountedRef = useRef(true);
  const hasPendingProgressRef = useRef(false);
  const saveTimeoutRef = useRef(null);
  const latestSyncRef = useRef({
    eventId: null,
    selectedIds: new Set(),
    rejectedIds: new Set(),
    comments: {},
    token: null,
  });

  useEffect(() => {
    latestSyncRef.current = {
      eventId: activeEvent?.id || null,
      selectedIds,
      rejectedIds,
      comments,
      token,
    };
  }, [activeEvent?.id, selectedIds, rejectedIds, comments, token]);

  // Hydrate event state during render when activeEvent changes or fresh server data arrives before edits
  const [hydratedState, setHydratedState] = useState({ eventId: null, serverUpdatedAt: 0 });
  const currentEventId = activeEvent?.id || null;
  const shouldHydrateFromServerUpdate =
    Boolean(activeEvent) &&
    dataUpdatedAt > 0 &&
    dataUpdatedAt !== hydratedState.serverUpdatedAt &&
    dirtyTick === 0 &&
    !savingFolderId;

  if (currentEventId !== hydratedState.eventId || shouldHydrateFromServerUpdate) {
    setHydratedState({
      eventId: currentEventId,
      serverUpdatedAt: dataUpdatedAt || 0,
    });
    if (!activeEvent) {
      setSelectedIds(new Set());
      setRejectedIds(new Set());
      setComments({});
      setFolderProgress({});
      setSavedFolderSnapshots({});
      setSubmitted(false);
      setFolderSaveError('');
      setFolderSaveNotice('');
    } else {
      const initialSel = new Set(activeEvent.selectedPhotoIds || []);
      const initialRej = new Set(activeEvent.rejectedPhotoIds || []);
      const initialCom = { ...(activeEvent.photoComments || {}) };

      activeEvent.folders?.forEach((f) => {
        f.photos?.forEach((p) => {
          if (p.is_selected) initialSel.add(p.id);
          if (p.comment && initialCom[p.id] === undefined) initialCom[p.id] = p.comment;
        });
      });

      const initialProgress = activeEvent.folderProgress || {};
      const initialSnapshots = {};
      (activeEvent.folders || []).forEach((f) => {
        const fid = String(f.id);
        const fp = initialProgress[fid];
        if (fp?.status === 'saved') {
          const photos = f.photos || [];
          const curSel = photos.filter((p) => initialSel.has(p.id)).length;
          const curRej = photos.filter((p) => initialRej.has(p.id)).length;
          if (fp.selectedCount === curSel && fp.rejectedCount === curRej) {
            initialSnapshots[fid] = computeFolderSignature(f, initialSel, initialRej, initialCom);
          } else {
            initialSnapshots[fid] = '__UNSAVED_DIFF__';
          }
        }
      });

      setSelectedIds(initialSel);
      setRejectedIds(initialRej);
      setComments(initialCom);
      setFolderProgress(initialProgress);
      setSavedFolderSnapshots(initialSnapshots);
      setSubmitted(false);
      setFolderSaveError('');
      setFolderSaveNotice('');
    }
  }

  const cancelPendingProgress = useCallback(() => {
    hasPendingProgressRef.current = false;
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
  }, []);

  // Reset pending progress timer/ref when switching events
  useEffect(() => {
    cancelPendingProgress();
  }, [activeEvent?.id, cancelPendingProgress]);

  const updateCachedEventFields = useCallback((targetEventId, patch, overrideToken = token) => {
    const updated = queryClient.setQueryData(['customer', 'events', overrideToken], (old) =>
      Array.isArray(old)
        ? old.map((e) => (String(e.id) === String(targetEventId) ? { ...e, ...patch } : e))
        : old
    );
    if (Array.isArray(updated)) {
      saveCachedCustomerEvents(customerPhone, updated).catch(() => {});
    }
  }, [queryClient, token, customerPhone]);

  const flushPendingProgress = useCallback((isBackgroundOrUnmount = false) => {
    if (!hasPendingProgressRef.current) return;
    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
      saveTimeoutRef.current = null;
    }
    hasPendingProgressRef.current = false;

    const {
      eventId: evId,
      selectedIds: curSel,
      rejectedIds: curRej,
      comments: curCom,
      token: curToken,
    } = latestSyncRef.current;

    if (!evId || !curToken) return;

    const selectedArr = [...curSel];
    const rejectedArr = [...curRej];
    const bodyStr = JSON.stringify({
      selectedPhotoIds: selectedArr,
      rejectedPhotoIds: rejectedArr,
      photoComments: curCom,
    });

    const useKeepalive = Boolean(isBackgroundOrUnmount && bodyStr.length < 60000);

    customerFetch(
      `/customer/events/${evId}/progress`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: bodyStr,
        ...(useKeepalive ? { keepalive: true } : {}),
      },
      curToken
    )
      .then(() => {
        updateCachedEventFields(
          evId,
          {
            selectedPhotoIds: selectedArr,
            rejectedPhotoIds: rejectedArr,
            photoComments: curCom,
          },
          curToken
        );
      })
      .catch((err) => {
        if (err?.status === 401 && isMountedRef.current) {
          handleSessionExpired('Your session has expired. Please sign in again to continue saving your progress.');
          return;
        }
        console.error('Failed to sync progress:', err);
      });
  }, [handleSessionExpired, updateCachedEventFields]);

  // Debounced save to backend when user edits selections/comments
  useEffect(() => {
    if (dirtyTick === 0 || !activeEvent?.id) return;
    hasPendingProgressRef.current = true;
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => {
      flushPendingProgress(false);
    }, 2000);
  }, [dirtyTick, activeEvent?.id, flushPendingProgress]);

  // Flush pending progress on visibilitychange (hidden) and component unmount
  useEffect(() => {
    isMountedRef.current = true;
    const handleVisibilityChange = () => {
      if (document.hidden) {
        flushPendingProgress(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      isMountedRef.current = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      flushPendingProgress(true);
    };
  }, [flushPendingProgress]);
  
  // Redirect if no token or backend rejects expired token with 401
  useEffect(() => {
    if (!token) {
      sessionStorage.setItem('redirectUrl', `${window.location.pathname}${window.location.search}`);
      navigate('/login', { replace: true });
    } else if (queryError?.status === 401) {
      handleSessionExpired();
    }
  }, [token, queryError, navigate, handleSessionExpired]);

  // Auto-navigate when single event or when ?folderId= query param is provided
  useEffect(() => {
    if (events.length === 0) return;
    if (eventId) {
      if (activeEvent && !folderId && queryFolderId) {
        const matchFolder = (activeEvent.folders || []).find((f) => String(f.id) === String(queryFolderId));
        if (matchFolder) {
          navigate(`/client/photoselection/${activeEvent.id}/folder/${matchFolder.id}`, { replace: true });
        }
      }
    } else if (events.length === 1) {
      const target = queryFolderId
        ? `/client/photoselection/${events[0].id}?folderId=${encodeURIComponent(queryFolderId)}`
        : `/client/photoselection/${events[0].id}`;
      navigate(target, { replace: true });
    }
  }, [eventId, activeEvent, folderId, queryFolderId, events, navigate]);

  // Derive current folder and photos
  const folders = useMemo(() => activeEvent?.folders || [], [activeEvent]);
  const allPhotos = folders.flatMap(f => f.photos || []);
  const activeFolder = activeFolderId ? folders.find(f => String(f.id) === String(activeFolderId)) : null;
  const currentFolderPhotos = activeFolder ? (activeFolder.photos || []) : [];

  const getFolderStatus = useCallback((folder) => {
    if (!folder) return 'not_saved';
    const fid = String(folder.id);
    const fp = folderProgress?.[fid];
    if (!fp || fp.status !== 'saved') return 'not_saved';
    const savedSig = savedFolderSnapshots[fid];
    const curSig = computeFolderSignature(folder, selectedIds, rejectedIds, comments);
    if (savedSig && savedSig !== curSig) return 'unsaved_changes';
    const photos = folder.photos || [];
    const selCount = photos.filter((p) => selectedIds.has(p.id)).length;
    const rejCount = photos.filter((p) => rejectedIds.has(p.id)).length;
    if (!savedSig && (fp.selectedCount !== selCount || fp.rejectedCount !== rejCount)) {
      return 'unsaved_changes';
    }
    return 'saved';
  }, [folderProgress, savedFolderSnapshots, selectedIds, rejectedIds, comments]);

  const folderStates = useMemo(() => {
    const map = {};
    folders.forEach((f) => {
      map[String(f.id)] = getFolderStatus(f);
    });
    return map;
  }, [folders, getFolderStatus]);

  const savedFoldersCount = useMemo(
    () => folders.filter((f) => folderStates[String(f.id)] === 'saved').length,
    [folders, folderStates]
  );
  const unsavedChangesCount = useMemo(
    () => folders.filter((f) => folderStates[String(f.id)] === 'unsaved_changes').length,
    [folders, folderStates]
  );

  const eventInfo = activeEvent ? {
    eventName: activeEvent.eventName,
    coupleName: activeEvent.customerName || "Your Gallery",
    eventDate: activeEvent.eventDate || activeEvent.date,
    eventType: activeEvent.category,
    photographerName: "Yogi Studio",
    package: activeEvent.packageType || activeEvent.package,
    totalPhotos: allPhotos.length,
  } : {};

  // ── Helper: show undo toast for 3 seconds ─────────────────────────────────
  const showUndo = useCallback((message, undoFn) => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoToast({ visible: true, message, action: undoFn });
    undoTimerRef.current = setTimeout(() => {
      setUndoToast({ visible: false, message: '', action: null });
    }, 3000);
  }, []);

  const handleUndo = () => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    undoToast.action?.();
    setUndoToast({ visible: false, message: '', action: null });
  };

  // ── Select (toggle) ───────────────────────────────────────────────────────
  const handleToggleSelect = (id) => {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    setDirtyTick((t) => t + 1);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        showUndo('Photo unselected', () => {
          setDirtyTick((t) => t + 1);
          setSelectedIds((s) => new Set([...s, id]));
        });
      } else {
        next.add(id);
        // Also remove from rejected if present
        setRejectedIds((r) => { const nr = new Set(r); nr.delete(id); return nr; });
        showUndo('Photo selected', () => {
          setDirtyTick((t) => t + 1);
          setSelectedIds((s) => { const ns = new Set(s); ns.delete(id); return ns; });
        });
      }
      return next;
    });
  };

  // ── Comment (update) ───────────────────────────────────────────────────────
  const handleUpdateComment = (id, text) => {
    setDirtyTick((t) => t + 1);
    setComments(prev => ({ ...prev, [id]: text }));
  };
  const handleToggleReject = (id) => {
    Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    setDirtyTick((t) => t + 1);
    setRejectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        showUndo('Photo un-rejected', () => {
          setDirtyTick((t) => t + 1);
          setRejectedIds((r) => new Set([...r, id]));
        });
      } else {
        next.add(id);
        // Also remove from selected if present
        setSelectedIds((s) => { const ns = new Set(s); ns.delete(id); return ns; });
        showUndo('Photo rejected', () => {
          setDirtyTick((t) => t + 1);
          setRejectedIds((r) => { const nr = new Set(r); nr.delete(id); return nr; });
        });
      }
      return next;
    });
  };

  // ── Revert helpers for summary drawer ─────────────────────────────────────
  const handleRevertSelect = (id) => {
    setDirtyTick((t) => t + 1);
    setSelectedIds((prev) => { const next = new Set(prev); next.delete(id); return next; });
  };

  const handleRevertReject = (id) => {
    setDirtyTick((t) => t + 1);
    setRejectedIds((prev) => { const next = new Set(prev); next.delete(id); return next; });
  };

  // ── Per-Folder Save ───────────────────────────────────────────────────────
  const handleSaveFolder = async (folderToSave) => {
    if (!activeEvent?.id || !folderToSave || savingFolderId) return;

    const fid = String(folderToSave.id);
    const photos = folderToSave.photos || [];
    const folderSelCount = photos.filter((p) => selectedIds.has(p.id)).length;
    const folderRejCount = photos.filter((p) => rejectedIds.has(p.id)).length;
    const currentSig = computeFolderSignature(folderToSave, selectedIds, rejectedIds, comments);

    // Cancel any pending debounce so /progress does not race with atomic /save
    cancelPendingProgress();

    const payload = {
      selectedPhotoIds: [...selectedIds],
      rejectedPhotoIds: [...rejectedIds],
      photoComments: comments,
      folderName: folderToSave.name,
      selectedCount: folderSelCount,
      rejectedCount: folderRejCount,
      totalCount: photos.length,
    };

    setSavingFolderId(fid);
    setFolderSaveError('');
    setFolderSaveNotice('');

    try {
      const data = await saveFolderProgress(activeEvent.id, folderToSave.id, payload, token);
      Haptics.notification({ type: NotificationType.Success }).catch(() => {});

      const existingFp = folderProgress?.[fid];
      let nextProgress = { ...folderProgress };
      if (data?.folderProgress && data.folderProgress[fid]?.status === 'saved') {
        nextProgress = { ...folderProgress, ...data.folderProgress };
      } else if (data?.folderProgress?.status === 'saved') {
        nextProgress = { ...folderProgress, [fid]: data.folderProgress };
      } else {
        nextProgress = {
          ...folderProgress,
          [fid]: {
            status: 'saved',
            folderName: folderToSave.name,
            savedAt: new Date().toISOString(),
            selectedCount: folderSelCount,
            rejectedCount: folderRejCount,
            totalCount: photos.length,
            revision: (existingFp?.revision || 0) + 1,
            adminSeenAt: null,
            adminDownloadedAt: null,
          },
        };
      }

      setFolderProgress(nextProgress);
      setSavedFolderSnapshots((prev) => ({ ...prev, [fid]: currentSig }));
      setEventOverrides((prev) => ({
        ...prev,
        [String(activeEvent.id)]: {
          ...(prev[String(activeEvent.id)] || {}),
          folderProgress: nextProgress,
          selectedPhotoIds: payload.selectedPhotoIds,
          rejectedPhotoIds: payload.rejectedPhotoIds,
          photoComments: payload.photoComments,
        },
      }));
      updateCachedEventFields(activeEvent.id, {
        folderProgress: nextProgress,
        selectedPhotoIds: payload.selectedPhotoIds,
        rejectedPhotoIds: payload.rejectedPhotoIds,
        photoComments: payload.photoComments,
      });

      const wasUpdated = existingFp?.status === 'saved';
      setFolderSaveNotice(
        wasUpdated
          ? `Changes saved & studio notified (${folderSelCount} selected)`
          : `Folder saved & studio notified (${folderSelCount} selected)`
      );
    } catch (err) {
      if (err?.status === 401) {
        handleSessionExpired('Your session has expired. Please sign in again to save this folder.');
        return;
      }
      setFolderSaveError(err?.message || 'Could not save folder. Please try again.');
    } finally {
      setSavingFolderId(null);
    }
  };

  useEffect(() => {
    if (!folderSaveNotice) return;
    const t = setTimeout(() => setFolderSaveNotice(''), 3500);
    return () => clearTimeout(t);
  }, [folderSaveNotice]);

  const handleBackToFolders = () => {
    flushPendingProgress(false);
    setFolderSaveError('');
    setFolderSaveNotice('');
    navigate(`/client/photoselection/${activeEvent.id}`);
  };

  const handleBackToEvents = () => {
    flushPendingProgress(false);
    setFolderSaveError('');
    setFolderSaveNotice('');
    navigate('/client/photoselection');
  };

  // ── Finalise ──────────────────────────────────────────────────────────────
  const finaliseMutation = useMutation({
    mutationFn: () => {
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      hasPendingProgressRef.current = false;
      return customerFetch(`/customer/events/${activeEvent.id}/submit-selections`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ selectedPhotoIds: [...selectedIds], photoComments: comments })
      }, token);
    },
    onSuccess: () => {
      setSubmitted(true);
      setEventOverrides((prev) => ({
        ...prev,
        [String(activeEvent.id)]: { ...(prev[String(activeEvent.id)] || {}), status: 'awaiting_approval' },
      }));
      updateCachedEventFields(activeEvent.id, { status: 'awaiting_approval' });
      queryClient.invalidateQueries({ queryKey: ['customer', 'events'] });
    },
    onError: (err) => {
      console.error(err);
      if (err?.status === 401) {
        handleSessionExpired('Your session has expired. Please sign in again to submit your selections.');
        return;
      }
      alert("Error submitting selections: " + err.message);
    }
  });

  const handleFinalise = () => {
    Haptics.notification({ type: NotificationType.Success }).catch(() => {});
    setFinaliseOpen(false);
    finaliseMutation.mutate();
  };

  // ── Edit Response ──────────────────────────────────────────────────────────
  const editResponseMutation = useMutation({
    mutationFn: () => customerFetch(`/customer/events/${activeEvent.id}/revert-selections`, {
      method: 'POST',
    }, token),
    onSuccess: () => {
      setSubmitted(false);
      setEventOverrides((prev) => ({
        ...prev,
        [String(activeEvent.id)]: { ...(prev[String(activeEvent.id)] || {}), status: 'selection_in_progress' },
      }));
      updateCachedEventFields(activeEvent.id, { status: 'selection_in_progress' });
      queryClient.invalidateQueries({ queryKey: ['customer', 'events'] });
    },
    onError: (err) => {
      console.error(err);
      if (err?.status === 401) {
        handleSessionExpired('Your session has expired. Please sign in again to edit your selections.');
        return;
      }
      alert("Error editing response: " + err.message);
    }
  });

  const handleEditResponse = () => {
    editResponseMutation.mutate();
  };

  const handleSaveActiveFolder = () => {
    if (activeFolder) {
      handleSaveFolder(activeFolder);
    }
  };

  const activeFolderFid = activeFolder ? String(activeFolder.id) : null;
  const activeFolderStatus = activeFolderFid ? (folderStates[activeFolderFid] || 'not_saved') : 'not_saved';
  const activeFolderProgress = activeFolderFid ? folderProgress?.[activeFolderFid] : null;
  const activeFolderSelCount = currentFolderPhotos.filter((p) => selectedIds.has(p.id)).length;
  const activeFolderRejCount = currentFolderPhotos.filter((p) => rejectedIds.has(p.id)).length;
  const isSavingActiveFolder = Boolean(activeFolderFid && savingFolderId === activeFolderFid);
  const activeFolderSavedTimeLabel = formatSavedTimestamp(activeFolderProgress?.savedAt);

  const validSelectedCount = [...selectedIds].filter(id => allPhotos.some(p => p.id === id)).length;
  const validRejectedCount = [...rejectedIds].filter(id => allPhotos.some(p => p.id === id)).length;
  const reviewedCount = validSelectedCount + validRejectedCount;

  // ── Loading & Error States ────────────────────────────────────────────────
  const showBootSpinner =
    !token ||
    queryError?.status === 401 ||
    (!bootstrappedCache.ready && events.length === 0) ||
    (isLoading && events.length === 0);

  if (showBootSpinner) {
    return (
      <div className="min-h-screen-safe bg-[#050505] flex items-center justify-center">
        <div className="w-6 h-6 border-2 border-gold/30 border-t-gold rounded-full animate-spin" />
      </div>
    );
  }

  const isNoEvents =
    (error && error.toLowerCase().includes('no active events')) ||
    (!error && eventsData !== undefined && events.length === 0);

  if (isNoEvents) {
    return (
      <div className="min-h-screen-safe bg-[#050505] relative flex flex-col items-center justify-center p-6 pt-16 pb-[calc(6rem+env(safe-area-inset-bottom))] text-center overflow-hidden safe-top">
        {/* Background Effects */}
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[600px] bg-gold/5 rounded-full blur-[100px] pointer-events-none" />
        
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8 }}
          className="relative z-10 glass rounded-3xl p-8 sm:p-10 max-w-lg w-full border border-gold/10 shadow-2xl shadow-gold/5"
        >
          <div className="w-20 h-20 bg-gold/10 rounded-full flex items-center justify-center mx-auto mb-6 border border-gold/20">
            <Camera className="w-10 h-10 text-gold" />
          </div>
          
          <h2 className="font-serif text-3xl text-white font-light mb-4">
            Curating Your Memories
          </h2>
          
          <p className="text-silver/60 text-base leading-relaxed mb-8">
            Your gallery is currently being carefully processed and curated by our studio team. 
            We are adding the final touches to ensure every moment looks perfect. 
            We will notify you as soon as your photos are ready to be viewed!
          </p>
          
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <button 
              onClick={() => navigate('/')} 
              className="inline-flex items-center justify-center gap-2 px-8 py-3.5 rounded-full bg-gold text-black font-medium tracking-wide uppercase text-sm hover:bg-gold-light transition-colors shadow-lg shadow-gold/20 cursor-pointer w-full sm:w-auto"
            >
              <ArrowLeft className="w-4 h-4" /> Return to Website
            </button>
            <button
              onClick={handleCustomerLogout}
              className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-full border border-white/10 text-silver/70 hover:text-red-400 hover:border-red-500/30 hover:bg-red-500/5 transition-all text-sm cursor-pointer w-full sm:w-auto"
            >
              <LogOut className="w-4 h-4" /> Sign Out
            </button>
          </div>
        </motion.div>
      </div>
    );
  }

  if (error && !isNoEvents && events.length === 0) {
    return (
      <div className="min-h-screen-safe bg-[#050505] flex flex-col items-center justify-center p-6 pb-[calc(6rem+env(safe-area-inset-bottom))] text-center safe-top">
        <p className="text-red-400 mb-2 max-w-md">{error}</p>
        <p className="text-silver/50 text-xs mb-6 max-w-sm">
          Your photo selections remain safe. Please check your connection and try again, or sign out and log back in.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button 
            onClick={() => refetch()} 
            className="px-6 py-2.5 bg-gold text-black font-medium rounded-lg hover:bg-gold-light transition-colors cursor-pointer text-sm"
          >
            Try Again
          </button>
          <button 
            onClick={handleCustomerLogout} 
            className="px-6 py-2.5 bg-white/10 hover:bg-white/15 rounded-lg text-white transition-colors cursor-pointer text-sm inline-flex items-center gap-2"
          >
            <LogOut className="w-4 h-4" /> Sign Out
          </button>
        </div>
      </div>
    );
  }

  // ── Event Selection Screen ────────────────────────────────────────────────
  if (!activeEvent) {
    if (events.length === 1) {
      return (
        <div className="min-h-screen-safe bg-[#050505] flex items-center justify-center">
          <div className="w-8 h-8 border-4 border-gold border-t-transparent rounded-full animate-spin"></div>
        </div>
      );
    }

    const containerVariants = {
      hidden: { opacity: 0 },
      show: {
        opacity: 1,
        transition: { staggerChildren: 0.15, delayChildren: 0.3 }
      }
    };
    const itemVariants = {
      hidden: { opacity: 0, y: 40, scale: 0.95 },
      show: { opacity: 1, y: 0, scale: 1, transition: { type: "spring", stiffness: 200, damping: 20 } }
    };

    return (
      <div className="min-h-screen-safe bg-[#050505] relative flex flex-col items-center justify-start px-4 py-24 sm:py-32 overflow-hidden safe-top">
        
        {/* Customer Global Controls */}
        <div className="absolute top-4 right-4 sm:top-8 sm:right-8 z-50 flex items-center gap-2">
          <button onClick={() => setShowCustomerDeleteConfirm(true)} title="Delete Account" className="p-2 sm:p-2.5 rounded-full bg-red-500/10 text-red-500/80 hover:bg-red-500/20 hover:text-red-500 transition-colors backdrop-blur-md">
            <UserX className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
          <button onClick={handleCustomerLogout} title="Logout" className="p-2 sm:p-2.5 rounded-full bg-white/5 text-silver/60 hover:bg-white/10 hover:text-white transition-colors backdrop-blur-md">
            <LogOut className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
        </div>

        {/* Dynamic Animated Background Elements */}
        <motion.div 
          animate={{ scale: [1, 1.1, 1], opacity: [0.3, 0.5, 0.3] }}
          transition={{ duration: 8, repeat: Infinity, ease: "easeInOut" }}
          className="absolute top-[-10%] left-[-10%] w-[60vw] h-[60vw] bg-gold/10 blur-[120px] rounded-full pointer-events-none mix-blend-screen" 
        />
        <motion.div 
          animate={{ scale: [1, 1.2, 1], opacity: [0.2, 0.4, 0.2] }}
          transition={{ duration: 10, repeat: Infinity, ease: "easeInOut", delay: 1 }}
          className="absolute bottom-[-10%] right-[-10%] w-[50vw] h-[50vw] bg-white/5 blur-[100px] rounded-full pointer-events-none mix-blend-screen" 
        />
        
        {/* Top Icon / Avatar */}
        <motion.div 
          initial={{ opacity: 0, scale: 0.8, rotate: -10 }} 
          animate={{ opacity: 1, scale: 1, rotate: 0 }} 
          transition={{ duration: 1, ease: "easeOut", type: "spring" }}
          className="relative z-10 w-24 h-24 rounded-3xl flex items-center justify-center shadow-[0_0_60px_rgba(212,175,55,0.2)] mb-12 overflow-hidden"
        >
          {(() => {
            let coverImg = null;
            let coverEventId = null;
            for (const ev of events) {
              for (const f of ev.folders || []) {
                if (f.coverImage) { coverImg = f.coverImage; coverEventId = ev.id; break; }
                if (!coverImg && f.photos?.[0]?.url) { coverImg = f.photos[0].url; coverEventId = ev.id; }
              }
              if (coverImg) break;
            }
            return coverImg ? (
              <CachedEventCoverAvatar eventId={coverEventId} src={coverImg} />
            ) : (
              <div className="w-full h-full gold-gradient flex items-center justify-center">
                <Camera className="w-10 h-10 text-black" strokeWidth={1.5} />
              </div>
            );
          })()}
        </motion.div>
        
        {/* Header Content */}
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.2 }}
          className="text-center relative z-10 mb-16 px-4"
        >
          <p className="inline-block px-4 py-1.5 rounded-full bg-gold/10 border border-gold/20 text-gold text-[10px] tracking-[0.4em] uppercase mb-6 font-semibold shadow-lg backdrop-blur-sm">
            {events.length} Events Found
          </p>
          <h2 className="text-5xl md:text-7xl text-white font-serif font-light mb-6 tracking-wide drop-shadow-2xl">
            Welcome Back
          </h2>
          <p className="text-silver/50 text-sm md:text-base max-w-lg mx-auto leading-relaxed">
            Select the gallery you would like to view today. Your selection progress is automatically saved across all events.
          </p>
        </motion.div>
        
        {/* Event Cards Grid */}
        <motion.div 
          variants={containerVariants}
          initial="hidden"
          animate="show"
          className="grid grid-cols-1 md:grid-cols-2 gap-6 w-full max-w-5xl relative z-10"
        >
          {events.map((ev) => {
            const folderCount = ev.folders?.length || 0;
            const photoCount = ev.folders?.reduce((s, f) => s + (f.photos?.length || 0), 0) || 0;
            const isCompleted = ev.status === 'awaiting_approval' || ev.status === 'downloaded';

            return (
              <motion.button 
                variants={itemVariants}
                whileHover={{ scale: 1.02, y: -4 }}
                whileTap={{ scale: 0.98 }}
                key={ev.id} 
                onClick={() => navigate(`/client/photoselection/${ev.id}`)} 
                className="group relative flex flex-col text-left rounded-[2rem] border border-white/10 hover:border-gold/40 transition-all duration-500 overflow-hidden shadow-xl hover:shadow-[0_20px_60px_rgba(212,175,55,0.15)] bg-black/40 backdrop-blur-md"
              >
                {/* Background Shimmer */}
                <div className="absolute inset-0 bg-gradient-to-br from-gold/0 via-gold/5 to-white/5 opacity-0 group-hover:opacity-100 transition-opacity duration-700" />
                <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-gold/50 to-transparent scale-x-0 group-hover:scale-x-100 transition-transform duration-700 origin-left" />

                <div className="p-8 relative z-10 flex flex-col h-full w-full">
                  <div className="flex justify-between items-start mb-12">
                    <div>
                      <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/5 border border-white/10 text-gold text-[10px] uppercase tracking-widest font-bold mb-4">
                        <span className="w-1.5 h-1.5 rounded-full bg-gold animate-pulse"></span>
                        {ev.category || 'Event'}
                      </span>
                      <h3 className="text-3xl text-white font-serif group-hover:text-gold transition-colors duration-300 leading-tight">
                        {ev.eventName}
                      </h3>
                    </div>
                    
                    <div className="w-12 h-12 rounded-full bg-white/5 group-hover:bg-gold flex items-center justify-center transition-all duration-500 shrink-0 border border-white/10 group-hover:border-gold group-hover:shadow-[0_0_20px_rgba(212,175,55,0.4)]">
                      <ChevronRight className="w-5 h-5 text-silver/60 group-hover:text-black transition-colors duration-300" />
                    </div>
                  </div>

                  <div className="mt-auto pt-6 border-t border-white/[0.06] flex items-center justify-between text-xs sm:text-sm text-silver/50 font-medium">
                    <div className="flex items-center gap-4">
                      {ev.date && (
                        <span className="flex items-center gap-1.5 text-white/80">
                          <Calendar className="w-4 h-4 text-gold/70" />
                          {new Date(ev.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                        </span>
                      )}
                      <span className="hidden sm:flex items-center gap-1.5">
                        <Folder className="w-4 h-4 text-silver/40" />
                        {folderCount} Folders
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {isCompleted ? (
                        <span className="flex items-center gap-1.5 text-emerald-400 bg-emerald-400/10 px-2 py-1 rounded border border-emerald-400/20">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Done
                        </span>
                      ) : (
                        <span className="flex items-center gap-1.5">
                          <FileImage className="w-4 h-4 text-silver/40" />
                          {photoCount} Photos
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </motion.button>
            );
          })}
        </motion.div>
      </div>
    );
  }

  // ── Main Portal ───────────────────────────────────────────────────────────
  if (!activeEvent) {
    return (
      <div className="min-h-screen-safe bg-[#050505] flex flex-col items-center justify-center p-6 text-center safe-top">
        <p className="text-silver/50 mb-2 text-lg">No active events found.</p>
        <p className="text-silver/30 text-sm">Please contact Yogi Studio if you believe this is an error.</p>
      </div>
    );
  }

  // ── Submitted view ────────────────────────────────────────────────────────
  if (submitted || activeEvent.status === 'awaiting_approval' || activeEvent.status === 'approved' || activeEvent.status === 'downloaded') {
    return (
      <SuccessScreen
        coupleName={eventInfo.coupleName}
        selectedCount={selectedIds.size > 0 ? selectedIds.size : null} // Fallback if re-loaded
        rejectedCount={rejectedIds.size}
        totalCount={eventInfo.totalPhotos}
        onEditResponse={handleEditResponse}
      />
    );
  }


  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.5 }}
      className="min-h-screen-safe bg-[#050505]"
    >
      {/* Subtle top gradient ambient */}
      <div className="fixed top-0 left-0 right-0 h-64 bg-gradient-to-b from-gold/[0.03] to-transparent pointer-events-none z-0" />

      <div className="relative z-10 px-4 md:px-8 lg:px-16 pt-16 pb-[calc(9rem+env(safe-area-inset-bottom))] max-w-7xl mx-auto safe-top">
        
        {/* Event Header is always visible at the top */}
        <WelcomeHeader
          coupleName={eventInfo?.coupleName}
          eventName={eventInfo.eventName}
          eventDate={eventInfo.eventDate}
          eventType={eventInfo.eventType}
          photographerName={eventInfo.photographerName}
          package={eventInfo.package}
          totalPhotos={eventInfo.totalPhotos}
          reviewedCount={reviewedCount}
        />

        <AnimatePresence mode="wait">
          {!activeFolderId || !activeFolder ? (
            /* LEVEL 1: Folder Grid */
            <motion.div
              key="folder-grid"
              initial={{ opacity: 0, x: -20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.3 }}
            >
              {events.length > 1 && (
                <button
                  onClick={handleBackToEvents}
                  className="flex items-center gap-2 text-silver/50 hover:text-white transition-colors mb-6 group"
                >
                  <div className="w-8 h-8 rounded-full bg-white/5 flex items-center justify-center group-hover:bg-white/10 transition-colors">
                    <ChevronLeft className="w-4 h-4" />
                  </div>
                  <span className="text-sm font-medium">Back to Events</span>
                </button>
              )}
              <FolderGrid
                eventId={activeEvent.id}
                folders={folders}
                customerProfileImage={activeEvent.customerProfileImage}
                selectedIds={selectedIds}
                rejectedIds={rejectedIds}
                folderProgress={folderProgress}
                folderStates={folderStates}
                onSelectFolder={(id) => {
                  setFolderSaveError('');
                  setFolderSaveNotice('');
                  navigate(`/client/photoselection/${activeEvent.id}/folder/${id}`);
                }}
              />

              {savedFoldersCount > 0 && (
                <div className="mt-8 rounded-2xl glass border border-gold/25 bg-gradient-to-r from-[#100e09] via-[#0b0b0b] to-[#100e09] px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-gold/80 flex items-center gap-1.5 mb-1">
                      <Star className="w-3.5 h-3.5 fill-gold text-gold" />
                      Share Your Experience
                    </p>
                    <p className="text-xs sm:text-sm text-silver/75">
                      Loving your selection gallery? Leave us a quick review or book your next family function.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <a
                      href="https://share.google/JW8D58ccwmDwbmkir"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl gold-gradient text-black font-semibold text-xs hover:brightness-105 transition-all"
                    >
                      <Star className="w-3.5 h-3.5 fill-black" />
                      <span>Write a Google Review</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => navigate('/contact')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-gold/30 bg-gold/10 text-gold hover:bg-gold/20 font-medium text-xs transition-all"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Planning Another Family Event?</span>
                    </button>
                  </div>
                </div>
              )}
            </motion.div>
          ) : (
            /* LEVEL 2: Photo Grid for specific folder */
            <motion.div
              key="photo-grid"
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 20 }}
              transition={{ duration: 0.3 }}
            >
              {/* Back to folders button */}
              <button
                onClick={handleBackToFolders}
                className="flex items-center gap-2 text-silver/50 hover:text-white transition-colors mb-4 group"
              >
                <div className="w-8 h-8 rounded-full bg-white/5 flex items-center justify-center group-hover:bg-white/10 transition-colors">
                  <ChevronLeft className="w-4 h-4" />
                </div>
                <span className="text-sm font-medium">Back to Folders</span>
              </button>

              {/* Sticky Folder Save Bar */}
              <div className="sticky top-[calc(3.75rem+env(safe-area-inset-top))] z-30 mb-6 rounded-2xl glass-strong border border-white/10 px-4 py-3.5 sm:px-5 sm:py-4 shadow-2xl shadow-black/40 backdrop-blur-xl">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-serif text-xl sm:text-2xl text-white font-light truncate">
                        {activeFolder.name}
                      </h2>
                      <span className="text-silver/40 text-xs whitespace-nowrap">
                        · {currentFolderPhotos.length} Photos
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs">
                      <span className="inline-flex items-center gap-1 text-gold">
                        <Heart className="w-3 h-3 fill-current" />
                        {activeFolderSelCount} selected
                      </span>
                      <span className="inline-flex items-center gap-1 text-red-400/90">
                        <X className="w-3 h-3" strokeWidth={2.5} />
                        {activeFolderRejCount} rejected
                      </span>
                      {activeFolderStatus === 'saved' && activeFolderSavedTimeLabel && (
                        <span className="text-emerald-400/80 text-[11px]">
                          · Saved {activeFolderSavedTimeLabel}
                        </span>
                      )}
                      {activeFolderStatus === 'unsaved_changes' && (
                        <span className="text-amber-300/90 text-[11px]">
                          · Edited after last save
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {activeFolderStatus === 'saved' ? (
                      <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-xs sm:text-sm font-medium">
                        <FolderCheck className="w-4 h-4 text-emerald-400" />
                        <span>Saved ✓</span>
                        {activeFolderSavedTimeLabel && (
                          <span className="hidden md:inline text-[11px] text-emerald-300/75">
                            · {activeFolderSavedTimeLabel}
                          </span>
                        )}
                      </div>
                    ) : (
                      <motion.button
                        type="button"
                        onClick={handleSaveActiveFolder}
                        disabled={isSavingActiveFolder}
                        whileHover={!isSavingActiveFolder ? { scale: 1.02 } : {}}
                        whileTap={!isSavingActiveFolder ? { scale: 0.97 } : {}}
                        className={`inline-flex items-center justify-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl text-xs sm:text-sm font-semibold transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed w-full sm:w-auto ${
                          activeFolderStatus === 'unsaved_changes'
                            ? 'bg-amber-400 hover:bg-amber-300 text-black shadow-lg shadow-amber-500/20'
                            : 'gold-gradient text-black shadow-lg shadow-gold/20'
                        }`}
                      >
                        {isSavingActiveFolder ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Saving...</span>
                          </>
                        ) : activeFolderStatus === 'unsaved_changes' ? (
                          <>
                            <Save className="w-4 h-4" />
                            <span>Save Changes</span>
                          </>
                        ) : (
                          <>
                            <Save className="w-4 h-4" />
                            <span>Save Folder</span>
                          </>
                        )}
                      </motion.button>
                    )}
                  </div>
                </div>

                {folderSaveError && (
                  <p className="mt-2 text-xs text-red-400">{folderSaveError}</p>
                )}
                {!folderSaveError && folderSaveNotice && (
                  <p className="mt-2 text-xs text-emerald-400">{folderSaveNotice}</p>
                )}
              </div>

              {activeFolderStatus === 'saved' && (
                <div className="mb-6 rounded-2xl glass border border-gold/25 bg-gradient-to-r from-[#100e09] via-[#0b0b0b] to-[#100e09] px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-gold/80 flex items-center gap-1.5 mb-0.5">
                      <Star className="w-3 h-3 fill-gold text-gold" />
                      Share Your Experience
                    </p>
                    <p className="text-xs text-silver/70">
                      Happy with your photos? Share a Google review or plan your next family event.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href="https://share.google/JW8D58ccwmDwbmkir"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl gold-gradient text-black font-semibold text-xs hover:brightness-105 transition-all"
                    >
                      <Star className="w-3.5 h-3.5 fill-black" />
                      <span>Write a Google Review</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => navigate('/contact')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gold/30 bg-gold/10 text-gold hover:bg-gold/20 font-medium text-xs transition-all"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Planning Another Family Event?</span>
                    </button>
                  </div>
                </div>
              )}

              <PhotoGrid
                eventId={activeEvent.id}
                photos={currentFolderPhotos}
                selectedIds={selectedIds}
                rejectedIds={rejectedIds}
                onToggleSelect={handleToggleSelect}
                onToggleReject={handleToggleReject}
                onOpenLightbox={setLightboxIdx}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Fullscreen lightbox (scoped to the currently active folder's photos) */}
      <AnimatePresence>
        {lightboxIdx !== null && activeFolder && (
          <GalleryLightbox
            eventId={activeEvent.id}
            photos={currentFolderPhotos}
            startIndex={lightboxIdx}
            selectedIds={selectedIds}
            rejectedIds={rejectedIds}
            comments={comments}
            onSelect={handleToggleSelect}
            onReject={handleToggleReject}
            onComment={handleUpdateComment}
            onClose={() => setLightboxIdx(null)}
          />
        )}
      </AnimatePresence>

      {/* Summary drawer (shows all photos globally) */}
      <SelectionSummaryDrawer
        isOpen={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        photos={allPhotos} 
        selectedIds={selectedIds}
        rejectedIds={rejectedIds}
        onRevertSelect={handleRevertSelect}
        onRevertReject={handleRevertReject}
      />

      {/* Finalise modal */}
      <FinaliseModal
        isOpen={finaliseOpen}
        onConfirm={handleFinalise}
        onCancel={() => setFinaliseOpen(false)}
        selectedCount={selectedIds.size}
        rejectedCount={rejectedIds.size}
        totalCount={eventInfo.totalPhotos}
        savedFoldersCount={savedFoldersCount}
        totalFoldersCount={folders.length}
        unsavedChangesCount={unsavedChangesCount}
      />

      {/* Undo toast */}
      <UndoToast
        visible={undoToast.visible}
        message={undoToast.message}
        onUndo={handleUndo}
      />

      {/* Customer Global Controls */}
      <div className="fixed top-4 right-4 sm:top-6 sm:right-6 z-50 flex items-center gap-2">
        <button onClick={() => setShowCustomerDeleteConfirm(true)} title="Delete Account" className="p-2 sm:p-2.5 rounded-full bg-red-500/10 text-red-500/80 hover:bg-red-500/20 hover:text-red-500 transition-colors backdrop-blur-md">
          <UserX className="w-4 h-4 sm:w-5 sm:h-5" />
        </button>
        <button onClick={handleCustomerLogout} title="Logout" className="p-2 sm:p-2.5 rounded-full bg-white/5 text-silver/60 hover:bg-white/10 hover:text-white transition-colors backdrop-blur-md">
          <LogOut className="w-4 h-4 sm:w-5 sm:h-5" />
        </button>
      </div>

      {/* Sticky action bar (Global) */}
      <StickyActionBar
        selectedCount={selectedIds.size}
        rejectedCount={rejectedIds.size}
        totalPhotos={eventInfo.totalPhotos}
        onOpenSummary={() => setDrawerOpen(true)}
        onFinalise={() => setFinaliseOpen(true)}
      />

      {/* Delete Account Modal */}
      <AnimatePresence>
        {showCustomerDeleteConfirm && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowCustomerDeleteConfirm(false)}
              className="absolute inset-0 bg-black/80 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="relative bg-[#111] border border-red-500/20 rounded-2xl p-6 w-full max-w-md shadow-2xl"
            >
              <div className="flex items-center gap-4 text-red-500 mb-4">
                <div className="w-12 h-12 rounded-full bg-red-500/10 flex items-center justify-center shrink-0">
                  <UserX className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-xl font-serif text-white">Delete Customer Account</h3>
                  <p className="text-sm text-silver/60">This action cannot be undone.</p>
                </div>
              </div>
              
              <div className="space-y-4 mb-8 text-silver/80 text-sm">
                <p>Are you sure you want to permanently delete your account?</p>
                <p className="text-red-400/80 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>You will lose access to all your galleries immediately.</span>
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  onClick={() => setShowCustomerDeleteConfirm(false)}
                  disabled={isDeletingCustomer}
                  className="flex-1 px-4 py-3 rounded-xl font-medium text-silver hover:text-white bg-white/5 hover:bg-white/10 transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleCustomerDeleteAccount}
                  disabled={isDeletingCustomer}
                  className="flex-1 px-4 py-3 rounded-xl font-medium text-white bg-red-500/80 hover:bg-red-500 transition-colors flex items-center justify-center gap-2"
                >
                  {isDeletingCustomer ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white/20 border-t-white rounded-full animate-spin" />
                      Deleting...
                    </>
                  ) : (
                    'Yes, Delete My Account'
                  )}
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
