import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Routes, Route, useNavigate, useLocation, Navigate } from 'react-router-dom';
import {
  LayoutDashboard, UserPlus, Images, Users, Megaphone, Briefcase,
  ChevronLeft, ChevronRight, LogOut, Camera, Menu, X, Bell, CheckCheck, FolderCheck, Clock
} from 'lucide-react';
import AdminOverview       from './AdminOverview';
import AddUserSection      from './AddUserSection';
import PortfolioManager    from './PortfolioManager';
import UserManagement      from './UserManagement';
import AIPhotoModel        from './AIPhotoModel';
import CRMManager          from './CRMManager';
import NotificationManager from './NotificationManager';
import { ref, deleteObject, listAll } from 'firebase/storage';
import { signOut } from 'firebase/auth';
import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { storage, auth } from '../../lib/firebase';
import yogiLogo from '../../assets/Headerlogo.png';
import {
  adminFetch,
  clearAdminSession,
  getAdminNotifications,
  markAdminNotificationRead,
  markAllAdminNotificationsRead,
} from '../../lib/api';
import {
  registerAdminPushToken,
  unregisterAdminPushToken,
} from '../../lib/apiLeads';

function formatNotifTimeAgo(iso) {
  if (!iso) return '';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

// ── Seed data (legacy reference) ───────────────────────────────────────────────
const seedUsers = [
  { id: 1, name: 'Sarah Henderson', phone: '+91 98765 43210', createdAt: '2026-01-15', status: 'active' },
  { id: 2, name: 'Raj Mehta',       phone: '+91 87654 32109', createdAt: '2026-02-20', status: 'active' },
  { id: 3, name: 'Olivia Park',     phone: '+91 76543 21098', createdAt: '2026-03-10', status: 'active' },
];

const seedEvents = [
  { id: 1, userId: 1, eventName: 'The Henderson Wedding', category: 'Wedding',     date: '2026-10-14', notes: 'Beach ceremony at sunset.', accessToken: 'SJH-7842', status: 'awaiting_approval', downloadedAt: null },
  { id: 2, userId: 1, eventName: 'Pre-Wedding Shoot',     category: 'Engagement',  date: '2026-09-01', notes: '',                          accessToken: 'SJH-PRE1', status: 'complete',           downloadedAt: '2026-09-10' },
  { id: 3, userId: 2, eventName: 'Executive Headshots',   category: 'Portrait',    date: '2026-11-20', notes: '',                          accessToken: 'RM-4487',  status: 'active',             downloadedAt: null },
  { id: 4, userId: 3, eventName: 'Rooftop Celebration',   category: 'Corporate',   date: '2026-09-28', notes: '',                          accessToken: 'ODP-9910', status: 'pending',            downloadedAt: null },
];

const seedFolders = [
  { id: 1, eventId: 1, name: 'Ceremony',      photos: [] },
  { id: 2, eventId: 1, name: 'Reception',     photos: [] },
  { id: 3, eventId: 2, name: 'Outdoor Shoot', photos: [] },
  { id: 4, eventId: 3, name: 'Studio Shots',  photos: [] },
];

// Keep reference lint-clean
void [seedUsers, seedEvents, seedFolders];

// ── Nav items ─────────────────────────────────────────────────────────────────
const navItems = [
  { id: 'overview',      label: 'Dashboard',      icon: LayoutDashboard },
  { id: 'crm',           label: 'CRM Management', icon: Briefcase },
  { id: 'aimodel',       label: 'AI Photo Model', icon: Camera },
  { id: 'adduser',       label: 'Add User',       icon: UserPlus },
  { id: 'portfolio',     label: 'Portfolio',      icon: Images },
  { id: 'users',         label: 'Users',          icon: Users },
  { id: 'notifications', label: 'Notifications',  icon: Megaphone },
];

function SidebarContent({
  isMobile,
  sidebarOpen,
  activeTab,
  onNavigateTab,
  onCloseMobile,
  onToggleSidebar,
}) {
  return (
    <>
      {/* Logo */}
      <div className="flex items-center justify-between gap-3 px-4 py-6 border-b border-white/[0.06] overflow-hidden shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 overflow-hidden border border-white/10">
            <img src={yogiLogo} alt="Yogi Studio" className="w-full h-full object-cover" />
          </div>
          <AnimatePresence>
            {(sidebarOpen || isMobile) && (
              <motion.div
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -8 }}
                transition={{ duration: 0.2 }}
              >
                <p className="text-white font-serif text-sm font-light whitespace-nowrap">Yogi Studio</p>
                <p className="text-gold/60 text-[10px] tracking-[0.25em] uppercase whitespace-nowrap">Admin Portal</p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        {isMobile && (
          <button onClick={onCloseMobile} className="p-2 text-silver/50 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Nav links */}
      <nav className="flex-1 py-4 space-y-1 px-2 overflow-y-auto">
        {navItems.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <motion.button
              key={id}
              onClick={() => {
                onNavigateTab(id);
                if (isMobile) onCloseMobile();
              }}
              whileHover={{ x: 2 }}
              whileTap={{ scale: 0.97 }}
              className={`
                w-full flex items-center gap-3 px-3 py-3 rounded-xl text-left transition-all duration-200
                ${active
                  ? 'bg-gold/10 border border-gold/20 text-gold'
                  : 'text-silver/50 hover:text-white hover:bg-white/[0.04] border border-transparent'}
              `}
            >
              <Icon className={`w-5 h-5 flex-shrink-0 ${active ? 'text-gold' : ''}`} />
              <AnimatePresence>
                {(sidebarOpen || isMobile) && (
                  <motion.span
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.15 }}
                    className="text-sm font-medium whitespace-nowrap overflow-hidden"
                  >
                    {label}
                  </motion.span>
                )}
              </AnimatePresence>
            </motion.button>
          );
        })}
      </nav>

      {/* Collapse toggle (Desktop only) */}
      {!isMobile && (
        <div className="px-2 pb-4 shrink-0">
          <button
            onClick={onToggleSidebar}
            className="w-full flex items-center gap-3 px-3 py-3 rounded-xl text-silver/30 hover:text-white hover:bg-white/[0.04] transition-colors"
          >
            {sidebarOpen
              ? <ChevronLeft className="w-5 h-5 flex-shrink-0" />
              : <ChevronRight className="w-5 h-5 flex-shrink-0" />}
            <AnimatePresence>
              {sidebarOpen && (
                <motion.span
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="text-xs whitespace-nowrap"
                >
                  Collapse
                </motion.span>
              )}
            </AnimatePresence>
          </button>
        </div>
      )}
    </>
  );
}

