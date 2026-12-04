import { motion } from 'framer-motion';
import { Folder, ImageIcon, CheckCircle2, AlertCircle } from 'lucide-react';
import { queueCachePhoto, useCachedImageSrc } from '../../lib/clientCache';

const container = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.08 } },
};

const item = {
  hidden: { opacity: 0, y: 16 },
  visible: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 100, damping: 20 } },
};

function FolderCoverImage({ eventId, remoteUrl, alt }) {
  const resolvedSrc = useCachedImageSrc(eventId, remoteUrl);
  return (
    <img
      src={resolvedSrc}
      alt={alt}
      loading="lazy"
      onLoad={() => {
        if (eventId && remoteUrl) queueCachePhoto(eventId, remoteUrl);
      }}
      className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
    />
  );
}

export default function FolderGrid({
  eventId,
  folders,
  onSelectFolder,
  customerProfileImage,
  selectedIds = new Set(),
  rejectedIds = new Set(),
  folderProgress = {},
  folderStates = {},
}) {
  return (
    <div className="mb-12">
      <div className="flex items-center justify-between mb-6">
        <h2 className="font-serif text-2xl text-white font-light">Your Photo Folders</h2>
        <p className="text-silver/40 text-sm">{folders.length} Folders</p>
      </div>

      <motion.div
        variants={container}
        initial="hidden"
        animate="visible"
        className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6"
      >
        {folders.map((folder) => {
          const photos = folder.photos || [];
          const coverPhoto = photos[0];
          const selCount = photos.filter((p) => selectedIds.has(p.id)).length;
          const rejCount = photos.filter((p) => rejectedIds.has(p.id)).length;
          const reviewedCount = selCount + rejCount;
          const fp = folderProgress?.[String(folder.id)];
          const status =
            folderStates?.[String(folder.id)] ||
            (fp?.status === 'saved'
              ? fp.selectedCount !== selCount || fp.rejectedCount !== rejCount
                ? 'unsaved_changes'
                : 'saved'
              : 'not_saved');

          return (
            <motion.button
              key={folder.id}
              variants={item}
              whileHover={{ y: -4 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => onSelectFolder(folder.id)}
              className="text-left group w-full"
            >
              {/* Cover Image */}
              <div className="relative aspect-[4/3] rounded-2xl overflow-hidden mb-3 bg-charcoal/50 border border-white/[0.05] group-hover:border-gold/30 transition-colors">
                {coverPhoto || customerProfileImage ? (
                  <FolderCoverImage
                    eventId={eventId}
                    remoteUrl={folder.coverImage || customerProfileImage || coverPhoto?.url}
                    alt={folder.name}
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center text-silver/20">
                    <ImageIcon className="w-8 h-8 mb-2" />
                    <p className="text-xs">No photos</p>
                  </div>
                )}

                {/* Per-folder status pill */}
                {status === 'saved' ? (
                  <div className="absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/90 text-black text-[10px] font-semibold tracking-wide shadow-lg backdrop-blur-md">
                    <CheckCircle2 className="w-3 h-3" />
                    <span>Saved ✓ · {selCount} selected</span>
                  </div>
                ) : status === 'unsaved_changes' ? (
                  <div className="absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-400/95 text-black text-[10px] font-semibold tracking-wide shadow-lg backdrop-blur-md">
                    <AlertCircle className="w-3 h-3" />
                    <span>Unsaved Changes</span>
                  </div>
                ) : reviewedCount > 0 ? (
                  <div className="absolute top-2.5 right-2.5 z-10 inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/75 border border-gold/40 text-gold text-[10px] font-medium tracking-wide shadow-lg backdrop-blur-md">
                    <span>{reviewedCount} reviewed</span>
                  </div>
                ) : null}

                {/* Overlay gradient */}
                <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />

                {/* Icon indicator */}
                <div className="absolute bottom-3 right-3 w-8 h-8 rounded-full bg-black/40 backdrop-blur-md flex items-center justify-center border border-white/10 opacity-0 group-hover:opacity-100 transition-opacity translate-y-2 group-hover:translate-y-0">
                  <Folder className="w-4 h-4 text-gold" />
                </div>
              </div>

              {/* Folder Details */}
              <h3 className="text-white font-medium text-lg mb-1 group-hover:text-gold transition-colors">{folder.name}</h3>
              <p className="text-silver/50 text-sm flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="inline-flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5" />
                  {photos.length} Photos
                </span>
                {(selCount > 0 || status === 'saved') && (
                  <span className="text-gold/80 text-xs">· {selCount} selected</span>
                )}
                {status === 'unsaved_changes' && (
                  <span className="text-amber-400/90 text-xs">· Edited</span>
                )}
              </p>
            </motion.button>
          );
        })}
      </motion.div>
    </div>
  );
}
