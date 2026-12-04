import { useState, useRef, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Upload, Camera, Loader2, CheckCircle2, AlertCircle, Trash2, Folder, ChevronDown, QrCode, Download, X, Share2, Edit2, Bell, Users, ArrowRight } from 'lucide-react';
import QRCodeStyling from 'qr-code-styling';
import * as htmlToImage from 'html-to-image';
import { ref, uploadBytes, getDownloadURL, uploadString, listAll, deleteObject } from 'firebase/storage';
import { storage } from '../../lib/firebase';
import { extractAllFaces } from '../../lib/faceApi';
import { notifyAiEventGuests } from '../../lib/apiAi';
import { getAdminAiEventStats } from '../../lib/apiLeads';
import appStoreLogo from '../../assets/appstore.png';

const WEBSITE_URL = (import.meta.env.VITE_WEBSITE_URL || 'https://www.yogidigitalstudio.in').replace(/\/+$/, '');
const NO_CACHE_JSON_META = {
  contentType: 'application/json',
  cacheControl: 'no-cache, no-store, must-revalidate',
};

function generateId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function extractFileNameFromUrl(photoUrl) {
  try {
    const clean = String(photoUrl || '').split('?')[0];
    const decoded = decodeURIComponent(clean);
    const parts = decoded.split('/');
    return parts[parts.length - 1] || null;
  } catch {
    return null;
  }
}

async function createGzippedJsonBlob(buildPartsFn) {
  const parts = buildPartsFn();
  const blob = new Blob(parts, { type: 'application/json' });

  if (typeof CompressionStream !== 'undefined') {
    const stream = blob.stream().pipeThrough(new CompressionStream('gzip'));
    const compressedBlob = await new Response(stream).blob();
    return {
      blob: compressedBlob,
      metadata: {
        contentType: 'application/json',
        contentEncoding: 'gzip',
      },
    };
  }

  return {
    blob,
    metadata: {
      contentType: 'application/json',
    },
  };
}

async function fetchJsonFromRef(storageRef) {
  const url = await getDownloadURL(storageRef);
  const separator = url.includes('?') ? '&' : '?';
  const res = await fetch(`${url}${separator}cb=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Failed to fetch ${storageRef.fullPath}`);
  return await res.json();
}