export default function AdminDashboard() {
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  
  // Extract 'overview', 'users', etc. from the URL
  const pathParts = location.pathname.split('/');
  const activeTab = pathParts[2] || 'overview';

  const handleLogout = async () => {
    if (Capacitor.isNativePlatform()) {
      await unregisterAdminPushToken().catch(() => {});
    }
    clearAdminSession();
    try {
      if (Capacitor.isNativePlatform()) {
        await FirebaseAuthentication.signOut();
      } else if (auth.currentUser) {
        await signOut(auth);
      }
    } catch (err) {
      console.error('Admin sign out error:', err);
    }
    navigate('/');
  };

  // ── Shared state ─────────────────────────────────────────────────────────
  const [users,   setUsers]   = useState([]);
  const [events,  setEvents]  = useState([]);
  const [folders, setFolders] = useState([]);
  const eventsRef = useRef([]);
  const foldersRef = useRef([]);

  // ── In-App Notifications State ───────────────────────────────────────────
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifMarkingAll, setNotifMarkingAll] = useState(false);
  const notifDropdownRef = useRef(null);
  const prevUnreadCountRef = useRef(null);
  const prevLatestNotifKeyRef = useRef(null);

  const fetchDashboardData = useCallback(async () => {
    try {
      const [usersRes, eventsRes] = await Promise.all([
        adminFetch(`/admin/users`),
        adminFetch(`/admin/events`)
      ]);

      if (usersRes.ok) {
        const usersData = await usersRes.json();
        setUsers(usersData.users || []);
      }
      if (eventsRes.ok) {
        const eventsData = await eventsRes.json();
        const fetchedEvents = eventsData.events || [];

        eventsRef.current = fetchedEvents;
        setEvents(fetchedEvents);

        // Flatten nested folders from events to match frontend flat-state
        const allFolders = [];
        fetchedEvents.forEach(ev => {
          if (ev.folders) {
            ev.folders.forEach(f => {
              allFolders.push({ ...f, eventId: ev.id });
            });
          }
        });
        foldersRef.current = allFolders;
        setFolders(allFolders);
      }
    } catch (err) {
      console.error("Failed to fetch dashboard data:", err);
    }
  }, []);

  const fetchNotifications = useCallback(async ({ isPoll = false } = {}) => {
    try {
      const data = await getAdminNotifications();
      const list = Array.isArray(data?.notifications) ? data.notifications : [];
      const nextUnread =
        typeof data?.unreadCount === 'number'
          ? data.unreadCount
          : list.filter((n) => !n.readAt).length;
      const latestKey = list[0] ? (list[0].id || list[0].SK || list[0].createdAt) : null;

      const hadBaseline = prevUnreadCountRef.current !== null;
      const unreadIncreased = hadBaseline && nextUnread > prevUnreadCountRef.current;
      const newerArrival =
        hadBaseline &&
        latestKey &&
        latestKey !== prevLatestNotifKeyRef.current &&
        nextUnread > 0;

      prevUnreadCountRef.current = nextUnread;
      prevLatestNotifKeyRef.current = latestKey;
      setNotifications(list);
      setUnreadCount(nextUnread);

      if (isPoll && (unreadIncreased || newerArrival)) {
        fetchDashboardData();
      }
    } catch (err) {
      console.error("Failed to fetch notifications:", err);
    }
  }, [fetchDashboardData]);

  useEffect(() => {
    let active = true;
    const init = async () => {
      await Promise.resolve();
      if (!active) return;
      await Promise.all([fetchDashboardData(), fetchNotifications({ isPoll: false })]);
    };
    init();
    if (Capacitor.isNativePlatform()) {
      registerAdminPushToken().catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [fetchDashboardData, fetchNotifications]);

  // Poll notifications every 30s + on window focus / tab return
  useEffect(() => {
    const poll = () => fetchNotifications({ isPoll: true });
    const interval = setInterval(poll, 30000);
    const onFocus = () => poll();
    const onVisibilityChange = () => {
      if (!document.hidden) poll();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [fetchNotifications]);

  // Close notifications dropdown on outside click or Escape
  useEffect(() => {
    if (!notifOpen) return;
    const onPointerDown = (e) => {
      if (notifDropdownRef.current && !notifDropdownRef.current.contains(e.target)) {
        setNotifOpen(false);
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setNotifOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [notifOpen]);

  const handleNotificationClick = async (notif) => {
    setNotifOpen(false);
    const notifKey = notif.id || notif.SK;

    if (!notif.readAt && notifKey) {
      const nowIso = new Date().toISOString();
      setNotifications((prev) =>
        prev.map((item) => ((item.id || item.SK) === notifKey ? { ...item, readAt: nowIso } : item))
      );
      setUnreadCount((prev) => {
        const next = Math.max(0, prev - 1);
        prevUnreadCountRef.current = next;
        return next;
      });
      markAdminNotificationRead(notifKey).catch((err) => {
        console.error('Failed to mark notification read:', err);
      });
    }

    // Quietly refresh events so folderProgress is fresh when landing on the event detail
    fetchDashboardData({ silent: true });

    if (notif.eventId) {
      const targetUrl = notif.folderId
        ? `/admin/users/event/${notif.eventId}?folderId=${encodeURIComponent(notif.folderId)}`
        : `/admin/users/event/${notif.eventId}`;
      navigate(targetUrl);
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    if (notifMarkingAll || unreadCount === 0) return;
    setNotifMarkingAll(true);
    const nowIso = new Date().toISOString();
    setNotifications((prev) => prev.map((n) => (n.readAt ? n : { ...n, readAt: nowIso })));
    setUnreadCount(0);
    prevUnreadCountRef.current = 0;

    try {
      await markAllAdminNotificationsRead();
    } catch (err) {
      console.error('Failed to mark all notifications read:', err);
      fetchNotifications({ isPoll: false });
    } finally {
      setNotifMarkingAll(false);
    }
  };

  // Users
  const addUser    = (u)  => setUsers((p) => [u, ...p]);
  const deleteUser = async (id) => {
    console.log("Starting deleteUser for id:", id);
    const userToDel = users.find(u => String(u.id) === String(id));
    if (!userToDel) {
      console.log("userToDel NOT FOUND!");
      return;
    }
    console.log("userToDel found:", userToDel);

    // Cascade delete all photos in Firebase Storage for this user's events
    const evIds = events.filter((e) => e.customerPhone === userToDel.phone).map((e) => e.id);
    const userFolders = folders.filter((f) => evIds.includes(f.eventId));
    for (const folder of userFolders) {
      if (folder.photos && folder.photos.length > 0) {
        for (const ph of folder.photos) {
          try { 
            console.log("Deleting photo:", ph.id);
            await deleteObject(ref(storage, `events/folders/${folder.id}/${ph.id}`)); 
          } catch(e) { 
            console.error("Failed to delete photo:", e); 
          }
        }
      }
    }

    console.log("Finished deleting photos. Now sending DELETE fetch to backend...");
    try {
      const res = await adminFetch(`/admin/users/${encodeURIComponent(userToDel.phone)}`, {
        method: 'DELETE'
      });
      console.log("Delete response status:", res.status);
      if (!res.ok) throw new Error("Failed to delete user");

      setUsers((p) => p.filter((u) => String(u.id) !== String(id)));
      setEvents((p) => p.filter((e) => e.customerPhone !== userToDel.phone));
      setFolders((p) => p.filter((f) => !evIds.includes(f.eventId)));
    } catch (err) {
      console.error(err);
      alert("Error deleting user: " + err.message);
    }
  };

  // Events
  const addEvent = async (eventPayload) => {
    try {
      const res = await adminFetch(`/admin/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(eventPayload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      
      const newEvent = { ...data.event };
      eventsRef.current = [newEvent, ...eventsRef.current];
      setEvents(eventsRef.current);
    } catch (err) {
      console.error("Failed to add event:", err);
      alert("Error adding event: " + err.message);
    }
  };
  const deleteEvent = async (id) => {
    const eventToDel = eventsRef.current.find(e => String(e.id) === String(id));
    if (!eventToDel) return;

    // Cascade delete all photos in Firebase Storage for this event
    const eventFolders = foldersRef.current.filter(f => String(f.eventId) === String(id));
    for (const folder of eventFolders) {
      if (folder.photos && folder.photos.length > 0) {
        for (const ph of folder.photos) {
          try { await deleteObject(ref(storage, `events/folders/${folder.id}/${ph.id}`)); } catch(e) { console.error(e); }
        }
      }
    }

    // Completely wipe AI Photos & Index from Firebase Storage
    try {
      // Delete the JSON index
      await deleteObject(ref(storage, `events/${id}/face_index.json`));
    } catch(e) { console.log('No AI face_index.json to delete or error:', e); }

    try {
      // List and delete all photos inside the event's AI photos folder
      const aiPhotosRef = ref(storage, `events/${id}/photos`);
      const listResult = await listAll(aiPhotosRef);
      const deletePromises = listResult.items.map(itemRef => deleteObject(itemRef));
      await Promise.all(deletePromises);
    } catch(e) { console.log('No AI photos to delete or error:', e); }

    try {
      const res = await adminFetch(`/admin/events/${id}?phone=${encodeURIComponent(eventToDel.customerPhone)}`, {
        method: 'DELETE'
      });
      if (!res.ok) throw new Error("Failed to delete event");

      eventsRef.current = eventsRef.current.filter((e) => String(e.id) !== String(id));
      foldersRef.current = foldersRef.current.filter((f) => String(f.eventId) !== String(id));
      setEvents(eventsRef.current);
      setFolders(foldersRef.current);
    } catch (err) {
      console.error(err);
      alert("Error deleting event: " + err.message);
    }
  };
  const updateEvent = async (id, patch) => {
    const ev = eventsRef.current.find(e => String(e.id) === String(id));
    if (!ev) return;
    eventsRef.current = eventsRef.current.map((e) => (String(e.id) === String(id) ? { ...e, ...patch } : e));
    setEvents(eventsRef.current);
    try {
      await adminFetch(`/admin/events/${id}?phone=${encodeURIComponent(ev.customerPhone)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
    } catch(err) { console.error("Event patch error", err); }
  };

  const handleAcknowledgeFolderLocal = useCallback((eventId, folderId, serverFolderEntry = null) => {
    const fid = String(folderId);
    const nowIso = new Date().toISOString();
    eventsRef.current = eventsRef.current.map((ev) => {
      if (String(ev.id) !== String(eventId)) return ev;
      const existingFp = ev.folderProgress?.[fid] || {};
      const entryPatch =
        serverFolderEntry && serverFolderEntry[fid]
          ? serverFolderEntry[fid]
          : serverFolderEntry && typeof serverFolderEntry === 'object'
          ? serverFolderEntry
          : {};
      const mergedEntry = {
        ...existingFp,
        ...entryPatch,
        adminDownloadedAt: entryPatch.adminDownloadedAt || nowIso,
        adminSeenAt: entryPatch.adminSeenAt || existingFp.adminSeenAt || nowIso,
      };
      return {
        ...ev,
        folderProgress: {
          ...(ev.folderProgress || {}),
          [fid]: mergedEntry,
        },
      };
    });
    setEvents(eventsRef.current);
  }, []);

  // Folders & Photos - Sync to Backend using refs so incremental batch uploads never drop prior batches
  const syncEventFolders = async (eventId, newFlatFolders) => {
    const ev = eventsRef.current.find(e => String(e.id) === String(eventId));
    if (!ev) return;
    const eventFolders = newFlatFolders.filter(f => String(f.eventId) === String(eventId));

    eventsRef.current = eventsRef.current.map(e => String(e.id) === String(eventId) ? { ...e, folders: eventFolders } : e);
    setEvents(eventsRef.current);

    try {
      await adminFetch(`/admin/events/${eventId}?phone=${encodeURIComponent(ev.customerPhone)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folders: eventFolders })
      });
    } catch(err) { console.error("Folder sync error:", err); }
  };

  const addFolder = (f) => {
    const newFolders = [...foldersRef.current, f];
    foldersRef.current = newFolders;
    setFolders(newFolders);
    syncEventFolders(f.eventId, newFolders);
  };

  const deleteFolder = async (id) => {
    const folderToDel = foldersRef.current.find(f => String(f.id) === String(id));
    if (!folderToDel) return;

    // Delete all photos in the folder from Firebase Storage
    if (folderToDel.photos && folderToDel.photos.length > 0) {
      for (const ph of folderToDel.photos) {
        try {
          const photoRef = ref(storage, `events/folders/${id}/${ph.id}`);
          await deleteObject(photoRef);
        } catch (err) {
          console.error("Error deleting photo from storage:", err);
        }
      }
    }

    const newFolders = foldersRef.current.filter((f) => String(f.id) !== String(id));
    foldersRef.current = newFolders;
    setFolders(newFolders);
    syncEventFolders(folderToDel.eventId, newFolders);
  };

  const renameFolder = (id, name) => {
    const folderToEdit = foldersRef.current.find(f => String(f.id) === String(id));
    if (!folderToEdit) return;
    const newFolders = foldersRef.current.map((f) => (String(f.id) === String(id) ? { ...f, name } : f));
    foldersRef.current = newFolders;
    setFolders(newFolders);
    syncEventFolders(folderToEdit.eventId, newFolders);
  };

  const addPhotosToFolder = (folderId, photos) => {
    const folderToEdit = foldersRef.current.find(f => String(f.id) === String(folderId));
    if (!folderToEdit) return;
    const newFolders = foldersRef.current.map((f) => {
      if (String(f.id) !== String(folderId)) return f;
      const existingPhotos = f.photos || [];
      const existingIds = new Set(existingPhotos.map((p) => p.id));
      const uniqueNew = photos.filter((p) => !existingIds.has(p.id));
      return { ...f, photos: [...existingPhotos, ...uniqueNew] };
    });
    foldersRef.current = newFolders;
    setFolders(newFolders);
    syncEventFolders(folderToEdit.eventId, newFolders);
  };

  const setFolderCoverImage = (folderId, photoUrl) => {
    const folderToEdit = foldersRef.current.find(f => String(f.id) === String(folderId));
    if (!folderToEdit) return;
    const newFolders = foldersRef.current.map((f) => (String(f.id) === String(folderId) ? { ...f, coverImage: photoUrl } : f));
    foldersRef.current = newFolders;
    setFolders(newFolders);
    syncEventFolders(folderToEdit.eventId, newFolders);
  };

  const deletePhotoFromFolder = async (folderId, photoId) => {
    const folderToEdit = foldersRef.current.find(f => String(f.id) === String(folderId));
    if (!folderToEdit) return;

    // Delete single photo from Firebase Storage
    try {
      const photoRef = ref(storage, `events/folders/${folderId}/${photoId}`);
      await deleteObject(photoRef);
    } catch (err) {
      console.error("Error deleting photo from storage:", err);
    }

    const newFolders = foldersRef.current.map((f) =>
      String(f.id) === String(folderId)
        ? { ...f, photos: (f.photos || []).filter((ph) => String(ph.id) !== String(photoId)) }
        : f
    );
    foldersRef.current = newFolders;
    setFolders(newFolders);
    syncEventFolders(folderToEdit.eventId, newFolders);
  };

  const currentLabel = navItems.find((n) => n.id === activeTab)?.label ?? '';

  return (
    <div className="flex min-h-screen bg-[#050505]">

      {/* ── Desktop Sidebar ── */}
      <motion.aside
        animate={{ width: sidebarOpen ? 240 : 72 }}
        transition={{ duration: 0.3, ease: 'easeInOut' }}
        className="hidden md:flex flex-shrink-0 flex-col border-r border-white/[0.06] bg-[#0B0B0B] relative z-20 overflow-hidden"
      >
        <SidebarContent
          isMobile={false}
          sidebarOpen={sidebarOpen}
          activeTab={activeTab}
          onNavigateTab={(id) => navigate(`/admin/${id}`)}
          onCloseMobile={() => setMobileMenuOpen(false)}
          onToggleSidebar={() => setSidebarOpen((s) => !s)}
        />
      </motion.aside>

      {/* ── Mobile Sidebar Drawer ── */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40 md:hidden"
              onClick={() => setMobileMenuOpen(false)}
            />
            <motion.aside
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 200 }}
              className="fixed top-0 left-0 bottom-0 w-64 bg-[#0B0B0B] border-r border-white/[0.06] z-50 flex flex-col shadow-2xl md:hidden"
            >
              <SidebarContent
                isMobile={true}
                sidebarOpen={sidebarOpen}
                activeTab={activeTab}
                onNavigateTab={(id) => navigate(`/admin/${id}`)}
                onCloseMobile={() => setMobileMenuOpen(false)}
                onToggleSidebar={() => setSidebarOpen((s) => !s)}
              />
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      {/* ── Main ── */}
      <div className="flex-1 flex flex-col overflow-hidden w-full relative">

        {/* Header */}
        <header className="flex items-center justify-between px-4 md:px-8 py-4 md:py-5 border-b border-white/[0.06] bg-[#0B0B0B]/80 backdrop-blur-sm flex-shrink-0 sticky top-0 z-30">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="md:hidden p-2 -ml-2 text-silver/60 hover:text-white"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div>
              <p className="text-gold/70 text-[10px] tracking-[0.35em] uppercase mb-0.5 hidden sm:block">Studio Control</p>
              <h1 className="font-serif text-lg md:text-xl text-white font-light">{currentLabel}</h1>
            </div>
          </div>
          <div className="flex items-center gap-2 md:gap-4">
            {/* In-App Notification Bell */}
            <div ref={notifDropdownRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  const nextOpen = !notifOpen;
                  setNotifOpen(nextOpen);
                  if (nextOpen) fetchNotifications({ isPoll: true });
                }}
                aria-label="Admin Notifications"
                title="Notifications"
                className="relative p-2 rounded-xl text-silver/60 hover:text-white hover:bg-white/[0.06] border border-transparent hover:border-white/10 transition-colors"
              >
                <Bell className="w-4 h-4 md:w-5 md:h-5" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-gold text-black text-[10px] font-bold flex items-center justify-center shadow-lg shadow-gold/30">
                    {unreadCount > 99 ? '99+' : unreadCount}
                  </span>
                )}
              </button>

              <AnimatePresence>
                {notifOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 8, scale: 0.97 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.97 }}
                    transition={{ duration: 0.16 }}
                    className="fixed sm:absolute right-4 sm:right-0 top-16 sm:top-full sm:mt-2 w-[calc(100vw-2rem)] sm:w-96 bg-[#111111] border border-white/10 rounded-2xl shadow-2xl shadow-black/70 overflow-hidden z-50"
                  >
                    <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <p className="text-white text-sm font-medium">Notifications</p>
                        {unreadCount > 0 && (
                          <span className="px-2 py-0.5 rounded-full bg-gold/15 text-gold text-[10px] font-semibold">
                            {unreadCount} new
                          </span>
                        )}
                      </div>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={handleMarkAllNotificationsRead}
                          disabled={notifMarkingAll}
                          className="inline-flex items-center gap-1 text-[11px] text-gold hover:text-gold-light transition-colors disabled:opacity-50"
                        >
                          <CheckCheck className="w-3.5 h-3.5" />
                          Mark all read
                        </button>
                      )}
                    </div>

                    <div className="max-h-[65vh] sm:max-h-[420px] overflow-y-auto divide-y divide-white/[0.05]">
                      {notifications.length === 0 ? (
                        <div className="py-10 px-4 text-center">
                          <Bell className="w-7 h-7 text-silver/20 mx-auto mb-2" />
                          <p className="text-silver/50 text-xs">No folder notifications yet</p>
                        </div>
                      ) : (
                        notifications.map((notif, idx) => {
                          const isUnread = !notif.readAt;
                          const isUpdate = notif.type === 'folder_updated';
                          const isFinalised = notif.type === 'event_finalised';

                          return (
                            <button
                              key={notif.id || notif.SK || idx}
                              type="button"
                              onClick={() => handleNotificationClick(notif)}
                              className={`w-full text-left px-4 py-3.5 hover:bg-white/[0.04] transition-colors flex items-start gap-3 ${
                                isUnread ? 'bg-gold/[0.04]' : ''
                              }`}
                            >
                              <div className="mt-1.5 flex-shrink-0">
                                {isUnread ? (
                                  <span className="block w-2 h-2 rounded-full bg-gold shadow-[0_0_8px_rgba(212,175,55,0.8)]" />
                                ) : (
                                  <FolderCheck className="w-3.5 h-3.5 text-silver/30" />
                                )}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center justify-between gap-2 mb-0.5">
                                  <span className={`text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded ${
                                    isFinalised
                                      ? 'bg-blue-400/15 text-blue-300'
                                      : isUpdate
                                      ? 'bg-amber-400/15 text-amber-300'
                                      : 'bg-emerald-500/15 text-emerald-300'
                                  }`}>
                                    {isFinalised ? 'Finalised' : isUpdate ? 'Updated' : 'Folder Saved'}
                                  </span>
                                  <span className="text-[10px] text-silver/40 flex items-center gap-1 flex-shrink-0">
                                    <Clock className="w-2.5 h-2.5" />
                                    {formatNotifTimeAgo(notif.createdAt)}
                                  </span>
                                </div>
                                <p className="text-white text-xs font-medium truncate">
                                  {notif.eventName || 'Event'}
                                  {notif.folderName ? ` — ${notif.folderName}` : ''}
                                </p>
                                <p className="text-silver/50 text-[11px] truncate mt-0.5">
                                  {notif.customerName || notif.customerPhone || 'Client'}
                                  {typeof notif.selectedCount === 'number'
                                    ? ` · ${notif.selectedCount} selected`
                                    : ''}
                                </p>
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="text-right hidden sm:block">
              <p className="text-white text-sm">Admin</p>
              <p className="text-silver/40 text-xs">Yogi Studio</p>
            </div>
            <div className="w-8 h-8 md:w-9 md:h-9 rounded-full flex items-center justify-center shrink-0 overflow-hidden border border-white/10">
              <img src={yogiLogo} alt="Admin Profile" className="w-full h-full object-cover" />
            </div>
            <button onClick={handleLogout} title="Logout" className="p-2 ml-1 md:ml-0 rounded-lg text-silver/40 hover:text-red-400 hover:bg-red-500/[0.08] transition-colors">
              <LogOut className="w-4 h-4 md:w-5 md:h-5" />
            </button>
          </div>
        </header>

        {/* Page content */}
        <main className="flex-1 overflow-y-auto w-full">
          <AnimatePresence mode="wait">
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.3, ease: 'easeOut' }}
              className="p-4 md:p-8"
            >
              <Routes location={location} key={location.pathname}>
                <Route path="overview" element={
                  <AdminOverview
                    users={users}
                    events={events}
                    folders={folders}
                    onNavigate={(id) => navigate(`/admin/${id}`)}
                    onNavigateEvent={(id) => navigate(`/admin/users/event/${id}`)}
                  />
                } />
                <Route path="adduser" element={
                  <AddUserSection
                    onUserAdded={(u) => { addUser(u); navigate('/admin/users'); }}
                  />
                } />
                <Route path="aimodel" element={<AIPhotoModel />} />
                <Route path="crm" element={
                  <CRMManager
                    users={users}
                    events={events}
                    onRefreshData={() => fetchDashboardData({ silent: true })}
                  />
                } />
                <Route path="portfolio" element={<PortfolioManager />} />
                <Route path="users" element={
                  <UserManagement
                    users={users}
                    events={events}
                    folders={folders}
                    onDeleteUser={deleteUser}
                    onAddEvent={addEvent}
                    onDeleteEvent={deleteEvent}
                    onUpdateEvent={updateEvent}
                    onAddFolder={addFolder}
                    onDeleteFolder={deleteFolder}
                    onRenameFolder={renameFolder}
                    onSetFolderCoverImage={setFolderCoverImage}
                    onAddPhotosToFolder={addPhotosToFolder}
                    onDeletePhotoFromFolder={deletePhotoFromFolder}
                    onAcknowledgeFolder={handleAcknowledgeFolderLocal}
                    onRefreshData={() => fetchDashboardData({ silent: true })}
                  />
                } />
                <Route path="users/event/:eventId" element={
                  <UserManagement
                    users={users}
                    events={events}
                    folders={folders}
                    onDeleteUser={deleteUser}
                    onAddEvent={addEvent}
                    onDeleteEvent={deleteEvent}
                    onUpdateEvent={updateEvent}
                    onAddFolder={addFolder}
                    onDeleteFolder={deleteFolder}
                    onRenameFolder={renameFolder}
                    onSetFolderCoverImage={setFolderCoverImage}
                    onAddPhotosToFolder={addPhotosToFolder}
                    onDeletePhotoFromFolder={deletePhotoFromFolder}
                    onAcknowledgeFolder={handleAcknowledgeFolderLocal}
                    onRefreshData={() => fetchDashboardData({ silent: true })}
                  />
                } />
                <Route path="users/:userId" element={
                  <UserManagement
                    users={users}
                    events={events}
                    folders={folders}
                    onDeleteUser={deleteUser}
                    onAddEvent={addEvent}
                    onDeleteEvent={deleteEvent}
                    onUpdateEvent={updateEvent}
                    onAddFolder={addFolder}
                    onDeleteFolder={deleteFolder}
                    onRenameFolder={renameFolder}
                    onSetFolderCoverImage={setFolderCoverImage}
                    onAddPhotosToFolder={addPhotosToFolder}
                    onDeletePhotoFromFolder={deletePhotoFromFolder}
                    onAcknowledgeFolder={handleAcknowledgeFolderLocal}
                    onRefreshData={() => fetchDashboardData({ silent: true })}
                  />
                } />
                <Route path="notifications" element={
                  <NotificationManager users={users} events={events} />
                } />
                <Route path="*" element={<Navigate to="overview" replace />} />
              </Routes>
            </motion.div>
          </AnimatePresence>
        </main>
      </div>
    </div>
  );
}
