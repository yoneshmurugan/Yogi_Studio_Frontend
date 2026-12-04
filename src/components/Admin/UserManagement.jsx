import { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Folder, FolderOpen, Upload, Trash2, Edit2, Download, Mail,
  ChevronDown, ChevronUp, CheckCircle2, RefreshCw,
  Search, UserX, ChevronRight, Plus, Calendar, MessageCircle, Copy,
  Check, X, FileImage, Phone, Camera, CheckSquare, ArrowLeft, Star, Unlock,
  BellRing, BellOff, AlertCircle, Loader2
} from 'lucide-react';
import { QRCode } from 'react-qr-code';
import imageCompression from 'browser-image-compression';
import { ref, uploadBytes, getDownloadURL, listAll } from 'firebase/storage';
import { storage } from '../../lib/firebase';
import { ErrorBoundary } from '../ErrorBoundary';
import JSZip from 'jszip';
import { saveFileHelper } from '../../lib/nativeSave';
import { adminFetch, acknowledgeFolderDownload } from '../../lib/api';
import { remindUserSelection } from '../../lib/apiPush';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';

// ── Constants ──────────────────────────────────────────────────────────────────
const CATEGORIES = ['Wedding', 'Engagement', 'Portrait', 'Corporate', 'Other'];

const STATUS_META = {
  pending:               { label: 'Draft',            cls: 'bg-white/5 text-silver/50 border-white/10' },
  active:                { label: 'Ready for Client', cls: 'bg-gold/10 text-gold border-gold/20', pulse: true },
  selection_in_progress: { label: 'In Progress',      cls: 'bg-amber-400/10 text-amber-400 border-amber-400/20', pulse: true },
  awaiting_approval:     { label: 'Done Selection',   cls: 'bg-blue-400/10 text-blue-400 border-blue-400/20' },
  complete:              { label: 'Reviewed',         cls: 'bg-emerald-400/10 text-emerald-400 border-emerald-400/20' },
  downloaded:            { label: 'Downloaded',       cls: 'bg-purple-400/10 text-purple-400 border-purple-400/20' },
};

// ── Helpers ────────────────────────────────────────────────────────────────────
function initials(name = '') {
  return name.split(' ').map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
}

function isPhotoSelectedForEvent(photo, event) {
  return Boolean(photo?.is_selected || (event?.selectedPhotoIds && event.selectedPhotoIds.includes(photo?.id)));
}

function getPhotoCommentForEvent(photo, event) {
  if (event?.photoComments && Object.prototype.hasOwnProperty.call(event.photoComments, photo?.id)) {
    return event.photoComments[photo.id] || '';
  }
  return photo?.comment || '';
}

function formatSavedDateTime(iso) {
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
}

async function exportFoldersZip({ event, foldersToZip, zipSuffix, dialogTitle }) {
  const zip = new JSZip();
  const safeName = (event?.eventName || 'Event').replace(/[^a-zA-Z0-9]/g, '_');
  const rootFolder = zip.folder(`${safeName}_${zipSuffix}`);

  foldersToZip.forEach((folder) => {
    const subFolder = rootFolder.folder(folder.name || 'Other');
    const selectedPhotos = (folder.photos || []).filter((p) => isPhotoSelectedForEvent(p, event));
    const commentLines = [];

    selectedPhotos.forEach((photo) => {
      let fileName = photo.name || photo.filename || photo.id;
      const comment = getPhotoCommentForEvent(photo, event).trim();
      if (comment) {
        commentLines.push(`${fileName}: ${comment}`);
        const safeComment = comment.replace(/[^a-zA-Z0-9 _-]/g, '').trim();
        if (safeComment) fileName = `(${safeComment}) ${fileName}`;
      }
      // Add an EMPTY 0-byte file instead of downloading the real image for instant zero-bandwidth export
      subFolder.file(fileName, new Blob([]));
    });

    if (commentLines.length > 0) {
      subFolder.file('comments.txt', commentLines.join('\n'));
    } else if (selectedPhotos.length === 0) {
      subFolder.file('_selection_summary.txt', '0 photos selected by client in this folder.\n');
    }
  });

  const content = await zip.generateAsync({ type: 'blob' });
  const zipFileName = `${safeName}_${zipSuffix}.zip`;
  await saveFileHelper(content, zipFileName, dialogTitle || 'Save Selections Zip');
}

