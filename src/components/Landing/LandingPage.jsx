import { useState, useRef, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useLocation } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Hero from './SmoothScrollHero';
import ServicesSection from './ServicesSection';
import CinematicSequence from './CinematicSequence';
import TextMarquee from './TextMarquee';
import Infinitegrid from './InfiniteGrid';
import FilterPills from './FilterPills';
import PortfolioGrid from './PortfolioGrid';
import EAlbum from './EAlbum';
import VideoModal from './VideoModal';
import PublicPhotoLightbox from './PublicPhotoLightbox';
import AboutSection from './AboutSection';
import ContactFooter from './ContactFooter';
import ScrollReveal from '../ui/ScrollReveal';
import VideoPreloader from './VideoPreloader';

// ==========================================
// PLACE YOUR PRELOADER VIDEO URL HERE!
// ==========================================
import preloaderFallback from '../../assets/Loader.mp4';
const PRELOADER_VIDEO_URL = "https://ik.imagekit.io/yogistudio/Loader.mp4";

export default function LandingPage() {
  const location = useLocation();
  const [showPreloader, setShowPreloader] = useState(() => {
    // Only show preloader once per session, and skip blocking deep-linked hash targets
    if (location.hash) {
      try {
        sessionStorage.setItem('preloaderShown', 'true');
      } catch {
        // Ignore storage access errors
      }
      return false;
    }
    return !sessionStorage.getItem('preloaderShown');
  });
  const isPreloaderVisible = showPreloader && !location.hash;
  const [activeCategory, setActiveCategory] = useState('All');
  const [albumOpen, setAlbumOpen] = useState(false);
  const [activeAlbumPhotos, setActiveAlbumPhotos] = useState([]);
  const [activeAlbumMusic, setActiveAlbumMusic] = useState(null);
  const [activeVideoUrl, setActiveVideoUrl] = useState(null);
  
  // Public Photo Lightbox state
  const [photoLightboxOpen, setPhotoLightboxOpen] = useState(false);
  const [photoLightboxIndex, setPhotoLightboxIndex] = useState(0);

  const queryClient = useQueryClient();
  const [randomizedAllItems, setRandomizedAllItems] = useState(() => {
    const cached = queryClient.getQueryData(['portfolio', 'items']);
    if (!Array.isArray(cached) || cached.length === 0) return [];
    return [...cached].sort(() => 0.5 - Math.random()).slice(0, 15);
  });
  const portfolioRef = useRef(null);

  useEffect(() => {
    if (!location.hash || isPreloaderVisible) return;

    const id = location.hash.replace('#', '');
    let rafId = null;
    const timer = setTimeout(() => {
      rafId = requestAnimationFrame(() => {
        const element = document.getElementById(id);
        if (element) {
          element.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    }, 180);

    return () => {
      clearTimeout(timer);
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [location.hash, location.key, location.state, isPreloaderVisible]);

  const { data: portfolioData } = useQuery({
    queryKey: ['portfolio', 'items'],
    queryFn: async () => {
      const res = await fetch(`${import.meta.env.VITE_API_BASE_URL}/public/portfolio`);
      const data = await res.json();
      const items = data.items || [];
      setRandomizedAllItems((prev) => {
        if (prev.length > 0) return prev; // Prevent reshuffling on background refetch
        const shuffled = [...items].sort(() => 0.5 - Math.random());
        return shuffled.slice(0, 15);
      });
      return items;
    },
    staleTime: 1000 * 60 * 10, // 10 minutes cache specifically for landing page
  });

  const portfolioItems = useMemo(() => portfolioData || [], [portfolioData]);

  // Dynamically extract unique event names from portfolio items
  const categories = useMemo(() => {
    const eventNames = new Set(portfolioItems.map(p => p.eventName).filter(Boolean));
    return ['All', ...Array.from(eventNames)];
  }, [portfolioItems]);

  const filteredItems = useMemo(() => {
    if (activeCategory === 'All') return randomizedAllItems;
    return portfolioItems.filter(p => p.eventName === activeCategory);
  }, [portfolioItems, activeCategory, randomizedAllItems]);

  const handleOpenMedia = (media) => {
    if (media.type === 'album') {
      setActiveAlbumPhotos(media.photos);
      setActiveAlbumMusic(media.musicUrl);
      setAlbumOpen(true);
    } else if (media.type === 'video') {
      setActiveVideoUrl(media.url);
    } else if (media.type === 'photo') {
      // Find the index of the clicked photo within the CURRENT filtered items
      const photoItems = filteredItems.filter(i => i.category === 'photo');
      const idx = photoItems.findIndex(p => p.id === media.id);
      if (idx !== -1) {
        setPhotoLightboxIndex(idx);
        setPhotoLightboxOpen(true);
      }
    }
  };

  return (
    <div className={isPreloaderVisible ? "h-screen overflow-hidden bg-black" : ""}>
      <VideoPreloader 
        isVisible={isPreloaderVisible}
        videoUrl={PRELOADER_VIDEO_URL} 
        fallbackUrl={preloaderFallback}
        onComplete={() => {
          sessionStorage.setItem('preloaderShown', 'true');
          setShowPreloader(false);
        }} 
      />

      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: isPreloaderVisible ? 0 : 1 }}
        transition={{ duration: 0.8, ease: "easeInOut" }}
      >
        <Hero />
          <ServicesSection />
          <CinematicSequence />

          <section ref={portfolioRef} id="portfolio" className="px-4 md:px-12 lg:px-20 py-16 md:py-32 max-w-7xl mx-auto">
            <ScrollReveal className="text-center mb-10 md:mb-16">
              <p className="text-gold/80 text-xs tracking-[0.4em] uppercase mb-4">Portfolio</p>
              <h2 className="font-serif text-3xl md:text-5xl font-light text-white">
                Our Finest Work
              </h2>
            </ScrollReveal>

            <ScrollReveal delay={0.2}>
              <FilterPills
                categories={categories}
                activeCategory={activeCategory}
                onFilter={setActiveCategory}
              />
            </ScrollReveal>

            {portfolioItems.length === 0 ? (
              <div className="text-center py-20 text-silver/40">
                <p>Portfolio is currently being curated.</p>
              </div>
            ) : (
              <PortfolioGrid items={filteredItems} onOpenMedia={handleOpenMedia} />
            )}
          </section>

          <TextMarquee />
          <div className="h-[50vh] md:h-[70vh] w-full">
            <Infinitegrid photos={portfolioItems.filter(p => p.category === 'photo')} />
          </div>
          <AboutSection />
          <ContactFooter />

          <AnimatePresence>
            {albumOpen && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.3 }}
              >
                <EAlbum photos={activeAlbumPhotos} musicUrl={activeAlbumMusic} onExit={() => setAlbumOpen(false)} />
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence>
            {activeVideoUrl && (
              <VideoModal url={activeVideoUrl} onClose={() => setActiveVideoUrl(null)} />
            )}
          </AnimatePresence>

          <AnimatePresence>
            {photoLightboxOpen && (
              <PublicPhotoLightbox 
                photos={filteredItems.filter(i => i.category === 'photo')} 
                initialIndex={photoLightboxIndex} 
                onClose={() => setPhotoLightboxOpen(false)} 
              />
            )}
          </AnimatePresence>
        </motion.div>
    </div>
  );
}
