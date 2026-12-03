import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import {
  Users, Camera, Clock, CheckCircle, ImageIcon,
  ArrowRight, FolderOpen, BellRing, Loader2, Send, AlertCircle,
} from 'lucide-react';
import { sendAdminTestPush } from '../../lib/apiAi';

// ── Animated counter ──────────────────────────────────────────────────────────
function AnimatedNumber({ target, duration = 1200 }) {
  const [current, setCurrent] = useState(0);
  useEffect(() => {
    if (target === 0) return;
    let start = 0;
    const step = target / (duration / 16);
    const timer = setInterval(() => {
      start += step;
      if (start >= target) { setCurrent(target); clearInterval(timer); }
      else setCurrent(Math.floor(start));
    }, 16);
    return () => clearInterval(timer);
  }, [target, duration]);
  return <span>{target === 0 ? 0 : current}</span>;
}

// ── KPI card ──────────────────────────────────────────────────────────────────
function KpiCard({ icon: Icon, label, value, sub, color = 'gold', delay = 0 }) {
  const colorMap = {
    gold:    { icon: 'text-gold',         bg: 'bg-gold/10',         border: 'border-gold/20' },
    amber:   { icon: 'text-amber-400',    bg: 'bg-amber-400/10',    border: 'border-amber-400/20' },
    emerald: { icon: 'text-emerald-400',  bg: 'bg-emerald-400/10',  border: 'border-emerald-400/20' },
    blue:    { icon: 'text-blue-400',     bg: 'bg-blue-400/10',     border: 'border-blue-400/20' },
  };
  const c = colorMap[color];
  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay }}
      className={`glass rounded-2xl p-5 border ${c.border} relative overflow-hidden`}
    >
      <div className={`inline-flex p-2.5 rounded-xl ${c.bg} mb-4`}>
        <Icon className={`w-5 h-5 ${c.icon}`} />
      </div>
      <p className="text-2xl sm:text-3xl font-serif text-white font-light mb-1">
        <AnimatedNumber target={value} />
      </p>
      <p className="text-silver/70 text-sm">{label}</p>
      {sub && <p className="text-silver/40 text-xs mt-1">{sub}</p>}
      <div className={`absolute -right-6 -bottom-6 w-20 h-20 rounded-full ${c.bg} blur-2xl opacity-50`} />
    </motion.div>
  );
}

function getEventFolderStats(event, folders) {
  const evFolders = folders?.filter((f) => String(f.eventId) === String(event.id)) || event.folders || [];
  const totalFolders = evFolders.length;
  const fpMap = event?.folderProgress || {};
  const savedFolders = evFolders.filter((f) => fpMap[String(f.id)]?.status === 'saved');
  const savedCount =
    totalFolders > 0
      ? savedFolders.length
      : Object.values(fpMap).filter((fp) => fp?.status === 'saved').length;
  const pendingDownloadCount = Object.values(fpMap).filter(
    (fp) => fp?.status === 'saved' && (!fp.adminDownloadedAt || (fp.savedAt && fp.savedAt > fp.adminDownloadedAt))
  ).length;
  return { evFolders, totalFolders, savedCount, pendingDownloadCount };
}