function StatusBadge({ status }) {
  const m = STATUS_META[status] ?? STATUS_META.pending;
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] tracking-wider uppercase border ${m.cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full bg-current ${m.pulse ? 'animate-pulse' : ''}`} />
      {m.label}
    </span>
  );
}

function Breadcrumb({ crumbs }) {
  return (
    <div className="flex items-center gap-2 sm:gap-3 overflow-x-auto hide-scrollbar whitespace-nowrap pb-2 -mx-2 px-2 sm:mx-0 sm:px-0">
      <button
        onClick={crumbs[0].onClick}
        className="p-2 -ml-2 rounded-xl text-silver/40 hover:text-white hover:bg-white/5 transition-all"
      >
        <ArrowLeft className="w-5 h-5" />
      </button>
      {crumbs.map((c, i) => (
        <div key={i} className="flex items-center gap-2">
          {i > 0 && <ChevronRight className="w-4 h-4 text-silver/30" />}
          {c.onClick ? (
            <button
              onClick={c.onClick}
              className="text-silver/50 hover:text-gold transition-colors font-medium"
            >
              {c.label}
            </button>
          ) : (
            <span className="text-white font-medium">{c.label}</span>
          )}
        </div>
      ))}
    </div>
  );
}

// ── Create Event Modal ────────────────────────────────────────────────────────
function CreateEventModal({ user, onSubmit, onCancel }) {
  const [form, setForm] = useState({
    eventName: '', category: '', date: '', notes: '',
  });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!form.eventName || !form.category) return;

    onSubmit({
      customerPhone: user.phone,
      customerName: user.name,
      eventName: form.eventName,
      category: form.category,
      date: form.date || '',
      notes: form.notes,
    });
  };

  const inputCls = 'w-full bg-charcoal/40 border border-white/8 rounded-xl py-3 px-4 text-sm text-white placeholder:text-silver/25 focus:outline-none focus:border-gold/40 transition-all [color-scheme:dark]';

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md">
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 20 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 20 }}
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
        className="glass w-full max-w-xl rounded-[2rem] p-6 md:p-8 border border-white/10 shadow-2xl relative mx-2 sm:mx-4 max-h-[90vh] overflow-y-auto"
      >
        <button onClick={onCancel} className="absolute top-4 md:top-6 right-4 md:right-6 p-2 rounded-full hover:bg-white/5 transition-colors group">
          <X className="w-5 h-5 text-silver/40 group-hover:text-white" />
        </button>

        <div className="mb-8 text-center">
          <div className="w-16 h-16 rounded-full bg-gold/10 flex items-center justify-center mx-auto mb-4 border border-gold/20">
            <Calendar className="w-8 h-8 text-gold" />
          </div>
          <h2 className="text-2xl font-serif text-white mb-1">Create New Event</h2>
          <p className="text-silver/40 text-sm">for {user.name}</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label className="block text-silver/40 text-[10px] tracking-[0.2em] uppercase mb-2 ml-1">Event Name</label>
            <input value={form.eventName} onChange={set('eventName')} placeholder="e.g. The Henderson Wedding" required className={inputCls} />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
            <div>
              <label className="block text-silver/40 text-[10px] tracking-[0.2em] uppercase mb-2 ml-1">Category</label>
              <div className="relative">
                <select value={form.category} onChange={set('category')} required
                  className={`${inputCls} appearance-none cursor-pointer pr-10`}>
                  <option value="">Select…</option>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-silver/30 pointer-events-none" />
              </div>
            </div>
            <div>
              <label className="block text-silver/40 text-[10px] tracking-[0.2em] uppercase mb-2 ml-1">Date</label>
              <input type="date" value={form.date} onChange={set('date')} className={inputCls} />
            </div>
          </div>

          <div>
            <label className="block text-silver/40 text-[10px] tracking-[0.2em] uppercase mb-2 ml-1">Notes (Optional)</label>
            <textarea value={form.notes} onChange={set('notes')} placeholder="Any special instructions…" rows={3}
              className={`${inputCls} resize-none`} />
          </div>

          <div className="flex flex-col sm:flex-row gap-4 pt-4 mt-6 md:mt-8">
            <button type="button" onClick={onCancel}
              className="flex-1 py-3.5 rounded-xl border border-white/10 text-silver/60 font-medium hover:bg-white/5 hover:text-white transition-all order-2 sm:order-1">
              Cancel
            </button>
            <button type="submit"
              disabled={!form.eventName || !form.category}
              className="flex-1 py-3.5 rounded-xl gold-gradient text-black font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:shadow-[0_0_20px_rgba(212,175,55,0.3)] transition-all order-1 sm:order-2">
              Create Event
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}

// ── Global Upload Queue Manager ────────────────────────────────────────────────
const uploadQueue = [];
let isUploadingGlobal = false;

const enqueueUpload = (folderId, files, onProgress, onBatchComplete, onComplete, onError) => {
  const existingJob = uploadQueue.find(j => String(j.folderId) === String(folderId));
  if (existingJob) {
    existingJob.files.push(...files);
  } else {
    uploadQueue.push({ folderId, files: [...files], onProgress, onBatchComplete, onComplete, onError });
  }
  processGlobalQueue();
};

const processGlobalQueue = async () => {
  if (isUploadingGlobal) return;
  if (uploadQueue.length === 0) return;

  isUploadingGlobal = true;

  while (uploadQueue.length > 0) {
    const job = uploadQueue[0];
    const { folderId, files, onProgress, onBatchComplete, onComplete, onError } = job;
    let processedCount = 0;
    const BATCH_SIZE = 5;

    try {
      let i = 0;
      while (i < files.length) {
        const batch = files.slice(i, i + BATCH_SIZE);
        const batchUploadedPhotos = [];

        await Promise.all(batch.map(async (file) => {
          try {
            const options = { maxSizeMB: 0.15, maxWidthOrHeight: 1600, useWebWorker: true, initialQuality: 0.7 };
            const compressedFile = await imageCompression(file, options);
            const fileName = file.name;
            const storageRef = ref(storage, `events/folders/${folderId}/${fileName}`);
            await uploadBytes(storageRef, compressedFile);
            const downloadUrl = await getDownloadURL(storageRef);

            batchUploadedPhotos.push({
              id: fileName, url: downloadUrl, name: file.name, size: (compressedFile.size / 1024).toFixed(0) + ' KB',
            });
          } catch (err) {
            console.error("Upload failed for file:", file.name, err);
          }
          processedCount++;
          if (onProgress) onProgress(Math.round((processedCount / files.length) * 100), processedCount, files.length);
        }));

        // Save incrementally after each batch
        if (batchUploadedPhotos.length > 0 && onBatchComplete) {
          onBatchComplete(folderId, batchUploadedPhotos);
        }

        i += BATCH_SIZE;
      }

      if (onComplete) {
        onComplete(folderId);
      }
    } catch (err) {
      if (onError) onError(err);
    }

    uploadQueue.shift();
  }

  isUploadingGlobal = false;
};

// ── Folder Card ────────────────────────────────────────────────────────────────
function FolderCard({
  folder,
  user,
  event,
  isHighlighted = false,
  onAddPhotos,
  onDeletePhoto,
  onDelete,
  onRename,
  onSetCoverImage,
  onAcknowledgeFolder,
}) {
  const [expanded, setExpanded] = useState(Boolean(isHighlighted));
  const [prevHighlighted, setPrevHighlighted] = useState(isHighlighted);
  if (isHighlighted !== prevHighlighted) {
    setPrevHighlighted(isHighlighted);
    if (isHighlighted) setExpanded(true);
  }
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName]   = useState(folder.name);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [queueStatus, setQueueStatus] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [downloadingFolderZip, setDownloadingFolderZip] = useState(false);
  const [visibleCount, setVisibleCount] = useState(50);
  const fileRef = useRef();
  const observerRef = useRef(null);
  const cardRef = useRef(null);

  const photos = folder.photos || [];
  const fp = event?.folderProgress?.[String(folder.id)];
  const selCount = photos.filter((p) => isPhotoSelectedForEvent(p, event)).length;
  const isSaved = fp?.status === 'saved';
  const isNew = isSaved && !fp.adminDownloadedAt;
  const isUpdated = isSaved && Boolean(fp.adminDownloadedAt && fp.savedAt && fp.savedAt > fp.adminDownloadedAt);

  useEffect(() => {
    if (isHighlighted) {
      const timer = setTimeout(() => {
        cardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [isHighlighted]);

  useEffect(() => {
    if (!expanded) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) {
        setVisibleCount((prev) => Math.min(prev + 50, photos.length));
      }
    }, { rootMargin: '100px' });

    if (observerRef.current) observer.observe(observerRef.current);
    return () => observer.disconnect();
  }, [expanded, photos.length]);

  const handleSyncFromCloud = async () => {
    try {
      setSyncing(true);
      const folderRef = ref(storage, `events/folders/${folder.id}`);
      const res = await listAll(folderRef);
      const allItems = res.items || [];

      if (allItems.length === 0) {
        setSyncing(false);
        return;
      }

      const missingPhotos = [];
      const currentIds = new Set(photos.map((p) => p.id));

      for (let i = 0; i < allItems.length; i += 10) {
        const batch = allItems.slice(i, i + 10);
        await Promise.all(batch.map(async (itemRef) => {
          if (!currentIds.has(itemRef.name)) {
            try {
              const dlUrl = await getDownloadURL(itemRef);
              missingPhotos.push({
                id: itemRef.name,
                name: itemRef.name,
                url: dlUrl,
                size: '150 KB',
              });
            } catch {
              // ignore individual download URL failure
            }
          }
        }));
      }

      if (missingPhotos.length > 0) {
        onAddPhotos(folder.id, missingPhotos);
      }
    } catch (err) {
      console.error("Sync error:", err);
    } finally {
      setSyncing(false);
    }
  };

  const handleDownloadFolderZip = async () => {
    if (downloadingFolderZip) return;
    setDownloadingFolderZip(true);
    try {
      const safeFolderName = (folder.name || 'Folder').replace(/[^a-zA-Z0-9]/g, '_');
      await exportFoldersZip({
        event,
        foldersToZip: [folder],
        zipSuffix: `${safeFolderName}_Selections`,
        dialogTitle: `Save ${folder.name} Selections Zip`,
      });

      if (event?.id) {
        try {
          const ackRes = await acknowledgeFolderDownload(
            event.id,
            folder.id,
            event.customerPhone || user?.phone || ''
          );
          onAcknowledgeFolder?.(
            event.id,
            folder.id,
            ackRes?.folderProgressEntry || ackRes?.folderProgress || { adminDownloadedAt: ackRes?.adminDownloadedAt }
          );
        } catch (ackErr) {
          console.error('Failed to acknowledge folder download:', ackErr);
        }
      }
    } catch (err) {
      console.error('Folder zip generation failed:', err);
      alert('Failed to create folder zip file.');
    } finally {
      setDownloadingFolderZip(false);
    }
  };

  const processAndUploadFiles = async (files) => {
    setUploading(true);
    setProgress(0);
    setQueueStatus((prev) => ({
      processed: prev?.processed || 0,
      total: (prev?.total || 0) + files.length,
      status: prev?.status || 'queued',
    }));

    enqueueUpload(
      folder.id,
      files,
      (progPct, processed, total) => {
        setProgress(progPct);
        setQueueStatus({ processed, total, status: 'uploading' });
      },
      (fId, newPhotos) => {
        onAddPhotos(fId, newPhotos);
      },
      () => {
        setUploading(false);
        setQueueStatus(null);
        setProgress(0);
      },
      (err) => {
        console.error(err);
        setUploading(false);
        setQueueStatus(null);
      }
    );
  };

  const handleFileInput = async (e) => {
    const files = Array.from(e.target.files).filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    await processAndUploadFiles(files);
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleDrop = async (e) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('image/'));
    if (!files.length) return;
    await processAndUploadFiles(files);
  };

  const handleRenameConfirm = () => {
    if (newName.trim()) onRename(folder.id, newName.trim());
    setRenaming(false);
  };

  return (
    <motion.div
      ref={cardRef}
      layout
      className={`glass rounded-xl overflow-hidden border transition-all ${
        isHighlighted
          ? 'border-gold/70 ring-2 ring-gold/30 bg-gold/[0.04]'
          : isSaved
          ? 'border-emerald-500/25'
          : 'border-white/[0.05]'
      }`}
    >
      {/* Folder header */}
      <div className="flex flex-wrap items-center gap-2 sm:gap-3 px-4 py-3">
        <div className="w-9 h-9 rounded-lg bg-gold/10 border border-gold/15 flex items-center justify-center flex-shrink-0">
          {expanded
            ? <FolderOpen className="w-4 h-4 text-gold" />
            : <Folder className="w-4 h-4 text-gold/70" />}
        </div>

        <div className="flex-1 min-w-[140px]">
          {renaming ? (
            <input
              autoFocus
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleRenameConfirm();
                if (e.key === 'Escape') setRenaming(false);
              }}
              onBlur={handleRenameConfirm}
              className="w-full bg-transparent border-b border-gold/40 text-white text-sm focus:outline-none"
            />
          ) : (
            <button
              onClick={() => setRenaming(true)}
              className="text-left text-white text-sm font-medium hover:text-gold transition-colors block truncate max-w-full"
            >
              {folder.name}
            </button>
          )}
          <div className="flex flex-wrap items-center gap-2 mt-0.5">
            <span className="text-silver/40 text-xs">{photos.length} photos</span>
            {isSaved ? (
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                <span>
                  Saved ✓ · {selCount} selected
                  {fp.savedAt ? ` · ${formatSavedDateTime(fp.savedAt)}` : ''}
                </span>
                {(isNew || isUpdated) && (
                  <span className="inline-flex items-center gap-1 ml-0.5 px-1.5 py-0.5 rounded-full bg-amber-400 text-black text-[9px] font-bold uppercase tracking-wider">
                    <span className="w-1.5 h-1.5 rounded-full bg-black animate-pulse" />
                    {isNew ? 'New' : 'Updated'}
                  </span>
                )}
              </span>
            ) : selCount > 0 ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] bg-gold/10 text-gold border border-gold/20">
                {selCount} selected (draft)
              </span>
            ) : null}
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex items-center gap-1.5 sm:gap-2 ml-auto">
          {(isSaved || selCount > 0) && (
            <button
              type="button"
              onClick={handleDownloadFolderZip}
              disabled={downloadingFolderZip}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 border border-emerald-500/30 text-xs font-medium transition-colors disabled:opacity-50"
              title="Download folder selections (.zip)"
            >
              {downloadingFolderZip ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">{downloadingFolderZip ? 'Zipping...' : 'Download (.zip)'}</span>
            </button>
          )}
          <button
            onClick={handleSyncFromCloud}
            disabled={syncing}
            className={`p-1.5 rounded-lg transition-colors ${syncing ? 'bg-blue-500/20 text-blue-400 animate-pulse' : 'bg-blue-500/10 text-blue-400 hover:bg-blue-500/20'}`}
            title="Sync missing photos from Cloud"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={() => fileRef.current?.click()}
            className="p-1.5 rounded-lg bg-gold/10 text-gold hover:bg-gold/20 transition-colors"
            title="Upload photos"
          >
            <Upload className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onDelete(folder.id)}
            className="p-1.5 rounded-lg bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors"
            title="Delete folder"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => setExpanded((e) => !e)}
            className="p-1.5 rounded-lg text-silver/40 hover:text-white hover:bg-white/5 transition-colors"
          >
            {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>

        <input ref={fileRef} type="file" multiple accept="image/*" className="hidden" onChange={handleFileInput} />
      </div>

      {/* Expanded: drop zone + photo grid */}
      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="overflow-hidden"
          >
            <div className="px-4 pb-4 border-t border-white/[0.05] pt-4 space-y-3">
              {/* Drop zone / Upload State */}
              {uploading ? (
                <div className="flex flex-col items-center justify-center py-6 rounded-xl border border-white/5 bg-white/[0.02]">
                  <RefreshCw className={`w-5 h-5 text-gold mb-3 ${queueStatus?.status === 'uploading' ? 'animate-spin' : 'opacity-50'}`} />
                  <p className="text-white text-sm font-medium mb-1">
                    {queueStatus?.status === 'uploading' ? 'Compressing & Uploading...' : 'Queued (Waiting to start)...'}
                  </p>
                  <p className="text-silver/40 text-xs">
                    {queueStatus?.status === 'uploading'
                      ? `${progress}% Complete (${queueStatus.processed}/${queueStatus.total})`
                      : `${queueStatus?.total || 0} files queued`}
                  </p>
                  <div className="w-48 h-1 bg-white/10 rounded-full mt-3 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${queueStatus?.status === 'uploading' ? 'bg-gold' : 'bg-silver/40'}`}
                      style={{ width: `${queueStatus?.status === 'uploading' ? progress : 100}%` }}
                    />
                  </div>
                </div>
              ) : (
                <div
                  onDrop={handleDrop}
                  onDragOver={(e) => e.preventDefault()}
                  onClick={() => fileRef.current?.click()}
                  className="relative flex flex-col items-center gap-2 py-6 rounded-xl border-2 border-dashed border-white/10
                    hover:border-gold/30 hover:bg-gold/[0.02] cursor-pointer transition-all"
                >
                  <Upload className="w-5 h-5 text-silver/30" />
                  <p className="text-silver/40 text-xs">Drop photos here or click to upload (Auto-compressed &lt;300KB)</p>
                </div>
              )}

              {/* Photo grid */}
              {photos.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
                  <AnimatePresence>
                    {photos.slice(0, visibleCount).map((ph) => {
                      const phSelected = isPhotoSelectedForEvent(ph, event);
                      return (
                        <motion.div
                          key={ph.id}
                          layout
                          initial={{ opacity: 0, scale: 0.8 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0, scale: 0.8 }}
                          className={`group relative aspect-square rounded-lg overflow-hidden bg-charcoal/50 ${
                            phSelected ? 'ring-2 ring-gold' : ''
                          }`}
                        >
                          <img src={ph.url} alt={ph.name || ph.filename || ph.id} loading="lazy" className="w-full h-full object-cover" />
                          <div className={`absolute top-1 left-1 flex items-center justify-center transition-all ${folder.coverImage === ph.url ? 'opacity-100 z-10' : 'opacity-0 group-hover:opacity-100 z-10'}`}>
                            <button
                              onClick={() => onSetCoverImage(folder.id, ph.url)}
                              className={`flex items-center justify-center gap-1.5 px-2 py-1 rounded-full border backdrop-blur-md shadow-lg transition-all ${folder.coverImage === ph.url ? 'bg-gold border-gold text-black shadow-gold/20' : 'bg-black/60 border-white/20 text-white hover:bg-black/80 hover:border-gold hover:text-gold'}`}
                              title={folder.coverImage === ph.url ? "Current Cover Image" : "Set as Cover"}
                            >
                              <Star className={`w-3.5 h-3.5 ${folder.coverImage === ph.url ? 'fill-black' : ''}`} />
                              {(folder.coverImage || user?.profileImage) && <span className="text-[9px] font-bold uppercase tracking-wider pr-0.5">Cover</span>}
                            </button>
                          </div>
                          <div className="absolute top-1 right-1 opacity-100 transition-opacity flex items-center justify-center">
                            <button
                              onClick={() => onDeletePhoto(folder.id, ph.id)}
                              className="w-6 h-6 rounded-full bg-black/60 border border-white/10 flex items-center justify-center hover:bg-red-500/80"
                            >
                              <X className="w-3 h-3 text-white" />
                            </button>
                          </div>
                        </motion.div>
                      );
                    })}
                  </AnimatePresence>
                </div>
              )}
              {expanded && visibleCount < photos.length && (
                <div ref={observerRef} className="w-full h-4 mt-2" />
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

// ── Event Detail ───────────────────────────────────────────────────────────────
function EventDetail({
  event, user, eventFolders, highlightedFolderId, onFocusFolder,
  onBack, onUpdateEvent, onAddFolder, onDeleteFolder, onRenameFolder,
  onAddPhotosToFolder, onDeletePhotoFromFolder, onSetFolderCoverImage,
  onAcknowledgeFolder, remindStates, onSendReminder,
}) {
  const [newFolderName, setNewFolderName]   = useState('');
  const [addingFolder, setAddingFolder]     = useState(false);
  const [copied, setCopied]                 = useState(false);
  const [deleteTarget, setDeleteTarget]     = useState(null);
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [downloadingSavedZip, setDownloadingSavedZip] = useState(false);
  const [showUnlockModal, setShowUnlockModal] = useState(false);

  const selectedPhotos = eventFolders.flatMap((f) => f.photos || []).filter((p) => isPhotoSelectedForEvent(p, event));
  const folderProgressEntries = Object.entries(event?.folderProgress || {});
  const hasSavedFoldersBanner = folderProgressEntries.length > 0;
  const savedFoldersList = eventFolders.filter((f) => event?.folderProgress?.[String(f.id)]?.status === 'saved');
  const savedFoldersTotalSelected = savedFoldersList.reduce(
    (sum, f) => sum + (f.photos || []).filter((p) => isPhotoSelectedForEvent(p, event)).length,
    0
  );

  const handleDownloadZip = async () => {
    if (selectedPhotos.length === 0) return;
    setDownloadingZip(true);

    try {
      await exportFoldersZip({
        event,
        foldersToZip: eventFolders,
        zipSuffix: 'Selections',
        dialogTitle: 'Save Selections Zip',
      });
    } catch (err) {
      console.error("Zip generation failed:", err);
      alert("Failed to create zip file.");
    } finally {
      setDownloadingZip(false);
    }
  };

  const handleDownloadSavedFoldersZip = async () => {
    if (savedFoldersList.length === 0 || downloadingSavedZip) return;
    setDownloadingSavedZip(true);

    try {
      await exportFoldersZip({
        event,
        foldersToZip: savedFoldersList,
        zipSuffix: 'Saved_Folders',
        dialogTitle: 'Save Saved Folders Zip',
      });

      await Promise.all(
        savedFoldersList.map(async (f) => {
          try {
            const ackRes = await acknowledgeFolderDownload(
              event.id,
              f.id,
              event.customerPhone || user?.phone || ''
            );
            onAcknowledgeFolder?.(
              event.id,
              f.id,
              ackRes?.folderProgressEntry || ackRes?.folderProgress || { adminDownloadedAt: ackRes?.adminDownloadedAt }
            );
          } catch (ackErr) {
            console.error('Failed to acknowledge folder:', f.id, ackErr);
          }
        })
      );
    } catch (err) {
      console.error('Saved folders zip generation failed:', err);
      alert('Failed to create saved folders zip file.');
    } finally {
      setDownloadingSavedZip(false);
    }
  };

  const baseUrl = import.meta.env.VITE_WEBSITE_URL || 'https://www.yogidigitalstudio.in';
  const url = `${baseUrl}/client/photoselection/${event.id}`;

  const handleDownloadQR = () => {
    const svg = document.getElementById(`qr-${event.id}`);
    if (!svg) return;
    const svgData = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([svgData], { type: "image/svg+xml;charset=utf-8" });
    const blobUrl = URL.createObjectURL(blob);

    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");

      const scale = 4;
      const baseWidth = svg.clientWidth || svg.getAttribute("width") || 96;
      const baseHeight = svg.clientHeight || svg.getAttribute("height") || 96;

      canvas.width = baseWidth * scale;
      canvas.height = baseHeight * scale;

      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(blobUrl);

      canvas.toBlob((pngBlob) => {
        saveFileHelper(pngBlob, `${event.eventName}_Access_Pass.png`, 'Save Access Pass');
      }, "image/png");
    };
    img.src = blobUrl;
  };

  const handleCopy = () => {
    navigator.clipboard.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const handleWhatsApp = () => {
    const msg = encodeURIComponent(
      `Hi ${user.name}! 🎉\n\nYour photos from *${event.eventName}* are ready.\n\nBrowse and select your favourites:\n${url}\n\n— Yogi Studio`
    );
    window.open(
      user.phone
        ? `https://wa.me/${user.phone.replace(/\D/g, '')}?text=${msg}`
        : `https://wa.me/?text=${msg}`,
      '_blank'
    );
  };

  const handleEmail = () => {
    const sub  = encodeURIComponent(`Your Photos Are Ready — ${event.eventName}`);
    const body = encodeURIComponent(
      `Hi ${user.name},\n\nYour photos are ready! Visit the link below to browse and select your favourites:\n\n${url}\n\nWarm regards,\nYogi Studio`
    );
    window.open(`mailto:?subject=${sub}&body=${body}`);
  };

  const handleCreateFolder = () => {
    if (!newFolderName.trim()) return;
    onAddFolder({ id: Date.now(), eventId: event.id, name: newFolderName.trim(), photos: [] });
    setNewFolderName('');
    setAddingFolder(false);
  };

  const liveSelectedCount = Math.max(selectedPhotos.length, event.selectedPhotoIds?.length || 0);
  const liveRejectedCount = event.rejectedPhotoIds?.length || 0;

  return (
    <motion.div
      key="event-detail"
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      transition={{ duration: 0.3 }}
    >
      <Breadcrumb
        crumbs={[
          { label: 'Users',      onClick: () => onBack('list') },
          { label: user.name,    onClick: () => onBack('user') },
          { label: event.eventName },
        ]}
      />

      {/* Event header */}
      <div className="glass rounded-2xl p-5 sm:p-6 mb-6 border border-white/[0.05]">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="w-full sm:w-auto">
            <p className="text-gold/70 text-[10px] tracking-[0.35em] uppercase mb-1">{event.category}</p>
            <h2 className="font-serif text-2xl text-white font-light mb-1">{event.eventName}</h2>
            <div className="flex flex-wrap items-center gap-3 text-sm text-silver/50 mt-1">
              {event.date && (
                <span className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" />
                  {new Date(event.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}
                </span>
              )}
              {event.notes && (
                <>
                  <span className="text-silver/30">·</span>
                  <span className="italic text-silver/40">{event.notes}</span>
                </>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3 w-full sm:w-auto">
            <StatusBadge status={event.status} />
            {event.status === 'pending' && (
              <button
                onClick={() => onUpdateEvent(event.id, { status: 'active' })}
                className="px-3 py-1.5 rounded-lg bg-gold/10 text-gold text-xs font-medium hover:bg-gold/20 transition-colors border border-gold/20"
              >
                Publish Event
              </button>
            )}
            {['awaiting_approval', 'approved', 'completed', 'downloaded'].includes(event.status) && (
              <button
                onClick={() => setShowUnlockModal(true)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/10 text-red-400 text-xs font-medium hover:bg-red-500/20 transition-colors border border-red-500/20"
              >
                <Unlock className="w-3.5 h-3.5" /> Unlock Access
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Live Progress Bar */}
      {(liveSelectedCount > 0 || liveRejectedCount > 0 || hasSavedFoldersBanner) && (
        <div className="glass rounded-2xl p-4 sm:p-5 mb-6 border border-white/[0.05] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <CheckSquare className="w-4 h-4 text-gold" />
              <h3 className="font-serif text-lg text-white font-light">Live Progress</h3>
            </div>
            <p className="text-silver/50 text-xs">Client's selections are saved automatically</p>
          </div>
          <div className="flex flex-wrap gap-3">
            {eventFolders.length > 0 && (
              <div className="text-center bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-4 py-2 min-w-[90px]">
                <p className="text-emerald-400 font-medium text-lg">
                  {savedFoldersList.length} / {eventFolders.length}
                </p>
                <p className="text-[10px] uppercase tracking-wider text-emerald-400/60">Folders Saved</p>
              </div>
            )}
            <div className="text-center bg-green-500/10 border border-green-500/20 rounded-xl px-4 py-2 min-w-[80px]">
              <p className="text-green-400 font-medium text-lg">{liveSelectedCount}</p>
              <p className="text-[10px] uppercase tracking-wider text-green-400/50">Selected</p>
            </div>
            <div className="text-center bg-red-500/10 border border-red-500/20 rounded-xl px-4 py-2 min-w-[80px]">
              <p className="text-red-400 font-medium text-lg">{liveRejectedCount}</p>
              <p className="text-[10px] uppercase tracking-wider text-red-400/50">Rejected</p>
            </div>
          </div>
        </div>
      )}

      {/* Access Pass + Share row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
        {/* QR + link */}
        <div className="glass rounded-2xl p-5 border border-white/[0.05]">
          <div className="flex items-center justify-between mb-4">
            <p className="text-gold/70 text-[10px] tracking-[0.3em] uppercase">Access Pass</p>
            <button
              onClick={handleDownloadQR}
              className="flex items-center gap-1 text-[10px] tracking-wider uppercase text-silver/50 hover:text-white transition-colors"
            >
              <Download className="w-3 h-3" />
              Download QR
            </button>
          </div>
          <div className="flex items-start gap-5">
            <div className="inline-flex p-2.5 bg-white rounded-xl shadow-lg flex-shrink-0">
              <QRCode id={`qr-${event.id}`} value={url} size={96} level="H" bgColor="#FFFFFF" fgColor="#0B0B0B" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-silver/50 text-[10px] mb-1">Gallery link for {user.name}</p>
              <div className="flex items-center gap-2 bg-black/40 rounded-lg px-3 py-2 border border-white/[0.06]">
                <p className="text-white/60 text-xs font-mono truncate flex-1">{url}</p>
                <button
                  onClick={handleCopy}
                  className="flex-shrink-0 p-1 rounded text-silver/40 hover:text-gold transition-colors"
                >
                  {copied ? <Check className="w-3.5 h-3.5 text-gold" /> : <Copy className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Share buttons */}
        <div className="glass rounded-2xl p-5 border border-white/[0.05]">
          <p className="text-gold/70 text-[10px] tracking-[0.3em] uppercase mb-4">Share with Client</p>
          <div className="space-y-3">
            <button
              onClick={handleWhatsApp}
              className="w-full flex items-center gap-3 px-4 py-3 rounded-xl bg-[#25D366]/10 border border-[#25D366]/20 text-[#25D366] text-sm hover:bg-[#25D366]/15 transition-all"
            >
              <MessageCircle className="w-4 h-4" />
              Send via WhatsApp
            </button>
            <button
              onClick={handleEmail}
              className="w-full flex items-center gap-3 px-4 py-3 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-400 text-sm hover:bg-blue-500/15 transition-all"
            >
              <Mail className="w-4 h-4" />
              Send via Email
            </button>
            <button
              onClick={handleCopy}
              className="w-full flex items-center gap-3 px-4 py-3 rounded-xl bg-white/5 border border-white/10 text-silver/60 text-sm hover:text-white hover:border-white/20 transition-all"
            >
              {copied ? <Check className="w-4 h-4 text-gold" /> : <Copy className="w-4 h-4" />}
              {copied ? 'Copied!' : 'Copy Link'}
            </button>
            {(() => {
              const evKey = `event:${event.id}`;
              const evState = remindStates?.[evKey];
              return (
                <div className="pt-1 space-y-2">
                  <ReminderButton
                    label="Send Selection Reminder (App Push)"
                    variant="block"
                    loading={evState?.loading}
                    title={`Send push reminder deep-linking to /client/photoselection/${event.id}`}
                    onClick={() =>
                      onSendReminder?.({
                        key: evKey,
                        phone: user.phone,
                        eventId: event.id,
                        eventName: event.eventName,
                        userName: user.name,
                      })
                    }
                  />
                  <ReminderFeedbackPill state={evState} />
                </div>
              );
            })()}
          </div>
        </div>
      </div>

      {/* Saved Folders Ready Banner (shown whenever any folder has been saved, even before global Finalise) */}
      <AnimatePresence>
        {hasSavedFoldersBanner && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden mb-6"
          >
            <div className="glass-strong rounded-2xl p-5 sm:p-6 border border-emerald-500/30 bg-emerald-500/[0.04] relative overflow-hidden">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 mb-1">
                    <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                    <h3 className="font-serif text-xl text-white font-light">Saved Folders Ready</h3>
                  </div>
                  <p className="text-silver/60 text-sm">
                    <strong className="text-emerald-400">{savedFoldersList.length || folderProgressEntries.length}</strong> of{' '}
                    {eventFolders.length || folderProgressEntries.length} folders saved by client ({savedFoldersTotalSelected} selected photos)
                  </p>
                  <div className="flex flex-wrap gap-2 mt-3">
                    {folderProgressEntries.map(([fid, fp]) => {
                      const matchedFolder = eventFolders.find((f) => String(f.id) === String(fid));
                      const label = matchedFolder?.name || fp?.folderName || `Folder ${fid}`;
                      const isNewOrUpdated =
                        fp?.status === 'saved' &&
                        (!fp.adminDownloadedAt || (fp.savedAt && fp.savedAt > fp.adminDownloadedAt));
                      return (
                        <button
                          key={fid}
                          type="button"
                          onClick={() => onFocusFolder?.(fid)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs bg-black/40 border border-emerald-500/25 text-emerald-300 hover:border-gold/50 hover:text-gold transition-colors"
                        >
                          <span>{label}</span>
                          {isNewOrUpdated && (
                            <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-black text-[9px] font-bold uppercase">
                              {!fp.adminDownloadedAt ? 'New' : 'Updated'}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={handleDownloadSavedFoldersZip}
                    disabled={downloadingSavedZip || savedFoldersList.length === 0}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 text-sm font-medium transition-all border border-emerald-500/30 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {downloadingSavedZip ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                    {downloadingSavedZip ? 'Packaging Zip...' : 'Download Saved (.zip)'}
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Review Selections (Only if Awaiting Approval) */}
      <AnimatePresence>
        {event.status === 'awaiting_approval' && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden mb-8"
          >
            <div className="glass-strong rounded-2xl p-6 border-2 border-blue-400/30 bg-blue-400/5 relative overflow-hidden">
              <div className="absolute top-0 right-0 w-32 h-32 bg-blue-400/20 blur-[50px] rounded-full pointer-events-none" />
              <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <CheckCircle2 className="w-5 h-5 text-blue-400" />
                    <h3 className="font-serif text-xl text-white font-light">Client Selections Ready</h3>
                  </div>
                  <p className="text-silver/60 text-sm">
                    The client has finalised their selections. There are <strong className="text-gold">{selectedPhotos.length}</strong> photos selected across all folders.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    onClick={handleDownloadZip}
                    disabled={downloadingZip || selectedPhotos.length === 0}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-500/20 text-blue-400 hover:bg-blue-500/30 text-sm font-medium transition-all border border-blue-400/30 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {downloadingZip ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                    {downloadingZip ? 'Packaging Zip...' : 'Download Selected (.zip)'}
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Folders section */}
      <div className="mb-4 flex items-center justify-between">
        <div>
          <p className="text-gold/70 text-[10px] tracking-[0.35em] uppercase mb-0.5">Photo Selection</p>
          <h3 className="font-serif text-xl text-white font-light">Folders</h3>
        </div>
        <button
          onClick={() => setAddingFolder(true)}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-gold/10 border border-gold/20 text-gold text-sm hover:bg-gold/15 transition-colors"
        >
          <Plus className="w-4 h-4" /> New Folder
        </button>
      </div>

      <AnimatePresence>
        {addingFolder && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              transition={{ type: "spring", stiffness: 300, damping: 30 }}
              className="glass w-full max-w-md rounded-[2rem] p-8 border border-white/10 shadow-2xl relative"
            >
              <button onClick={() => setAddingFolder(false)} className="absolute top-6 right-6 p-2 rounded-full hover:bg-white/5 transition-colors group">
                <X className="w-5 h-5 text-silver/40 group-hover:text-white" />
              </button>

              <div className="mb-6 text-center">
                <div className="w-16 h-16 rounded-full bg-gold/10 flex items-center justify-center mx-auto mb-4 border border-gold/20">
                  <Folder className="w-8 h-8 text-gold" />
                </div>
                <h2 className="text-2xl font-serif text-white mb-1">Create Folder</h2>
                <p className="text-silver/40 text-sm">Organize photos for this event</p>
              </div>

              <div className="space-y-6">
                <div>
                  <label className="block text-silver/40 text-[10px] tracking-[0.2em] uppercase mb-2 ml-1">Folder Name</label>
                  <input
                    autoFocus
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleCreateFolder();
                      if (e.key === 'Escape') setAddingFolder(false);
                    }}
                    placeholder="e.g. Ceremony, Reception…"
                    className="w-full bg-charcoal/40 border border-white/8 rounded-xl py-3 px-4 text-sm text-white placeholder:text-silver/30 focus:outline-none focus:border-gold/40 transition-all"
                  />
                </div>

                <div className="flex gap-4 pt-2">
                  <button onClick={() => setAddingFolder(false)}
                    className="flex-1 py-3.5 rounded-xl border border-white/10 text-silver/60 font-medium hover:bg-white/5 hover:text-white transition-all">
                    Cancel
                  </button>
                  <button onClick={handleCreateFolder}
                    disabled={!newFolderName.trim()}
                    className="flex-1 py-3.5 rounded-xl gold-gradient text-black font-medium disabled:opacity-40 disabled:cursor-not-allowed hover:shadow-[0_0_20px_rgba(212,175,55,0.3)] transition-all">
                    Create Folder
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Folder list */}
      {eventFolders.length === 0 ? (
        <div className="glass rounded-2xl p-10 text-center border border-white/[0.04]">
          <FolderOpen className="w-8 h-8 text-silver/20 mx-auto mb-3" />
          <p className="text-silver/40 text-sm">No folders yet.</p>
          <p className="text-silver/25 text-xs mt-1">Create a folder and upload photos for the client to select from.</p>
        </div>
      ) : (
        <motion.div layout className="space-y-2">
          <AnimatePresence>
            {eventFolders.map((folder) => (
              <FolderCard
                key={folder.id}
                folder={folder}
                user={user}
                event={event}
                isHighlighted={Boolean(highlightedFolderId && String(highlightedFolderId) === String(folder.id))}
                onAddPhotos={onAddPhotosToFolder}
                onDeletePhoto={onDeletePhotoFromFolder}
                onDelete={(id) => setDeleteTarget({ type: 'folder', id })}
                onRename={onRenameFolder}
                onSetCoverImage={onSetFolderCoverImage}
                onAcknowledgeFolder={onAcknowledgeFolder}
              />
            ))}
          </AnimatePresence>
        </motion.div>
      )}

      {/* Confirm delete modal */}
      <AnimatePresence>
        {deleteTarget?.type === 'folder' && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setDeleteTarget(null)} />
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 10 }}
              className="relative w-full max-w-sm glass-strong rounded-2xl p-6 border border-red-500/20"
            >
              <p className="text-white font-medium mb-2">Delete Folder?</p>
              <p className="text-silver/50 text-sm mb-5">
                All photos inside this folder will be removed. This cannot be undone.
              </p>
              <div className="flex gap-3">
                <button onClick={() => setDeleteTarget(null)}
                  className="flex-1 py-2.5 rounded-xl border border-white/10 text-silver/60 text-sm hover:text-white transition-colors">
                  Cancel
                </button>
                <button
                  onClick={() => { onDeleteFolder(deleteTarget.id); setDeleteTarget(null); }}
                  className="flex-1 py-2.5 rounded-xl bg-red-500/80 hover:bg-red-500 text-white text-sm font-medium transition-colors"
                >
                  Delete
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Confirm unlock modal */}
      <AnimatePresence>
        {showUnlockModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[110] flex items-center justify-center p-4"
          >
            <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setShowUnlockModal(false)} />
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 10 }}
              className="relative w-full max-w-sm glass-strong rounded-2xl p-6 border border-red-500/20"
            >
              <div className="w-12 h-12 rounded-full bg-red-500/10 flex items-center justify-center mb-4 border border-red-500/20">
                <Unlock className="w-6 h-6 text-red-400" />
              </div>
              <p className="text-white font-medium mb-2 text-lg">Unlock Access?</p>
              <p className="text-silver/50 text-sm mb-6">
                Are you sure you want to unlock this event? The client will be able to change their selections again.
              </p>
              <div className="flex gap-3">
                <button onClick={() => setShowUnlockModal(false)}
                  className="flex-1 py-2.5 rounded-xl border border-white/10 text-silver/60 font-medium hover:text-white transition-colors">
                  Cancel
                </button>
                <button
                  onClick={() => {
                    onUpdateEvent(event.id, { status: 'selection_in_progress' });
                    setShowUnlockModal(false);
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-red-500/80 hover:bg-red-500 text-white font-medium transition-colors"
                >
                  Unlock Event
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function pickRemindableEvent(userEvents = []) {
  const activeOrInProgress = userEvents.filter(
    (ev) => ev.status === 'selection_in_progress' || ev.status === 'active'
  );
  if (activeOrInProgress.length === 0) return null;
  return [...activeOrInProgress].sort((a, b) => {
    const tb = new Date(b.updatedAt || b.createdAt || 0).getTime();
    const ta = new Date(a.updatedAt || a.createdAt || 0).getTime();
    return tb - ta;
  })[0];
}

function ReminderFeedbackPill({ state }) {
  if (!state || state.loading) return null;

  if (state.error) {
    return (
      <span
        title={state.error}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-red-500/15 text-red-300 border border-red-500/30 max-w-[150px] truncate"
      >
        <AlertCircle className="w-3 h-3 flex-shrink-0" />
        <span className="truncate">Failed</span>
      </span>
    );
  }

  if (state.status === 'sent') {
    return (
      <span
        title={state.tooltip || 'Selection reminder push sent'}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 whitespace-nowrap"
      >
        <CheckCircle2 className="w-3 h-3 flex-shrink-0" />
        Sent ✓
      </span>
    );
  }

  if (state.status === 'no_device') {
    return (
      <span
        title={state.tooltip || "Client hasn't opened the YogiStudio mobile app or enabled notifications yet."}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-amber-400/10 text-amber-300 border border-amber-400/25 whitespace-nowrap"
      >
        <BellOff className="w-3 h-3 flex-shrink-0" />
        No app device yet
      </span>
    );
  }

  return null;
}

function ReminderButton({ label, loading, onClick, variant = 'compact', title }) {
  const cls =
    variant === 'block'
      ? 'w-full flex items-center justify-center gap-2.5 px-4 py-3 rounded-xl bg-gold/15 hover:bg-gold/25 border border-gold/30 text-gold text-sm font-medium transition-all disabled:opacity-55 cursor-pointer'
      : variant === 'header'
        ? 'w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gold/15 hover:bg-gold/25 border border-gold/30 text-gold text-sm font-medium transition-all disabled:opacity-55 cursor-pointer'
        : 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-gold/10 hover:bg-gold/20 border border-gold/25 text-gold text-xs font-medium transition-colors disabled:opacity-55 cursor-pointer whitespace-nowrap';

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={Boolean(loading)}
      title={title}
      className={cls}
    >
      {loading ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin flex-shrink-0" />
      ) : (
        <BellRing className="w-3.5 h-3.5 flex-shrink-0" />
      )}
      <span>{loading ? 'Sending…' : label}</span>
    </button>
  );
}

// ── User Detail ────────────────────────────────────────────────────────────────
function UserDetail({
  user, userEvents, folders, initialEventId, highlightedFolderId, onFocusFolder,
  onBack, onAddEvent, onDeleteEvent, onUpdateEvent,
  onAddFolder, onDeleteFolder, onRenameFolder,
  onAddPhotosToFolder, onDeletePhotoFromFolder, onSetFolderCoverImage,
  onDeleteUser, onAcknowledgeFolder, onRefreshData,
  remindStates, onSendReminder,
}) {
  const [showCreateEvent, setShowCreateEvent] = useState(false);
  const [selectedEventId, setSelectedEventId] = useState(initialEventId || null);
  const [prevInitialEventId, setPrevInitialEventId] = useState(initialEventId);
  if (initialEventId !== prevInitialEventId) {
    setPrevInitialEventId(initialEventId);
    setSelectedEventId(initialEventId || null);
  }
  const [deleteTarget, setDeleteTarget]       = useState(null);
  const [editPhoneTarget, setEditPhoneTarget] = useState(null);
  const [newPhone, setNewPhone] = useState('');
  const [editingPhoneStatus, setEditingPhoneStatus] = useState(null);

  const handleEditPhone = async () => {
    if (!newPhone.trim() || newPhone === user.phone) return;
    setEditingPhoneStatus('updating');
    try {
      const res = await adminFetch(`/admin/users/${encodeURIComponent(user.phone)}/phone`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPhone: newPhone.trim() }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Update failed');
      }
      setEditingPhoneStatus('success');
      onRefreshData?.();
      setTimeout(() => {
        setEditPhoneTarget(null);
        setEditingPhoneStatus(null);
        setNewPhone('');
        alert('Phone number updated successfully!');
      }, 600);
    } catch (e) {
      alert('Error updating phone: ' + e.message);
      setEditingPhoneStatus(null);
    }
  };

  const selectedEvent = selectedEventId
    ? userEvents.find((e) => String(e.id) === String(selectedEventId)) || null
    : null;

  if (selectedEvent) {
    const eventFolders = folders.filter((f) => String(f.eventId) === String(selectedEvent.id));
    return (
      <ErrorBoundary>
        <EventDetail
          event={selectedEvent}
          user={user}
          eventFolders={eventFolders}
          highlightedFolderId={highlightedFolderId}
          onFocusFolder={onFocusFolder}
          onBack={(target) => {
            setSelectedEventId(null);
            onBack(target);
          }}
          onUpdateEvent={onUpdateEvent}
          onAddFolder={onAddFolder}
          onDeleteFolder={onDeleteFolder}
          onRenameFolder={onRenameFolder}
          onAddPhotosToFolder={onAddPhotosToFolder}
          onDeletePhotoFromFolder={onDeletePhotoFromFolder}
          onSetFolderCoverImage={onSetFolderCoverImage}
          onAcknowledgeFolder={onAcknowledgeFolder}
          remindStates={remindStates}
          onSendReminder={onSendReminder}
        />
      </ErrorBoundary>
    );
  }

  return (
    <motion.div
      key="user-detail"
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      transition={{ duration: 0.3 }}
    >
      <Breadcrumb
        crumbs={[
          { label: 'Users', onClick: () => onBack('list') },
          { label: user.name },
        ]}
      />

      {/* User card */}
      <div className="glass rounded-2xl p-4 sm:p-5 mb-8 flex flex-col sm:flex-row items-start sm:items-center gap-4 sm:gap-5 border border-white/[0.05]">
        <div className="flex items-center gap-4 w-full sm:w-auto flex-1">
          {(() => {
            let coverImg = null;
            for (const ev of userEvents) {
              const evFolders = folders.filter(f => String(f.eventId) === String(ev.id));
              for (const f of evFolders) {
                if (f.coverImage) { coverImg = f.coverImage; break; }
                if (!coverImg && f.photos?.[0]?.url) { coverImg = f.photos[0].url; }
              }
              if (coverImg) break;
            }
            return coverImg ? (
              <img src={coverImg} alt={user.name} className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl object-cover flex-shrink-0" />
            ) : (
              <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl gold-gradient flex items-center justify-center text-black font-bold text-lg flex-shrink-0">
                {initials(user.name)}
              </div>
            );
          })()}
          <div className="flex-1 min-w-0">
            <p className="text-white font-medium text-lg">{user.name}</p>
            <p className="text-silver/50 text-sm flex items-center gap-1.5 mt-0.5">
              <Phone className="w-3.5 h-3.5" />{user.phone}
              <button
                onClick={() => { setEditPhoneTarget(user.phone); setNewPhone(user.phone); }}
                className="ml-2 text-silver/40 hover:text-gold transition-colors p-1"
                title="Edit Phone Number"
              >
                <Edit2 className="w-3.5 h-3.5" />
              </button>
            </p>
            {user.createdAt && (
              <p className="text-silver/30 text-xs mt-1">
                Client since {new Date(user.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
              </p>
            )}
          </div>
        </div>
        {(() => {
          const userRemindKey = `user:${user.phone}`;
          const userRemindState = remindStates?.[userRemindKey];
          const activeEvent = pickRemindableEvent(userEvents);

          return (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 w-full sm:w-auto sm:ml-auto">
              <div className="flex flex-wrap items-center gap-2">
                <ReminderButton
                  label="Send Selection Reminder"
                  variant="header"
                  loading={userRemindState?.loading}
                  title={
                    activeEvent
                      ? `Send selection reminder for ${activeEvent.eventName}`
                      : `Send selection reminder to ${user.name}`
                  }
                  onClick={() =>
                    onSendReminder?.({
                      key: userRemindKey,
                      phone: user.phone,
                      eventId: activeEvent?.id,
                      eventName: activeEvent?.eventName,
                      userName: user.name,
                    })
                  }
                />
                <ReminderFeedbackPill state={userRemindState} />
              </div>
              <button
                onClick={() => setDeleteTarget({ type: 'user', id: user.id })}
                className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-sm hover:bg-red-500/20 transition-all"
              >
                <Trash2 className="w-4 h-4" /> Delete User
              </button>
            </div>
          );
        })()}
      </div>

      {/* Events */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-4">
        <div>
          <p className="text-gold/70 text-[10px] tracking-[0.35em] uppercase mb-0.5">Events</p>
          <h3 className="font-serif text-xl text-white font-light">
            {userEvents.length} event{userEvents.length !== 1 ? 's' : ''}
          </h3>
        </div>
        <button
          onClick={() => setShowCreateEvent(true)}
          className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-gold/10 border border-gold/20 text-gold text-sm hover:bg-gold/15 transition-colors"
        >
          <Plus className="w-4 h-4" /> Create Event
        </button>
      </div>

      {/* Modals placed outside main flow for proper stacking */}
      <AnimatePresence>
        {showCreateEvent && (
          <CreateEventModal
            user={user}
            onSubmit={(ev) => { onAddEvent(ev); setShowCreateEvent(false); }}
            onCancel={() => setShowCreateEvent(false)}
          />
        )}
      </AnimatePresence>

      {/* Event grid */}
      {userEvents.length === 0 && !showCreateEvent ? (
        <div className="glass rounded-2xl p-10 text-center border border-white/[0.04]">
          <Camera className="w-8 h-8 text-silver/20 mx-auto mb-3" />
          <p className="text-silver/40 text-sm">No events yet.</p>
          <p className="text-silver/25 text-xs mt-1">Click "Create Event" to add the first event for this client.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          <AnimatePresence>
            {userEvents.map((ev) => {
              const evFolders = folders.filter((f) => String(f.eventId) === String(ev.id));
              const folderCount = evFolders.length;
              const photoCount  = evFolders.reduce((s, f) => s + (f.photos?.length || 0), 0);
              const savedFoldersCount = Object.values(ev.folderProgress || {}).filter((fp) => fp?.status === 'saved').length;

              return (
                <motion.div
                  key={ev.id}
                  layout
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  className="glass rounded-2xl p-5 border border-white/[0.05] hover:border-gold/20 transition-all cursor-pointer group"
                  onClick={() => setSelectedEventId(ev.id)}
                >
                  <div className="flex items-start justify-between mb-3">
                    <div className="w-10 h-10 rounded-xl bg-gold/10 border border-gold/15 flex items-center justify-center">
                      <Camera className="w-4 h-4 text-gold/70" />
                    </div>
                    <div onClick={(e) => { e.stopPropagation(); setDeleteTarget({ type: 'event', id: ev.id }); }}
                      className="p-1.5 rounded-lg text-silver/30 hover:text-red-400 hover:bg-red-500/10 transition-all">
                      <Trash2 className="w-3.5 h-3.5" />
                    </div>
                  </div>

                  <p className="text-gold/60 text-[10px] tracking-[0.2em] uppercase mb-1">{ev.category}</p>
                  <p className="text-white font-medium mb-1 truncate">{ev.eventName}</p>

                  {ev.date && (
                    <p className="text-silver/40 text-xs flex items-center gap-1 mb-3">
                      <Calendar className="w-3 h-3" />
                      {new Date(ev.date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </p>
                  )}

                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3 text-xs text-silver/40">
                      <span className="flex items-center gap-1"><Folder className="w-3 h-3" />{folderCount}</span>
                      <span className="flex items-center gap-1"><FileImage className="w-3 h-3" />{photoCount}</span>
                    </div>
                    <StatusBadge status={ev.status} />
                  </div>

                  {(ev.selectedPhotoIds?.length > 0 || ev.rejectedPhotoIds?.length > 0 || savedFoldersCount > 0) && (
                    <div className="mt-3 text-[10px] bg-white/[0.02] border border-white/5 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2">
                      <span className="text-green-400/80 font-medium">{ev.selectedPhotoIds?.length || 0} Selected</span>
                      {savedFoldersCount > 0 && (
                        <span className="text-emerald-300 font-medium">
                          {savedFoldersCount}/{folderCount || savedFoldersCount} Saved
                        </span>
                      )}
                      <span className="text-red-400/80 font-medium">{ev.rejectedPhotoIds?.length || 0} Rejected</span>
                    </div>
                  )}

                  <div className="mt-3 pt-3 border-t border-white/[0.05] flex flex-wrap items-center justify-between gap-2">
                    {(ev.status === 'active' || ev.status === 'selection_in_progress') ? (
                      <div
                        className="flex flex-wrap items-center gap-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {(() => {
                          const evKey = `event:${ev.id}`;
                          const evState = remindStates?.[evKey];
                          return (
                            <>
                              <ReminderButton
                                label="Remind for this Event"
                                loading={evState?.loading}
                                title={`Send push deep-linking to /client/photoselection/${ev.id}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSendReminder?.({
                                    key: evKey,
                                    phone: user.phone,
                                    eventId: ev.id,
                                    eventName: ev.eventName,
                                    userName: user.name,
                                  });
                                }}
                              />
                              <ReminderFeedbackPill state={evState} />
                            </>
                          );
                        })()}
                      </div>
                    ) : (
                      <span />
                    )}
                    <div className="flex items-center text-gold/50 group-hover:text-gold transition-colors text-xs ml-auto">
                      View <ChevronRight className="w-3.5 h-3.5 ml-1" />
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}

      {/* Delete & Edit Phone modals */}
      <AnimatePresence>
        {deleteTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4"
          >
            <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setDeleteTarget(null)} />
            <motion.div
              initial={{ scale: 0.9, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 10 }}
              className="relative w-full max-w-sm glass-strong rounded-2xl p-6 border border-red-500/20"
            >
              <p className="text-white font-medium mb-2">
                {deleteTarget.type === 'user' ? 'Delete User?' : 'Delete Event?'}
              </p>
              <p className="text-silver/50 text-sm mb-5">
                {deleteTarget.type === 'user'
                  ? 'All events and folders for this user will be permanently removed.'
                  : 'All folders and photos for this event will be permanently removed.'}
              </p>
              <div className="flex gap-3">
                <button onClick={() => setDeleteTarget(null)}
                  className="flex-1 py-2.5 rounded-xl border border-white/10 text-silver/60 text-sm hover:text-white transition-colors">
                  Cancel
                </button>
                <button
                  onClick={() => {
                    if (deleteTarget.type === 'user') { onBack('list'); onDeleteUser(user.id); }
                    else onDeleteEvent(deleteTarget.id);
                    setDeleteTarget(null);
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-red-500/80 hover:bg-red-500 text-white text-sm font-medium transition-colors"
                >
                  Delete
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}

        {editPhoneTarget && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md"
          >
            <motion.div
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              className="glass w-full max-w-sm rounded-[2rem] p-6 md:p-8 border border-white/10 shadow-2xl relative"
            >
              <h3 className="text-xl font-serif text-white mb-2">Edit Phone Number</h3>
              <p className="text-silver/50 text-sm mb-6">Changing this will migrate all events and selections to the new number.</p>

              <div className="mb-6">
                <label className="block text-[10px] tracking-[0.2em] uppercase text-silver/40 mb-2 ml-1">New Phone Number</label>
                <input
                  type="text"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="+91..."
                  className="w-full bg-charcoal/40 border border-white/8 rounded-xl py-3 px-4 text-sm text-white focus:outline-none focus:border-gold/40 transition-colors"
                />
              </div>

              <div className="flex gap-3">
                <button
                  onClick={() => setEditPhoneTarget(null)}
                  disabled={editingPhoneStatus === 'updating'}
                  className="flex-1 py-3 rounded-xl border border-white/10 text-silver/60 hover:text-white transition-colors"
                >
                  Cancel
                </button>
                <button
                  onClick={handleEditPhone}
                  disabled={editingPhoneStatus === 'updating' || !newPhone.trim() || newPhone === user.phone}
                  className="flex-1 py-3 rounded-xl bg-gold/10 text-gold hover:bg-gold/20 transition-colors border border-gold/20 flex items-center justify-center"
                >
                  {editingPhoneStatus === 'updating' ? <RefreshCw className="w-4 h-4 animate-spin" /> : 'Update Number'}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

// ── Main: User List ────────────────────────────────────────────────────────────
export default function UserManagement({
  users, events, folders,
  onDeleteUser, onAddEvent, onDeleteEvent, onUpdateEvent,
  onAddFolder, onDeleteFolder, onRenameFolder,
  onAddPhotosToFolder, onDeletePhotoFromFolder, onSetFolderCoverImage,
  onAcknowledgeFolder, onRefreshData,
}) {
  const { eventId, userId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [remindStates, setRemindStates] = useState({});
  const highlightedFolderId = searchParams.get('folderId');

  const handleSendReminder = async ({ key, phone, eventId, eventName, userName }) => {
    if (!key || !phone || remindStates[key]?.loading) return;

    setRemindStates((prev) => ({
      ...prev,
      [key]: { loading: true, status: null, tooltip: '', error: '' },
    }));

    try {
      const res = await remindUserSelection(phone, { eventId, eventName, userName });
      const registeredDevices = Number(res?.registeredDevices ?? 0);
      const sentCount = Number(res?.sentCount ?? 0);
      const failedCount = Number(res?.failedCount ?? 0);

      if (registeredDevices === 0) {
        setRemindStates((prev) => ({
          ...prev,
          [key]: {
            loading: false,
            status: 'no_device',
            tooltip:
              res?.message ||
              "Client hasn't opened the YogiStudio mobile app or enabled notifications yet.",
            error: '',
          },
        }));
      } else if (sentCount > 0) {
        setRemindStates((prev) => ({
          ...prev,
          [key]: {
            loading: false,
            status: 'sent',
            tooltip:
              res?.message ||
              `Sent to ${sentCount} of ${registeredDevices} registered device(s).`,
            error: '',
          },
        }));
      } else {
        const errorMsg =
          Array.isArray(res?.errors) && res.errors.length > 0
            ? res.errors.join(' | ')
            : res?.message || `Failed to deliver (${failedCount} failed)`;
        setRemindStates((prev) => ({
          ...prev,
          [key]: {
            loading: false,
            status: 'error',
            tooltip: '',
            error: errorMsg,
          },
        }));
      }
    } catch (err) {
      setRemindStates((prev) => ({
        ...prev,
        [key]: {
          loading: false,
          status: 'error',
          tooltip: '',
          error: err?.message || 'Failed to send reminder.',
        },
      }));
    }
  };

  let selectedUser = null;
  let initialEventId = null;

  if (eventId) {
    const ev = events.find((e) => String(e.id) === String(eventId));
    if (ev) {
      selectedUser = users.find((usr) => usr.phone === ev.customerPhone) || {
        id: ev.customerPhone,
        name: ev.customerName || 'Client',
        phone: ev.customerPhone,
        createdAt: ev.createdAt,
        status: 'active',
      };
      initialEventId = ev.id;
    }
  } else if (userId) {
    selectedUser = users.find((usr) => String(usr.id) === String(userId)) || null;
  }

  const handleFocusFolder = (fid) => {
    setSearchParams({ folderId: String(fid) }, { replace: true });
  };

  if (selectedUser) {
    const userEvents = events.filter((e) => e.customerPhone === selectedUser.phone);
    return (
      <UserDetail
        user={selectedUser}
        userEvents={userEvents}
        folders={folders}
        initialEventId={initialEventId}
        highlightedFolderId={highlightedFolderId}
        onFocusFolder={handleFocusFolder}
        onBack={(target) => {
          if (target === 'user' && eventId && selectedUser?.id) {
            navigate(`/admin/users/${selectedUser.id}`);
          } else {
            navigate('/admin/users');
          }
        }}
        onAddEvent={onAddEvent}
        onDeleteEvent={onDeleteEvent}
        onUpdateEvent={onUpdateEvent}
        onAddFolder={onAddFolder}
        onDeleteFolder={onDeleteFolder}
        onRenameFolder={onRenameFolder}
        onAddPhotosToFolder={onAddPhotosToFolder}
        onDeletePhotoFromFolder={onDeletePhotoFromFolder}
        onSetFolderCoverImage={onSetFolderCoverImage}
        onDeleteUser={(id) => { onDeleteUser(id); navigate('/admin/users'); }}
        onAcknowledgeFolder={onAcknowledgeFolder}
        onRefreshData={onRefreshData}
        remindStates={remindStates}
        onSendReminder={handleSendReminder}
      />
    );
  }

  const filtered = users.filter((u) => {
    const q = search.toLowerCase();
    return !q || u.name.toLowerCase().includes(q) || u.phone.includes(q);
  });

  return (
    <motion.div
      key="user-list"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
    >
      {/* Header */}
      <div className="mb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-gold/70 text-[10px] tracking-[0.35em] uppercase mb-1">Management</p>
          <h2 className="font-serif text-2xl text-white font-light">All Users</h2>
          <p className="text-silver/40 text-sm mt-1">Click a user to manage their events.</p>
        </div>

        {/* Search */}
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-silver/30" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or phone…"
            className="w-full bg-charcoal/40 border border-white/8 rounded-xl py-2.5 pl-10 pr-4 text-sm text-white placeholder:text-silver/25
              focus:outline-none focus:border-gold/40 transition-all"
          />
        </div>
      </div>

      {/* Result count */}
      <p className="text-silver/30 text-xs mb-4">
        {filtered.length} of {users.length} user{users.length !== 1 ? 's' : ''}
      </p>

      {/* User rows */}
      {filtered.length === 0 ? (
        <div className="glass rounded-2xl p-16 text-center border border-white/[0.04]">
          <UserX className="w-10 h-10 text-silver/20 mx-auto mb-3" />
          <p className="text-silver/50 text-sm">No users match your search.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((user) => {
            const userEvents = events.filter((e) => e.customerPhone === user.phone);
            const eventCount = userEvents.length;
            const targetEvent = pickRemindableEvent(userEvents);
            const remindKey = `user:${user.phone}`;
            const userRemindState = remindStates[remindKey];
            return (
              <motion.div
                key={user.id}
                role="button"
                tabIndex={0}
                layout
                whileHover={{ x: 2 }}
                whileTap={{ scale: 0.99 }}
                onClick={() => navigate(`/admin/users/${user.id}`)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    navigate(`/admin/users/${user.id}`);
                  }
                }}
                className="w-full glass rounded-xl px-5 py-4 flex flex-wrap sm:flex-nowrap items-center gap-3 sm:gap-4 text-left border border-white/[0.04] hover:border-gold/20 transition-all group cursor-pointer"
              >
                {/* Avatar */}
                {(() => {
                  let coverImg = null;
                  for (const ev of userEvents) {
                    const evFolders = folders.filter(f => String(f.eventId) === String(ev.id));
                    for (const f of evFolders) {
                      if (f.coverImage) { coverImg = f.coverImage; break; }
                      if (!coverImg && f.photos?.[0]?.url) { coverImg = f.photos[0].url; }
                    }
                    if (coverImg) break;
                  }
                  return coverImg ? (
                    <img src={coverImg} alt={user.name} className="w-10 h-10 rounded-xl object-cover flex-shrink-0" />
                  ) : (
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-gold/30 to-gold/10 flex items-center justify-center flex-shrink-0">
                      <span className="text-gold text-xs font-bold">{initials(user.name)}</span>
                    </div>
                  );
                })()}

                {/* Info */}
                <div className="flex-1 min-w-0">
                  <p className="text-white text-sm font-medium">{user.name}</p>
                  <p className="text-silver/45 text-xs flex items-center gap-1.5 mt-0.5">
                    <Phone className="w-3 h-3" />{user.phone}
                  </p>
                </div>

                {/* Stats */}
                <div className="hidden lg:flex items-center gap-6 text-xs text-silver/40">
                  <span>{eventCount} event{eventCount !== 1 ? 's' : ''}</span>
                  <span>Since {new Date(user.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
                </div>

                {/* Per-user selection reminder action */}
                <div
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => e.stopPropagation()}
                  className="flex items-center gap-2 flex-shrink-0 ml-auto sm:ml-0"
                >
                  <ReminderFeedbackPill state={userRemindState} />
                  <ReminderButton
                    label="Remind"
                    loading={userRemindState?.loading}
                    title={
                      targetEvent
                        ? `Send selection reminder for ${targetEvent.eventName}`
                        : `Send selection reminder to ${user.name}`
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      handleSendReminder({
                        key: remindKey,
                        phone: user.phone,
                        eventId: targetEvent?.id,
                        eventName: targetEvent?.eventName,
                        userName: user.name,
                      });
                    }}
                  />
                </div>

                {/* Status + arrow */}
                <span className={`text-[10px] px-2.5 py-1 rounded-full border
                  ${user.status === 'active'
                    ? 'bg-emerald-400/10 border-emerald-400/20 text-emerald-400'
                    : 'bg-white/5 border-white/10 text-silver/40'}`}>
                  {user.status}
                </span>
                <ChevronRight className="w-4 h-4 text-silver/20 group-hover:text-gold transition-colors flex-shrink-0" />
              </motion.div>
            );
          })}
        </div>
      )}
    </motion.div>
  );
}