export default function AIPhotoModel() {
  const navigate = useNavigate();
  const [eventId, setEventId] = useState('');
  const [files, setFiles] = useState([]);
  const [status, setStatus] = useState('idle'); // idle, processing, complete, error
  const [progress, setProgress] = useState({ current: 0, total: 0, currentAction: '' });
  const [errorMessage, setErrorMessage] = useState('');
  const [completionSummary, setCompletionSummary] = useState(null);
  const [indexedEvents, setIndexedEvents] = useState([]);
  const [isLoadingEvents, setIsLoadingEvents] = useState(true);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [eventToDelete, setEventToDelete] = useState(null);
  const [qrEventId, setQrEventId] = useState(null);
  const [eventToRename, setEventToRename] = useState(null);
  const [newEventId, setNewEventId] = useState('');
  const [isRenaming, setIsRenaming] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isDownloadingSmall, setIsDownloadingSmall] = useState(false);
  const [isDownloadingLarge, setIsDownloadingLarge] = useState(false);
  const [notifyStates, setNotifyStates] = useState({});
  const [statsByEvent, setStatsByEvent] = useState({});

  const canvasRef = useRef(null);
  const dropdownRef = useRef(null);
  const qrRef = useRef(null);
  const vipCardRef = useRef(null);
  const qrCodeInstance = useRef(null);

  // Initialize and update QR code
  useEffect(() => {
    if (qrEventId) {
      const qrDataUrl = `${WEBSITE_URL}/ai-search?eventId=${encodeURIComponent(qrEventId)}`;
      if (!qrCodeInstance.current) {
        qrCodeInstance.current = new QRCodeStyling({
          width: 240,
          height: 240,
          type: 'svg',
          margin: 15,
          data: qrDataUrl,
          image: appStoreLogo,
          dotsOptions: {
            color: '#0a0a0a',
            type: 'rounded',
          },
          cornersSquareOptions: {
            color: '#d4af37',
            type: 'extra-rounded',
          },
          cornersDotOptions: {
            color: '#0a0a0a',
            type: 'dot',
          },
          backgroundOptions: {
            color: '#ffffff',
          },
          imageOptions: {
            crossOrigin: 'anonymous',
            margin: 6,
            imageSize: 0.35,
          },
        });
      } else {
        qrCodeInstance.current.update({
          data: qrDataUrl,
        });
      }

      setTimeout(() => {
        if (qrRef.current) {
          qrRef.current.innerHTML = '';
          qrCodeInstance.current.append(qrRef.current);
        }
      }, 50);
    }
  }, [qrEventId]);

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const fetchIndexedEvents = useCallback(async () => {
    setIsLoadingEvents(true);
    try {
      const eventsRef = ref(storage, 'events');
      const [result, statsRes] = await Promise.all([
        listAll(eventsRef),
        getAdminAiEventStats().catch(() => ({ statsByEvent: {} })),
      ]);
      setStatsByEvent(statsRes?.statsByEvent || {});
      // folders is a reserved prefix for portfolio
      const validEvents = result.prefixes
        .map((p) => p.name)
        .filter((name) => name !== 'folders');

      const eventsWithStats = await Promise.all(
        validEvents.map(async (eventName) => {
          let photoCount;
          let totalSizeBytes = null;
          let updatedAt = null;
          let batchCount = 0;
          let format = 'legacy';

          try {
            const manifestData = await fetchJsonFromRef(ref(storage, `events/${eventName}/manifest.json`));
            format = 'manifest';
            batchCount = Array.isArray(manifestData.batches) ? manifestData.batches.length : 0;
            photoCount =
              typeof manifestData.totalPhotos === 'number'
                ? manifestData.totalPhotos
                : (manifestData.batches || []).reduce((sum, b) => sum + (b.photoCount || 0), 0);
            totalSizeBytes = manifestData.totalSizeBytes || null;
            updatedAt = manifestData.updatedAt || null;
          } catch {
            try {
              const legacyData = await fetchJsonFromRef(ref(storage, `events/${eventName}/face_index.json`));
              format = 'legacy';
              photoCount = Array.isArray(legacyData.photos) ? legacyData.photos.length : 0;
              totalSizeBytes = legacyData.totalSizeBytes || null;
            } catch {
              photoCount = 0;
            }
          }

          let allowShowAll;
          try {
            const configData = await fetchJsonFromRef(ref(storage, `events/${eventName}/ai_config.json`));
            allowShowAll = !!configData.allowShowAll;
          } catch {
            allowShowAll = false;
          }

          return {
            id: eventName,
            photoCount,
            totalSizeBytes,
            allowShowAll,
            updatedAt,
            batchCount,
            format,
          };
        })
      );

      setIndexedEvents(eventsWithStats);
    } catch (err) {
      console.error('Error fetching indexed events:', err);
    } finally {
      setIsLoadingEvents(false);
    }
  }, []);

  useEffect(() => {
    fetchIndexedEvents();
  }, [fetchIndexedEvents]);

  const toggleShowAll = async (eventName, currentVal) => {
    try {
      const configRef = ref(storage, `events/${eventName}/ai_config.json`);
      const newVal = !currentVal;
      const blob = new Blob([JSON.stringify({ allowShowAll: newVal })], { type: 'application/json' });
      await uploadBytes(configRef, blob, NO_CACHE_JSON_META);
      setIndexedEvents((prev) =>
        prev.map((ev) => (ev.id === eventName ? { ...ev, allowShowAll: newVal } : ev))
      );
    } catch (e) {
      console.error('Failed to toggle allowShowAll', e);
    }
  };

  const handleNotifyGuests = async (targetEventId) => {
    const cleanId = String(targetEventId || '').trim();
    if (!cleanId) return;

    setNotifyStates((prev) => ({
      ...prev,
      [cleanId]: { loading: true, sentCount: null, error: null },
    }));

    try {
      const res = await notifyAiEventGuests(cleanId);
      const sentCount = res?.sentCount ?? res?.sent ?? 0;
      setNotifyStates((prev) => ({
        ...prev,
        [cleanId]: {
          loading: false,
          sentCount,
          error: null,
          message:
            res?.message ||
            `Notified ${sentCount} guest${sentCount === 1 ? '' : 's'}`,
        },
      }));
    } catch (err) {
      console.error('Failed to notify AI event guests:', err);
      setNotifyStates((prev) => ({
        ...prev,
        [cleanId]: {
          loading: false,
          sentCount: null,
          error: err.message || 'Failed to send notifications.',
        },
      }));
    }
  };

  const deleteFolderObjects = async (storagePath) => {
    const folderRef = ref(storage, storagePath);
    const listResult = await listAll(folderRef).catch(() => ({ items: [] }));
    await Promise.all(listResult.items.map((item) => deleteObject(item).catch(() => {})));
  };

  const confirmDelete = async () => {
    if (!eventToDelete) return;
    setIsDeleting(true);

    try {
      const manifestRef = ref(storage, `events/${eventToDelete}/manifest.json`);
      const indexRef = ref(storage, `events/${eventToDelete}/face_index.json`);
      const configRef = ref(storage, `events/${eventToDelete}/ai_config.json`);

      let folderToDelete = eventToDelete;

      try {
        const manifestData = await fetchJsonFromRef(manifestRef);
        if (manifestData?.originalEventId) {
          folderToDelete = manifestData.originalEventId;
        }
      } catch {
        try {
          const legacyData = await fetchJsonFromRef(indexRef);
          if (legacyData?.originalEventId) {
            folderToDelete = legacyData.originalEventId;
          }
        } catch (err) {
          console.warn('Could not read manifest/index before deletion. Falling back to event folder.', err);
        }
      }

      // Delete manifest, legacy index, and config
      await Promise.all([
        deleteObject(manifestRef).catch(() => {}),
        deleteObject(indexRef).catch(() => {}),
        deleteObject(configRef).catch(() => {}),
      ]);

      // Delete batch files (current and original folder if renamed)
      await deleteFolderObjects(`events/${eventToDelete}/batches`);
      if (folderToDelete !== eventToDelete) {
        await deleteFolderObjects(`events/${folderToDelete}/batches`);
      }

      // Delete all photos from storage folder(s)
      await deleteFolderObjects(`events/${folderToDelete}/photos`);
      if (folderToDelete !== eventToDelete) {
        await deleteFolderObjects(`events/${eventToDelete}/photos`);
      }

      // Delete any other stray root files under the event directory
      await deleteFolderObjects(`events/${eventToDelete}`);

      await fetchIndexedEvents();
      setEventToDelete(null);
    } catch (err) {
      console.error('Error deleting AI event:', err);
      alert('Error deleting event data.');
    } finally {
      setIsDeleting(false);
      setEventToDelete(null);
    }
  };

  const handleDownloadQr = async (scale) => {
    if (!vipCardRef.current || !qrEventId) return;

    if (scale === 1.5) setIsDownloadingSmall(true);
    else setIsDownloadingLarge(true);

    const originalSize = 240;
    const massiveSize = 1440; // 6x for ultra crispness

    try {
      if (qrCodeInstance.current) {
        qrCodeInstance.current.update({ width: massiveSize, height: massiveSize });
      }

      await new Promise((r) => setTimeout(r, 250));

      const dataUrl = await htmlToImage.toPng(vipCardRef.current, {
        pixelRatio: scale,
        backgroundColor: '#0a0a0a',
        style: {
          transform: 'scale(1)',
          transformOrigin: 'top left',
        },
      });

      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `${qrEventId}_VIP_Pass.png`;
      link.click();
    } catch (err) {
      console.error('Error generating VIP card image:', err);
      alert('Failed to generate image. Safari users may need to try twice due to security restrictions.');
    } finally {
      if (qrCodeInstance.current) {
        qrCodeInstance.current.update({ width: originalSize, height: originalSize });
      }
      setIsDownloadingSmall(false);
      setIsDownloadingLarge(false);
    }
  };

  const handleRenameEvent = async () => {
    if (!eventToRename || !newEventId.trim() || eventToRename === newEventId.trim()) return;
    setIsRenaming(true);

    const formattedNewId = newEventId.trim().replace(/\s+/g, '-').toLowerCase();

    try {
      let renamedSomething = false;

      // 1. Migrate manifest.json if present
      const oldManifestRef = ref(storage, `events/${eventToRename}/manifest.json`);
      try {
        const manifestData = await fetchJsonFromRef(oldManifestRef);
        if (!manifestData.originalEventId) {
          manifestData.originalEventId = eventToRename;
        }
        manifestData.eventId = formattedNewId;
        manifestData.updatedAt = new Date().toISOString();

        const newManifestRef = ref(storage, `events/${formattedNewId}/manifest.json`);
        await uploadString(newManifestRef, JSON.stringify(manifestData), 'raw', NO_CACHE_JSON_META);
        await deleteObject(oldManifestRef).catch(() => {});
        renamedSomething = true;
      } catch {
        // Not a manifest event or manifest missing
      }

      // 2. Migrate legacy face_index.json if present
      const oldIndexRef = ref(storage, `events/${eventToRename}/face_index.json`);
      try {
        const legacyData = await fetchJsonFromRef(oldIndexRef);
        if (!legacyData.originalEventId) {
          legacyData.originalEventId = eventToRename;
        }
        legacyData.eventId = formattedNewId;

        const newIndexRef = ref(storage, `events/${formattedNewId}/face_index.json`);
        const { blob, metadata } = await createGzippedJsonBlob(() => [JSON.stringify(legacyData)]);
        await uploadBytes(newIndexRef, blob, metadata);
        await deleteObject(oldIndexRef).catch(() => {});
        renamedSomething = true;
      } catch {
        // Legacy face_index.json not present
      }

      if (!renamedSomething) {
        throw new Error('Could not find manifest.json or face_index.json to rename.');
      }

      // 3. Migrate ai_config.json if present
      const oldConfigRef = ref(storage, `events/${eventToRename}/ai_config.json`);
      try {
        const configData = await fetchJsonFromRef(oldConfigRef);
        const newConfigRef = ref(storage, `events/${formattedNewId}/ai_config.json`);
        await uploadString(newConfigRef, JSON.stringify(configData), 'raw', NO_CACHE_JSON_META);
        await deleteObject(oldConfigRef).catch(() => {});
      } catch {
        // Config optional
      }

      await fetchIndexedEvents();
      setEventToRename(null);
      setNewEventId('');
    } catch (err) {
      console.error('Error renaming event:', err);
      alert('Failed to rename event. Please try again.');
    } finally {
      setIsRenaming(false);
    }
  };

  const handleShareLink = async (targetEventId) => {
    const link = `${WEBSITE_URL}/ai-search?eventId=${encodeURIComponent(targetEventId)}`;
    const text = `Find your photos from ${targetEventId}!\n\nOption 1: Click the link below and take a selfie.\nOption 2: Go to yogidigitalstudio.in and enter "${targetEventId}" as the Event Code.\n\nYogi Studio AI will instantly find and deliver all your photos!\n\n${link}`;

    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);

    try {
      if (isMobile && navigator.share) {
        await navigator.share({
          title: 'Your Event Photos',
          text,
        });
      } else {
        await navigator.clipboard.writeText(text);
        alert('Share link and instructions copied to clipboard!');
      }
    } catch (err) {
      if (err.name !== 'AbortError') {
        try {
          await navigator.clipboard.writeText(text);
          alert('Share link and instructions copied to clipboard!');
        } catch (clipboardErr) {
          console.error('Clipboard fallback failed:', clipboardErr);
        }
      }
    }
  };

  const handleFileChange = (e) => {
    if (e.target.files) {
      setFiles(Array.from(e.target.files));
      if (status === 'complete' || status === 'error') {
        setStatus('idle');
        setCompletionSummary(null);
      }
    }
  };

  // Helper to dynamically resize image on an in-memory canvas (allows parallel processing)
  const processImageToCanvas = (file) => {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const objectUrl = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');

        // 2048px preserves high-resolution embedding quality for DSLR group photos
        const MAX_DIM = 2048;
        let width = img.width;
        let height = img.height;

        if (width > height && width > MAX_DIM) {
          height *= MAX_DIM / width;
          width = MAX_DIM;
        } else if (height > MAX_DIM) {
          width *= MAX_DIM / height;
          height = MAX_DIM;
        }

        canvas.width = width;
        canvas.height = height;
        ctx.drawImage(img, 0, 0, width, height);

        resolve(canvas);
      };
      img.onerror = (err) => {
        URL.revokeObjectURL(objectUrl);
        reject(err);
      };
      img.src = objectUrl;
    });
  };

  const uploadGzippedBatch = async (targetEventId, batchId, createdAt, photos) => {
    const timestamp = Date.now();
    const batchPath = `events/${targetEventId}/batches/${timestamp}_${batchId}.json.gz`;
    const batchRef = ref(storage, batchPath);

    // Stream JSON parts to stay safe with V8 memory limits on large batches
    const { blob, metadata } = await createGzippedJsonBlob(() => {
      const parts = [
        `{"batchId":${JSON.stringify(batchId)},"createdAt":${JSON.stringify(createdAt)},"photos":[`,
      ];
      for (let i = 0; i < photos.length; i++) {
        parts.push(JSON.stringify(photos[i]));
        if (i < photos.length - 1) parts.push(',');
      }
      parts.push(']}');
      return parts;
    });

    await uploadBytes(batchRef, blob, metadata);
    const batchUrl = await getDownloadURL(batchRef);
    return {
      batchId,
      path: batchPath,
      url: batchUrl,
      createdAt,
      photoCount: photos.length,
    };
  };

  const handleStartProcessing = async () => {
    const cleanEventId = eventId.trim();
    if (!cleanEventId) {
      setErrorMessage('Please enter a valid Event ID (e.g. WED_ERODE_2026)');
      return;
    }
    if (files.length === 0) {
      setErrorMessage('Please select photos to process.');
      return;
    }

    setErrorMessage('');
    setCompletionSummary(null);
    setStatus('processing');
    setProgress({ current: 0, total: files.length, currentAction: 'Checking existing event manifest...' });

    try {
      let manifest = null;
      let migratedLegacy = false;

      // 0. Load existing manifest.json if present
      try {
        manifest = await fetchJsonFromRef(ref(storage, `events/${cleanEventId}/manifest.json`));
      } catch {
        manifest = null;
      }

      // 0b. If no manifest exists yet, migrate legacy face_index.json so Day-1 photos aren't lost
      if (!manifest) {
        try {
          const legacyData = await fetchJsonFromRef(ref(storage, `events/${cleanEventId}/face_index.json`));
          const legacyPhotos = Array.isArray(legacyData?.photos) ? legacyData.photos : [];
          const legacyCreatedAt = new Date().toISOString();
          const legacyBatches = [];
          const legacyFileNames = [];

          if (legacyPhotos.length > 0) {
            setProgress({
              current: 0,
              total: files.length,
              currentAction: `Migrating ${legacyPhotos.length} existing photos to batch manifest...`,
            });
            const normalizedLegacyPhotos = legacyPhotos.map((p) => {
              const fileName = p.fileName || extractFileNameFromUrl(p.photoUrl) || generateId('legacy');
              if (fileName) legacyFileNames.push(fileName);
              return {
                photoId: p.photoId || generateId('photo'),
                fileName,
                photoUrl: p.photoUrl,
                indexedAt: p.indexedAt || legacyCreatedAt,
                faceEmbeddings: (p.faceEmbeddings || []).map((desc) =>
                  Array.from(desc).map((v) => parseFloat(Number(v).toFixed(4)))
                ),
              };
            });

            const legacyBatchMeta = await uploadGzippedBatch(
              cleanEventId,
              'legacy0',
              legacyCreatedAt,
              normalizedLegacyPhotos
            );
            legacyBatches.push(legacyBatchMeta);
          }

          manifest = {
            eventId: cleanEventId,
            ...(legacyData?.originalEventId ? { originalEventId: legacyData.originalEventId } : {}),
            updatedAt: legacyCreatedAt,
            totalPhotos: legacyPhotos.length,
            totalSizeBytes: legacyData?.totalSizeBytes || 0,
            processedFileNames: Array.from(new Set(legacyFileNames)),
            batches: legacyBatches,
          };
          migratedLegacy = true;
        } catch {
          manifest = {
            eventId: cleanEventId,
            updatedAt: null,
            totalPhotos: 0,
            totalSizeBytes: 0,
            processedFileNames: [],
            batches: [],
          };
        }
      }

      const existingProcessedSet = new Set(manifest.processedFileNames || []);
      const filesToProcess = files.filter((f) => !existingProcessedSet.has(f.name));
      const skippedCount = files.length - filesToProcess.length;

      if (filesToProcess.length === 0) {
        if (migratedLegacy) {
          const manifestRef = ref(storage, `events/${cleanEventId}/manifest.json`);
          await uploadString(manifestRef, JSON.stringify(manifest), 'raw', NO_CACHE_JSON_META);
          fetchIndexedEvents();
        }
        setStatus('complete');
        setProgress({ current: files.length, total: files.length, currentAction: 'Done!' });
        setCompletionSummary({
          eventId: cleanEventId,
          newlyIndexed: 0,
          skipped: skippedCount,
          zeroFaceCount: 0,
        });
        return;
      }

      const storageEventFolder = manifest.originalEventId || cleanEventId;
      const batchPhotos = [];
      const newlyProcessedFileNames = [];
      let newBytesUploaded = 0;
      let processedCount = 0;
      let zeroFaceCount = 0;

      // Process in parallel batches of 5 photos to maximize GPU and Network throughput
      const BATCH_SIZE = 5;

      for (let i = 0; i < filesToProcess.length; i += BATCH_SIZE) {
        const chunk = filesToProcess.slice(i, i + BATCH_SIZE);

        setProgress({
          current: processedCount,
          total: filesToProcess.length,
          currentAction:
            skippedCount > 0 && i === 0
              ? `Skipping ${skippedCount} already-indexed photos. Processing batch 1...`
              : `Processing batch ${Math.floor(i / BATCH_SIZE) + 1}...`,
        });

        await Promise.all(
          chunk.map(async (file) => {
            const canvas = await processImageToCanvas(file);
            const faceDescriptors = await extractAllFaces(canvas);
            newlyProcessedFileNames.push(file.name);

            if (faceDescriptors.length > 0) {
              const compressedBlob = await new Promise((resolve) =>
                canvas.toBlob(resolve, 'image/jpeg', 0.85)
              );
              const imageRef = ref(storage, `events/${storageEventFolder}/photos/${file.name}`);
              const uploadRes = await uploadBytes(imageRef, compressedBlob);

              newBytesUploaded += uploadRes.metadata?.size || compressedBlob.size || 0;
              const downloadUrl = await getDownloadURL(imageRef);

              batchPhotos.push({
                photoId: generateId('photo'),
                fileName: file.name,
                photoUrl: downloadUrl,
                indexedAt: new Date().toISOString(),
                faceEmbeddings: faceDescriptors.map((desc) =>
                  Array.from(desc).map((v) => parseFloat(v.toFixed(4)))
                ),
              });
            } else {
              zeroFaceCount += 1;
            }

            processedCount += 1;
            setProgress({
              current: processedCount,
              total: filesToProcess.length,
              currentAction: `Processed ${processedCount} / ${filesToProcess.length} new photos`,
            });
          })
        );
      }

      const updatedBatches = [...(manifest.batches || [])];
      if (batchPhotos.length > 0) {
        setProgress({
          current: filesToProcess.length,
          total: filesToProcess.length,
          currentAction: 'Compressing and uploading batch index...',
        });
        const batchId = generateId('b').replace(/-/g, '').slice(0, 12);
        const batchCreatedAt = new Date().toISOString();
        const batchEntry = await uploadGzippedBatch(
          cleanEventId,
          batchId,
          batchCreatedAt,
          batchPhotos
        );
        updatedBatches.push(batchEntry);
      }

      setProgress({
        current: filesToProcess.length,
        total: filesToProcess.length,
        currentAction: 'Updating event manifest...',
      });

      const updatedManifest = {
        eventId: cleanEventId,
        ...(manifest.originalEventId ? { originalEventId: manifest.originalEventId } : {}),
        updatedAt: new Date().toISOString(),
        totalPhotos: (manifest.totalPhotos || 0) + batchPhotos.length,
        totalSizeBytes: (manifest.totalSizeBytes || 0) + newBytesUploaded,
        processedFileNames: Array.from(
          new Set([...(manifest.processedFileNames || []), ...newlyProcessedFileNames])
        ),
        batches: updatedBatches,
      };

      const manifestRef = ref(storage, `events/${cleanEventId}/manifest.json`);
      await uploadString(manifestRef, JSON.stringify(updatedManifest), 'raw', NO_CACHE_JSON_META);

      setStatus('complete');
      setProgress({ current: filesToProcess.length, total: filesToProcess.length, currentAction: 'Done!' });
      setCompletionSummary({
        eventId: cleanEventId,
        newlyIndexed: batchPhotos.length,
        skipped: skippedCount,
        zeroFaceCount,
      });
      fetchIndexedEvents();
    } catch (err) {
      console.error(err);
      setStatus('error');
      setErrorMessage(err.message || 'An error occurred during processing.');
    }
  };

  const renderNotifyFeedback = (evId) => {
    const info = notifyStates[evId];
    if (!info || info.loading) return null;
    if (info.error) {
      return <span className="text-xs text-red-400">{info.error}</span>;
    }
    if (info.message) {
      return <span className="text-xs text-emerald-400">{info.message}</span>;
    }
    return null;
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="p-8 max-w-4xl"
    >
      <div className="mb-8">
        <h1 className="text-3xl font-serif text-white mb-2 flex items-center">
          <Camera className="w-8 h-8 mr-3 text-gold" />
          AI Photo Model Indexer
        </h1>
        <p className="text-gray-400">
          Upload event photos and process them using your local GPU.
          New uploads append incremental batches automatically without re-indexing existing filenames.
        </p>
      </div>

      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-6">
        {/* Hidden canvas for image resizing */}
        <canvas ref={canvasRef} className="absolute opacity-0 pointer-events-none" style={{ zIndex: -100, top: 0, left: 0 }} />

        <div className="space-y-6">
          <div className="relative" ref={dropdownRef}>
            <label className="block text-sm font-medium text-gray-400 mb-1">Event ID</label>
            <div className="relative">
              <input
                type="text"
                value={eventId}
                onFocus={() => setIsDropdownOpen(true)}
                onChange={(e) => {
                  setEventId(e.target.value);
                  setIsDropdownOpen(true);
                }}
                placeholder="e.g. EVENT_123"
                className="w-full bg-black border border-zinc-800 rounded-lg px-4 py-2 text-white focus:outline-none focus:border-gold transition-colors pr-10"
                disabled={status === 'processing'}
              />
              <button
                type="button"
                onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-white"
              >
                <ChevronDown className={`w-4 h-4 transition-transform duration-200 ${isDropdownOpen ? 'rotate-180' : ''}`} />
              </button>
            </div>

            {isDropdownOpen && indexedEvents.length > 0 && (
              <motion.div
                initial={{ opacity: 0, y: -5 }}
                animate={{ opacity: 1, y: 0 }}
                className="absolute z-50 w-full mt-2 bg-[#0a0a0a] border border-zinc-800 rounded-xl shadow-2xl overflow-hidden max-h-60 overflow-y-auto"
              >
                <div className="p-1.5">
                  {indexedEvents
                    .filter((ev) => ev.id.toLowerCase().includes(eventId.toLowerCase()))
                    .map((event) => (
                      <button
                        key={event.id}
                        type="button"
                        onClick={() => {
                          setEventId(event.id);
                          setIsDropdownOpen(false);
                        }}
                        className="w-full text-left px-3 py-2.5 rounded-lg hover:bg-zinc-800/50 transition-colors flex flex-col group"
                      >
                        <span className="text-white text-sm font-medium group-hover:text-gold transition-colors">{event.id}</span>
                        <span className="text-xs text-zinc-500">
                          {event.photoCount} photos • {event.totalSizeBytes ? `${(event.totalSizeBytes / (1024 * 1024)).toFixed(2)} MB` : 'Size N/A'}
                          {event.batchCount > 0 ? ` • ${event.batchCount} batch${event.batchCount === 1 ? '' : 'es'}` : ''}
                        </span>
                      </button>
                    ))}
                  {indexedEvents.filter((ev) => ev.id.toLowerCase().includes(eventId.toLowerCase())).length === 0 && (
                    <div className="px-3 py-4 text-center text-zinc-500 text-sm">
                      No matching events found.<br />
                      <span className="text-xs">Type to create a new one.</span>
                    </div>
                  )}
                </div>
              </motion.div>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-400 mb-1">Select Photos</label>
            <div className="relative group cursor-pointer">
              <input
                type="file"
                multiple
                accept="image/*"
                onChange={handleFileChange}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                disabled={status === 'processing'}
              />
              <div className="w-full border-2 border-dashed border-zinc-800 rounded-lg p-8 flex flex-col items-center justify-center bg-black group-hover:border-gold transition-colors">
                <Upload className="w-8 h-8 text-gray-500 mb-3 group-hover:text-gold transition-colors" />
                <p className="text-gray-400 text-sm">
                  {files.length > 0 ? `${files.length} photos selected` : 'Drag and drop or click to select photos'}
                </p>
              </div>
            </div>
          </div>

          {errorMessage && (
            <div className="p-4 bg-red-950/50 border border-red-900 rounded-lg flex items-start">
              <AlertCircle className="w-5 h-5 text-red-500 mt-0.5 mr-3 flex-shrink-0" />
              <p className="text-red-200 text-sm">{errorMessage}</p>
            </div>
          )}

          {status === 'processing' && (
            <div className="p-6 bg-black border border-zinc-800 rounded-lg space-y-4">
              <div className="flex items-center justify-between text-sm">
                <span className="text-gray-400">{progress.currentAction}</span>
                <span className="text-gold font-medium">
                  {progress.current} / {progress.total}
                </span>
              </div>
              <div className="w-full bg-zinc-900 rounded-full h-2 overflow-hidden">
                <motion.div
                  className="h-full bg-gold"
                  initial={{ width: 0 }}
                  animate={{ width: `${progress.total > 0 ? (progress.current / progress.total) * 100 : 0}%` }}
                  transition={{ ease: 'linear' }}
                />
              </div>
              <p className="text-xs text-yellow-500/80 mt-2">
                * Please do not close this tab. Processing is utilizing your local GPU.
              </p>
            </div>
          )}

          {status === 'complete' && completionSummary && (
            <div className="p-6 bg-green-950/30 border border-green-900 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start sm:items-center">
                <CheckCircle2 className="w-6 h-6 text-green-500 mr-4 flex-shrink-0 mt-0.5 sm:mt-0" />
                <div>
                  <h3 className="text-green-500 font-medium">Processing Complete!</h3>
                  <p className="text-green-200/70 text-sm mt-1">
                    Indexed {completionSummary.newlyIndexed} new photo{completionSummary.newlyIndexed === 1 ? '' : 's'}
                    {completionSummary.skipped > 0 ? ` (${completionSummary.skipped} already indexed, skipped)` : ''}
                    {completionSummary.zeroFaceCount > 0 ? ` • ${completionSummary.zeroFaceCount} had no detectable faces` : ''}.
                  </p>
                  {renderNotifyFeedback(completionSummary.eventId) && (
                    <div className="mt-2">{renderNotifyFeedback(completionSummary.eventId)}</div>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleNotifyGuests(completionSummary.eventId)}
                disabled={notifyStates[completionSummary.eventId]?.loading}
                className="px-4 py-2.5 rounded-lg bg-gold text-black font-semibold text-sm hover:bg-yellow-500 transition-colors disabled:opacity-50 flex items-center justify-center gap-2 whitespace-nowrap"
              >
                {notifyStates[completionSummary.eventId]?.loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Notifying...
                  </>
                ) : (
                  <>
                    <Bell className="w-4 h-4" />
                    Notify Guests
                  </>
                )}
              </button>
            </div>
          )}

          <div className="pt-4 flex justify-end">
            <button
              onClick={handleStartProcessing}
              disabled={status === 'processing' || files.length === 0 || !eventId.trim()}
              className="bg-gold text-black px-6 py-2 rounded-lg font-medium hover:bg-yellow-500 transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center"
            >
              {status === 'processing' ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  Processing...
                </>
              ) : (
                'Start Processing'
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Indexed Events List */}
      <div className="mt-8 bg-zinc-900 border border-zinc-800 rounded-xl p-6">
        <h2 className="text-xl font-medium text-white mb-4 flex items-center">
          <Folder className="w-5 h-5 mr-2 text-gold" />
          Indexed AI Events
        </h2>

        {isLoadingEvents ? (
          <div className="flex items-center justify-center py-8 text-gray-500">
            <Loader2 className="w-6 h-6 animate-spin mr-2" />
            Loading events...
          </div>
        ) : indexedEvents.length === 0 ? (
          <div className="text-center py-8 text-gray-500 bg-black rounded-lg border border-zinc-800">
            No events have been indexed yet.
          </div>
        ) : (
          <div className="space-y-3">
            {indexedEvents.map((event) => {
              const notifyState = notifyStates[event.id];
              const evStats = statsByEvent[event.id] || {};
              const scansCount = evStats.scansCount ?? 0;
              const downloadsCount = evStats.downloadsCount ?? 0;
              const leadsCount = evStats.leadsCount ?? 0;
              return (
                <div
                  key={event.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 bg-black border border-zinc-800 rounded-lg hover:border-zinc-700 transition-colors"
                >
                  <div className="flex flex-col">
                    <div className="flex items-center gap-2">
                      <span className="text-white font-medium">{event.id}</span>
                      {event.format === 'manifest' && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-gold/10 text-gold border border-gold/20">
                          {event.batchCount} batch{event.batchCount === 1 ? '' : 'es'}
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-gray-500 mt-1">
                      {event.photoCount} Photos • {event.totalSizeBytes ? `${(event.totalSizeBytes / (1024 * 1024)).toFixed(2)} MB` : 'Size N/A'}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5 mt-2">
                      <span className="text-[11px] px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-gray-300">
                        {scansCount} Scans
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-gray-300">
                        {downloadsCount} Downloads
                      </span>
                      <span className="text-[11px] px-2 py-0.5 rounded-md bg-sky-500/10 border border-sky-500/20 text-sky-300">
                        {leadsCount} Leads
                      </span>
                    </div>
                    {renderNotifyFeedback(event.id) && (
                      <div className="mt-1">{renderNotifyFeedback(event.id)}</div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => navigate(`/admin/crm?eventId=${encodeURIComponent(event.id)}`)}
                      className="px-3 py-1.5 rounded-lg bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/25 text-sky-300 text-xs font-medium transition-all flex items-center gap-1.5"
                      title="View CRM Leads for this Event"
                    >
                      <Users className="w-3.5 h-3.5" />
                      <span>View Leads</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                    <div className="flex items-center mr-1 md:mr-3 border-r border-zinc-800 pr-2 md:pr-3" title="Allow Client 'Show All' Override">
                      <span className="text-gray-400 text-xs mr-2.5 hidden sm:inline font-medium">Show All:</span>
                      <button
                        type="button"
                        onClick={() => toggleShowAll(event.id, event.allowShowAll)}
                        className={`w-9 h-5 rounded-full relative transition-colors duration-300 ${event.allowShowAll ? 'bg-gold' : 'bg-zinc-700'}`}
                      >
                        <motion.div
                          className="w-3.5 h-3.5 bg-white rounded-full absolute top-[3px] shadow-sm"
                          animate={{ left: event.allowShowAll ? 'calc(100% - 14px - 3px)' : '3px' }}
                          transition={{ type: 'spring', stiffness: 500, damping: 30 }}
                        />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleNotifyGuests(event.id)}
                      disabled={notifyState?.loading}
                      className="px-3 py-1.5 rounded-lg bg-gold/15 hover:bg-gold/25 border border-gold/30 text-gold text-xs font-medium transition-all flex items-center gap-1.5 disabled:opacity-50"
                      title="Notify Subscribed Guests"
                    >
                      {notifyState?.loading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Bell className="w-3.5 h-3.5" />
                      )}
                      <span>Notify Guests</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleShareLink(event.id)}
                      className="p-2 text-gray-400 hover:text-white hover:bg-zinc-800 rounded-lg transition-all"
                      title="Share Event Link"
                    >
                      <Share2 className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEventToRename(event.id)}
                      className="p-2 text-gray-400 hover:text-white hover:bg-zinc-800 rounded-lg transition-all"
                      title="Rename Event"
                    >
                      <Edit2 className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setQrEventId(event.id)}
                      className="p-2 text-gray-400 hover:text-white hover:bg-zinc-800 rounded-lg transition-all"
                      title="Generate QR Code"
                    >
                      <QrCode className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEventToDelete(event.id)}
                      className="p-2 text-gray-500 hover:text-red-500 hover:bg-red-500/10 rounded-lg transition-all"
                      title="Delete AI Index and Photos"
                    >
                      <Trash2 className="w-5 h-5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal */}
      {eventToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/80 backdrop-blur-sm">
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            className="bg-[#0c0c0c] border border-red-900/30 rounded-2xl p-6 w-full max-w-md shadow-2xl relative overflow-hidden"
          >
            <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-red-600 to-red-900" />

            <div className="flex items-center gap-4 mb-5">
              <div className="w-12 h-12 rounded-full bg-red-950/50 flex items-center justify-center border border-red-900/50 flex-shrink-0">
                <AlertCircle className="w-6 h-6 text-red-500" />
              </div>
              <div>
                <h3 className="text-xl font-medium text-white">Delete AI Event?</h3>
                <p className="text-red-400 text-sm mt-0.5 font-medium">{eventToDelete}</p>
              </div>
            </div>

            <div className="text-gray-400 text-sm leading-relaxed mb-6">
              This action cannot be undone. This will permanently delete:
              <ul className="list-disc pl-5 mt-2 text-gray-500 space-y-1">
                <li>All uploaded photos for this event</li>
                <li>The facial vector manifest, batches, and legacy index</li>
                <li>All associated metadata</li>
              </ul>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-zinc-800/50">
              <button
                onClick={() => setEventToDelete(null)}
                disabled={isDeleting}
                className="px-4 py-2 rounded-lg text-gray-400 hover:text-white hover:bg-zinc-800 transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={confirmDelete}
                disabled={isDeleting}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium transition-colors flex items-center gap-2 disabled:opacity-50"
              >
                {isDeleting ? (
                  <><Loader2 className="w-4 h-4 animate-spin" /> Deleting...</>
                ) : (
                  <><Trash2 className="w-4 h-4" /> Yes, Delete Everything</>
                )}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* QR Code Modal (VIP Pass Theme) */}
      {qrEventId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/90 backdrop-blur-md">
          <motion.div
            initial={{ opacity: 0, y: 30, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            className="w-full max-w-sm relative flex flex-col items-center"
          >
            {/* The VIP Pass Card */}
            <div ref={vipCardRef} className="w-full bg-gradient-to-b from-[#151515] to-[#0a0a0a] border border-gold/30 rounded-[32px] p-8 pb-10 shadow-[0_20px_80px_rgba(255,215,0,0.15)] relative overflow-hidden">
              <div className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/[0.05] to-transparent pointer-events-none" />

              {/* The QR Container */}
              <div className="relative mx-auto w-fit mt-2 mb-8 z-10">
                <div className="absolute inset-0 bg-gold/20 blur-xl rounded-2xl transform scale-105" />

                <div className="relative bg-white p-4 rounded-2xl">
                  <div className="absolute -top-2 -left-2 w-6 h-6 border-t-2 border-l-2 border-gold rounded-tl-xl pointer-events-none" />
                  <div className="absolute -top-2 -right-2 w-6 h-6 border-t-2 border-r-2 border-gold rounded-tr-xl pointer-events-none" />
                  <div className="absolute -bottom-2 -left-2 w-6 h-6 border-b-2 border-l-2 border-gold rounded-bl-xl pointer-events-none" />
                  <div className="absolute -bottom-2 -right-2 w-6 h-6 border-b-2 border-r-2 border-gold rounded-br-xl pointer-events-none" />

                  <div ref={qrRef} className="w-[240px] h-[240px] flex items-center justify-center overflow-hidden [&>svg]:w-full [&>svg]:h-full" />
                </div>
              </div>

              <div className="text-center relative z-10">
                <h2 className="text-[12px] font-bold text-gold tracking-[0.3em] uppercase mb-4">Scan for Photos</h2>
                <p className="text-[11px] text-zinc-500 mb-4 font-medium tracking-[0.1em] uppercase">Powered by Yogi Studio AI</p>
                <div className="text-sm text-zinc-300 font-medium bg-white/5 py-3 px-5 rounded-xl inline-block border border-white/10 max-w-full">
                  <p className="mb-1">
                    Or visit <span className="text-white font-semibold">yogidigitalstudio.in</span> &rarr; <span className="text-white font-semibold">AI Photo Model</span>
                  </p>
                  <p className="mb-0.5">and enter code:</p>
                  <strong className="text-gold text-lg tracking-wide block whitespace-nowrap">{qrEventId}</strong>
                </div>
              </div>
            </div>

            {/* Buttons (Outside VIP Card so they aren't captured) */}
            <div className="w-full mt-6">
              <button
                onClick={() => setQrEventId(null)}
                className="absolute -top-4 -right-4 w-10 h-10 bg-black/80 hover:bg-black border border-white/10 rounded-full text-zinc-400 hover:text-white transition-colors z-[60] flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex gap-3">
                <button
                  onClick={() => handleDownloadQr(1.5)}
                  disabled={isDownloadingSmall || isDownloadingLarge}
                  className="flex-1 py-3 rounded-xl bg-[#111] hover:bg-[#1a1a1a] disabled:opacity-50 text-white font-medium text-sm transition-all flex items-center justify-center gap-2 border border-zinc-800"
                >
                  {isDownloadingSmall ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />} Small (Web)
                </button>
                <button
                  onClick={() => handleDownloadQr(6)}
                  disabled={isDownloadingSmall || isDownloadingLarge}
                  className="flex-1 py-3 rounded-xl bg-gradient-to-r from-amber-500 via-gold to-amber-500 hover:opacity-90 disabled:opacity-50 text-black font-bold text-sm tracking-wide transition-all shadow-[0_0_20px_rgba(255,215,0,0.3)] flex items-center justify-center gap-2"
                >
                  {isDownloadingLarge ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />} Large (Print)
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}

      {/* Event To Rename Modal */}
      {eventToRename && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-md bg-[#111] border border-zinc-800 rounded-2xl p-6 text-center">
            <AlertCircle className="w-12 h-12 text-yellow-500 mx-auto mb-4" />
            <h3 className="text-xl font-bold text-white mb-2">Rename Event?</h3>
            <p className="text-zinc-400 text-sm mb-4 leading-relaxed">
              <strong>Warning:</strong> Changing the Event Name will permanently break the existing Share Link and QR Code. You will need to generate and share new ones. Do you want to proceed?
            </p>
            <input
              type="text"
              value={newEventId}
              onChange={(e) => setNewEventId(e.target.value)}
              placeholder="Enter new event ID (e.g. reception2025)"
              className="w-full bg-black border border-zinc-800 rounded-lg px-4 py-3 text-white placeholder-zinc-600 focus:border-gold focus:outline-none mb-6 text-center"
            />
            <div className="flex gap-3">
              <button
                onClick={() => { setEventToRename(null); setNewEventId(''); }}
                className="flex-1 py-3 bg-zinc-900 text-white font-medium rounded-lg hover:bg-zinc-800 transition-colors"
                disabled={isRenaming}
              >
                Cancel
              </button>
              <button
                onClick={handleRenameEvent}
                disabled={isRenaming || !newEventId.trim()}
                className="flex-1 py-3 bg-gradient-to-r from-gold to-yellow-600 text-black font-bold rounded-lg hover:opacity-90 transition-opacity flex justify-center items-center gap-2 disabled:opacity-50"
              >
                {isRenaming ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Proceed & Rename'}
              </button>
            </div>
          </div>
        </div>
      )}
    </motion.div>
  );
}