function RecentEventRow({ event, userName, folders, onNavigateEvent }) {
  const STATUS_META = {
    pending:               { label: 'Draft',             cls: 'bg-white/5 text-silver/50 border-white/10' },
    active:                { label: 'Ready for Client',  cls: 'bg-gold/10 text-gold border-gold/20', pulse: true },
    selection_in_progress: { label: 'In Progress',       cls: 'bg-amber-400/10 text-amber-400 border-amber-400/20', pulse: true },
    awaiting_approval:     { label: 'Done Selection',    cls: 'bg-blue-400/10 text-blue-400 border-blue-400/20' },
    complete:              { label: 'Reviewed',          cls: 'bg-emerald-400/10 text-emerald-400 border-emerald-400/20' },
    downloaded:            { label: 'Downloaded',        cls: 'bg-purple-400/10 text-purple-400 border-purple-400/20' },
  };
  const m = STATUS_META[event.status] ?? STATUS_META.pending;
  const { evFolders, totalFolders, savedCount, pendingDownloadCount } = getEventFolderStats(event, folders);
  const showFolderPill =
    totalFolders > 0 &&
    (savedCount > 0 || event.status === 'active' || event.status === 'selection_in_progress');

  return (
    <motion.div
      layout
      className="glass rounded-xl overflow-hidden border border-white/[0.05] hover:border-gold/20 transition-colors group"
    >
      <button
        onClick={() => onNavigateEvent && onNavigateEvent(event.id)}
        className="w-full flex items-center gap-3 sm:gap-4 p-4 text-left"
      >
        {(() => {
          let coverImg = null;
          for (const f of evFolders) {
            if (f.coverImage) { coverImg = f.coverImage; break; }
            if (!coverImg && f.photos?.[0]?.url) { coverImg = f.photos[0].url; }
          }
          return coverImg ? (
            <img src={coverImg} alt={event.eventName} className="w-9 h-9 rounded-full object-cover flex-shrink-0 border border-white/10" />
          ) : (
            <div className="w-9 h-9 rounded-full bg-gradient-to-br from-gold/30 to-gold/10 flex items-center justify-center flex-shrink-0">
              <Camera className="w-4 h-4 text-gold/70" />
            </div>
          );
        })()}
        <div className="flex-1 min-w-0">
          <p className="text-white text-sm font-medium truncate">{event.eventName}</p>
          <div className="flex flex-wrap items-center gap-2 mt-0.5">
            <p className="text-silver/50 text-xs truncate">{userName} · {event.category}</p>
            {showFolderPill && (
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] border ${
                savedCount > 0
                  ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25'
                  : 'bg-white/5 text-silver/50 border-white/10'
              }`}>
                <FolderOpen className="w-2.5 h-2.5" />
                {savedCount} / {totalFolders} folders saved
                {pendingDownloadCount > 0 && (
                  <span className="ml-0.5 w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                )}
              </span>
            )}
          </div>
        </div>
        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] tracking-wider uppercase border ${m.cls} flex-shrink-0`}>
          <span className={`w-1.5 h-1.5 rounded-full bg-current ${m.pulse ? 'animate-pulse' : ''}`} />
          <span className="hidden sm:inline">{m.label}</span>
        </span>
        <ArrowRight className="w-4 h-4 text-silver/40 flex-shrink-0 group-hover:text-gold transition-colors group-hover:translate-x-1" />
      </button>
    </motion.div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────
export default function AdminOverview({ users, events, folders, onNavigate, onNavigateEvent }) {
  const [pushEventId, setPushEventId] = useState('');
  const [pushMessage, setPushMessage] = useState('');
  const [isSendingPush, setIsSendingPush] = useState(false);
  const [pushResult, setPushResult] = useState(null);

  const handleTriggerTestPush = async (e) => {
    e.preventDefault();
    if (isSendingPush) return;
    setIsSendingPush(true);
    setPushResult(null);
    try {
      const res = await sendAdminTestPush({
        eventId: pushEventId,
        body: pushMessage,
      });
      setPushResult({ ok: true, ...res });
    } catch (err) {
      setPushResult({ ok: false, error: err.message || 'Failed to send test notification' });
    } finally {
      setIsSendingPush(false);
    }
  };

  const totalUsers    = users.length;
  const totalEvents   = events.length;
  const awaitApproval = events.filter((e) => e.status === 'awaiting_approval').length;
  const totalPhotos   = folders.reduce((s, f) => s + (f.photos?.length || 0), 0);

  const inProgressEvents = [...events]
    .filter((e) => e.status === 'pending' || e.status === 'active' || e.status === 'selection_in_progress')
    .sort((a, b) => {
      const tb = new Date(b.updatedAt || b.createdAt || 0).getTime();
      const ta = new Date(a.updatedAt || a.createdAt || 0).getTime();
      if (tb !== ta) return tb - ta;
      return String(b.id).localeCompare(String(a.id));
    })
    .slice(0, 6);

  const savedReadyEvents = [...events]
    .filter((e) => {
      if (e.status === 'complete' || e.status === 'downloaded') return false;
      const fpEntries = Object.values(e.folderProgress || {});
      return fpEntries.some((fp) => fp?.status === 'saved');
    })
    .sort((a, b) => {
      const tb = new Date(b.lastSavedFolderAt || b.updatedAt || 0).getTime();
      const ta = new Date(a.lastSavedFolderAt || a.updatedAt || 0).getTime();
      return tb - ta;
    });

  const container = {
    hidden: {},
    visible: { transition: { staggerChildren: 0.08 } },
  };

  return (
    <div className="max-w-7xl mx-auto space-y-10">

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard icon={Users}     label="Total Users"       value={totalUsers}    sub="Registered clients"         color="gold"    delay={0} />
        <KpiCard icon={Camera}    label="Total Events"      value={totalEvents}   sub="Across all users"           color="amber"   delay={0.1} />
        <KpiCard icon={CheckCircle} label="Done Selection" value={awaitApproval} sub="Needs review"           color="blue"    delay={0.2} />
        <KpiCard icon={ImageIcon} label="Photos Uploaded"   value={totalPhotos}   sub="Across all folders"         color="emerald" delay={0.3} />
      </div>

      {/* Saved Folders Ready highlight section */}
      {savedReadyEvents.length > 0 && (
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="glass rounded-2xl p-5 sm:p-6 border border-emerald-500/25 bg-emerald-500/[0.03]"
        >
          <div className="flex items-center justify-between mb-4">
            <div>
              <p className="text-emerald-400 text-[10px] tracking-[0.35em] uppercase mb-1">Client Updates</p>
              <h2 className="font-serif text-xl text-white font-light">Saved Folders Ready</h2>
              <p className="text-silver/45 text-xs mt-0.5">
                Folders saved by clients that you can inspect and download immediately
              </p>
            </div>
            <span className="w-8 h-8 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 text-sm font-mono">
              {savedReadyEvents.length}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {savedReadyEvents.map((ev) => {
              const user = users.find((u) => u.phone === ev.customerPhone);
              const { totalFolders, savedCount, pendingDownloadCount } = getEventFolderStats(ev, folders);
              const fpList = Object.values(ev.folderProgress || {}).filter((fp) => fp?.status === 'saved');
              const latestFp = [...fpList].sort(
                (a, b) => new Date(b.savedAt || 0).getTime() - new Date(a.savedAt || 0).getTime()
              )[0];

              return (
                <button
                  key={ev.id}
                  onClick={() => onNavigateEvent && onNavigateEvent(ev.id)}
                  className="glass rounded-xl p-4 text-left border border-white/[0.06] hover:border-emerald-400/40 transition-all group flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <p className="text-white text-sm font-medium truncate group-hover:text-emerald-300 transition-colors">
                        {ev.eventName}
                      </p>
                      {pendingDownloadCount > 0 && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-400/15 text-amber-300 border border-amber-400/30 flex-shrink-0">
                          {pendingDownloadCount} new
                        </span>
                      )}
                    </div>
                    <p className="text-silver/50 text-xs truncate mb-2">
                      {user?.name ?? ev.customerName ?? '—'}
                      {latestFp?.folderName ? ` · Latest: ${latestFp.folderName}` : ''}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
                        <FolderOpen className="w-3 h-3" />
                        {savedCount} / {totalFolders || savedCount} folders saved
                      </span>
                      {latestFp?.savedAt && (
                        <span className="text-[10px] text-silver/40 flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {new Date(latestFp.savedAt).toLocaleString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            hour: 'numeric',
                            minute: '2-digit',
                          })}
                        </span>
                      )}
                    </div>
                  </div>
                  <ArrowRight className="w-4 h-4 text-silver/40 group-hover:text-emerald-400 group-hover:translate-x-1 transition-all flex-shrink-0" />
                </button>
              );
            })}
          </div>
        </motion.div>
      )}

      {/* Recent Events */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">

        {/* Left — Awaiting Approval */}
        <div>
          <div className="flex items-center justify-between mb-5">
            <div>
              <p className="text-blue-400/80 text-[10px] tracking-[0.35em] uppercase mb-1">Done Selection</p>
              <h2 className="font-serif text-xl text-white font-light">Needs Review</h2>
              <p className="text-silver/40 text-xs mt-0.5">Client selections pending your download</p>
            </div>
            <span className="w-8 h-8 rounded-full bg-blue-400/10 border border-blue-400/20 flex items-center justify-center text-blue-400 text-sm font-mono">
              {awaitApproval}
            </span>
          </div>
          <motion.div variants={container} initial="hidden" animate="visible" className="space-y-3">
            {events.filter((e) => e.status === 'awaiting_approval').length === 0 ? (
              <div className="glass rounded-xl p-8 text-center">
                <CheckCircle className="w-8 h-8 text-emerald-400/50 mx-auto mb-2" />
                <p className="text-silver/40 text-sm">No pending approvals</p>
              </div>
            ) : (
              events
                .filter((e) => e.status === 'awaiting_approval')
                .map((ev) => {
                  const user = users.find((u) => u.phone === ev.customerPhone);
                  return (
                    <motion.div key={ev.id} variants={{ hidden: { opacity: 0, x: -12 }, visible: { opacity: 1, x: 0 } }}>
                      <RecentEventRow event={ev} userName={user?.name ?? '—'} folders={folders} onNavigateEvent={onNavigateEvent} />
                    </motion.div>
                  );
                })
            )}
          </motion.div>
        </div>

        {/* Right — Recent Activity */}
        <div>
          <div className="flex items-center justify-between mb-5">
            <div>
              <p className="text-amber-400/80 text-[10px] tracking-[0.35em] uppercase mb-1">In Progress</p>
              <h2 className="font-serif text-xl text-white font-light">Unfinalised Events</h2>
              <p className="text-silver/40 text-xs mt-0.5">Events still awaiting client selection</p>
            </div>
          </div>
          <motion.div variants={container} initial="hidden" animate="visible" className="space-y-3">
            {inProgressEvents.map((ev) => {
              const user = users.find((u) => u.phone === ev.customerPhone);
              return (
                <motion.div key={ev.id} variants={{ hidden: { opacity: 0, x: 12 }, visible: { opacity: 1, x: 0 } }}>
                  <RecentEventRow event={ev} userName={user?.name ?? '—'} folders={folders} onNavigateEvent={onNavigateEvent} />
                </motion.div>
              );
            })}
          </motion.div>
        </div>
      </div>

      {/* Push Notification Test Trigger */}
      <div className="glass rounded-2xl p-5 sm:p-6 border border-gold/20 bg-gold/[0.02]">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-gold/10 border border-gold/20">
              <BellRing className="w-5 h-5 text-gold" />
            </div>
            <div>
              <h2 className="font-serif text-lg text-white font-light">Push Notification Check</h2>
              <p className="text-silver/50 text-xs">
                Send a test notification to registered mobile devices (or target a specific AI Event ID)
              </p>
            </div>
          </div>
        </div>

        <form onSubmit={handleTriggerTestPush} className="grid grid-cols-1 md:grid-cols-[220px_1fr_auto] gap-3">
          <input
            type="text"
            value={pushEventId}
            onChange={(e) => setPushEventId(e.target.value)}
            placeholder="Event ID (optional)"
            className="bg-black/50 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-silver/35 focus:outline-none focus:border-gold/40"
          />
          <input
            type="text"
            value={pushMessage}
            onChange={(e) => setPushMessage(e.target.value)}
            placeholder="Custom test message (optional)"
            className="bg-black/50 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-silver/35 focus:outline-none focus:border-gold/40"
          />
          <button
            type="submit"
            disabled={isSendingPush}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gold text-black font-medium text-sm hover:bg-amber-300 transition-colors disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            {isSendingPush ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Sending...
              </>
            ) : (
              <>
                <Send className="w-4 h-4" />
                Trigger Push Notification
              </>
            )}
          </button>
        </form>

        {pushResult && (
          <div
            className={`mt-3 rounded-xl px-4 py-3 text-xs border flex items-start gap-2.5 ${
              pushResult.ok
                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                : 'bg-red-500/10 border-red-500/25 text-red-300'
            }`}
          >
            {pushResult.ok ? (
              <CheckCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            )}
            <div className="space-y-1">
              <p className="font-medium">
                {pushResult.ok
                  ? `${pushResult.message} (Devices: ${pushResult.registeredDevices ?? 0} · Sent: ${pushResult.sentCount ?? 0} · Failed: ${pushResult.failedCount ?? 0}${pushResult.cleanedCount ? ` · Cleaned stale: ${pushResult.cleanedCount}` : ''})`
                  : pushResult.error}
              </p>
              {Array.isArray(pushResult.errors) && pushResult.errors.length > 0 && (
                <p className="text-amber-300/90 font-mono text-[11px]">
                  FCM error: {pushResult.errors.join(' | ')}
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Quick actions */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {[
          { label: 'Add New User',    sub: 'Register a client with OTP',  tab: 'adduser',   color: 'from-gold/20 to-gold/5',            border: 'border-gold/20' },
          { label: 'Manage Portfolio',sub: 'Update landing page content',  tab: 'portfolio', color: 'from-purple-500/15 to-purple-500/5', border: 'border-purple-500/20' },
          { label: 'All Users',       sub: 'Search, manage & create events', tab: 'users',  color: 'from-emerald-500/15 to-emerald-500/5', border: 'border-emerald-500/20' },
        ].map(({ label, sub, tab, color, border }) => (
          <motion.button
            key={tab}
            onClick={() => onNavigate(tab)}
            whileHover={{ y: -2, scale: 1.01 }}
            whileTap={{ scale: 0.98 }}
            className={`glass rounded-2xl p-5 text-left bg-gradient-to-br ${color} border ${border} group transition-all duration-200`}
          >
            <p className="text-white font-medium text-sm mb-1">{label}</p>
            <p className="text-silver/50 text-xs">{sub}</p>
            <ArrowRight className="w-4 h-4 text-silver/30 group-hover:text-gold group-hover:translate-x-1 transition-all mt-3" />
          </motion.button>
        ))}
      </div>
    </div>
  );
}
