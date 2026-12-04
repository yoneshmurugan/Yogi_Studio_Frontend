import { useState, useEffect, useCallback, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Megaphone,
  Smartphone,
  Clock,
  Send,
  Sparkles,
  Users,
  UserCheck,
  Camera,
  KeyRound,
  Heart,
  Film,
  Frame,
  Image as ImageIcon,
  BellRing,
  CheckCircle2,
  AlertCircle,
  Loader2,
  RefreshCw,
  Compass,
  X,
  History,
  Trash2,
} from 'lucide-react';
import { broadcastAdminPush, getAdminPushHistory } from '../../lib/apiPush';

const AUDIENCE_OPTIONS = [
  {
    id: 'all_devices',
    label: 'All App Users',
    desc: 'Every registered mobile device',
    icon: Users,
  },
  {
    id: 'pending_clients',
    label: 'Pending Selection Clients',
    desc: 'Clients with active/in-progress galleries',
    icon: Clock,
  },
  {
    id: 'specific_client',
    label: 'Specific Client',
    desc: 'Target one client by phone',
    icon: UserCheck,
  },
  {
    id: 'ai_event',
    label: 'Specific AI Event',
    desc: 'Guests subscribed to an AI event ID',
    icon: Camera,
  },
  {
    id: 'direct_token',
    label: 'Direct Test Token',
    desc: 'Single FCM token for device testing',
    icon: KeyRound,
  },
];

const DESTINATION_ROUTES = [
  { value: '/', label: 'Home (/)' },
  { value: '/#portfolio', label: 'Portfolio Showcase (/#portfolio)' },
  { value: '/contact', label: 'Book & Contact (/contact)' },
  { value: '/client', label: 'Client Photo Portal (/client)' },
  { value: '/ai-search', label: 'AI Photo Model (/ai-search)' },
  { value: '/testimonials', label: 'Client Testimonials (/testimonials)' },
];

const TEMPLATE_CATEGORIES = [
  { id: 'en', label: 'English' },
  { id: 'tanglish', label: 'Tamil + English' },
  { id: 'ta', label: 'தமிழ் (Tamil)' },
];

const PROMO_TEMPLATES = [
  // ── English (12) ──────────────────────────────────────────────────────────────
  {
    id: 'wedding-season-offer',
    lang: 'en',
    name: 'Wedding Season Booking',
    category: 'Wedding',
    icon: Heart,
    audience: 'all_devices',
    route: '/contact',
    title: 'Wedding Season Dates Filling Fast',
    body: 'Reserve your upcoming wedding photography & cinematic film dates with Yogi Digital Studio — Capturing Future Memories.',
  },
  {
    id: 'pre-wedding-couple',
    lang: 'en',
    name: 'Pre-Wedding & Outdoor Shoot',
    category: 'Pre-Wedding',
    icon: Sparkles,
    audience: 'all_devices',
    route: '/#portfolio',
    title: 'Golden Hour Pre-Wedding Stories',
    body: 'Create timeless couple portraits at scenic destinations with curated styling & cinematic direction — Capturing Future Memories.',
  },
  {
    id: 'engagement-reception',
    lang: 'en',
    name: 'Engagement, Sangeet & Reception',
    category: 'Celebrations',
    icon: Camera,
    audience: 'all_devices',
    route: '/contact',
    title: 'Complete Celebration Coverage',
    body: 'Book candid, traditional & cinema teams for your engagement, sangeet, and reception events with Yogi Digital Studio.',
  },
  {
    id: 'ceremony-coverage',
    lang: 'en',
    name: 'Puberty & Family Ceremonies',
    category: 'Traditions',
    icon: Sparkles,
    audience: 'all_devices',
    route: '/contact',
    title: 'Preserve Timeless Family Traditions',
    body: 'From naming ceremonies to milestone celebrations, trust Yogi Digital Studio for heartfelt family storytelling — Capturing Future Memories.',
  },
  {
    id: 'maternity-baby',
    lang: 'en',
    name: 'Maternity & Baby Milestones',
    category: 'Milestones',
    icon: Heart,
    audience: 'all_devices',
    route: '/contact',
    title: 'Celebrate New Beginnings',
    body: 'Preserve gentle maternity glows and newborn milestones with intimate studio or home sessions at Yogi Digital Studio.',
  },
  {
    id: 'candid-reels',
    lang: 'en',
    name: 'Candid Photography & Cinema Reels',
    category: 'Cinema',
    icon: Film,
    audience: 'all_devices',
    route: '/#portfolio',
    title: 'Candid Moments & 4K Wedding Reels',
    body: 'Relive every emotion in crisp 4K cinema. Explore our wedding films, highlights, and reels — Capturing Future Memories.',
  },
  {
    id: 'drone-highlights',
    lang: 'en',
    name: 'Aerial Drone & Teaser Films',
    category: 'Aerial & Film',
    icon: Film,
    audience: 'all_devices',
    route: '/#portfolio',
    title: 'Signature Wedding Teasers & Aerial Views',
    body: 'Elevate your celebration film with stabilized gimbal storytelling and sweeping drone visuals crafted by Yogi Digital Studio.',
  },
  {
    id: 'frames-albums',
    lang: 'en',
    name: 'Custom Albums & Wall Frames',
    category: 'Albums & Frames',
    icon: Frame,
    audience: 'all_devices',
    route: '/#portfolio',
    title: 'Handcrafted Albums & Wall Frames',
    body: 'Turn your favourite moments into heirloom Italian lay-flat albums and bespoke framing. Explore our showcase — Capturing Future Memories.',
  },
  {
    id: 'portrait-family',
    lang: 'en',
    name: 'Studio Family & Portrait Sessions',
    category: 'Portraits',
    icon: ImageIcon,
    audience: 'all_devices',
    route: '/contact',
    title: 'Signature Family Studio Portraits',
    body: 'Book a classic family portrait session in our Erode studio with signature lighting and editorial retouching — Capturing Future Memories.',
  },
  {
    id: 'portfolio-showcase',
    lang: 'en',
    name: 'Latest Portfolio & Work Showcase',
    category: 'Showcase',
    icon: Compass,
    audience: 'all_devices',
    route: '/#portfolio',
    title: 'Explore Our Latest Wedding Stories',
    body: 'Discover fresh weddings, couple portraits, and visual stories by Yogi Digital Studio — Capturing Future Memories.',
  },
  {
    id: 'ai-photo-finder',
    lang: 'en',
    name: 'Instant AI Event Photo Finder',
    category: 'AI Gallery',
    icon: Camera,
    audience: 'all_devices',
    route: '/ai-search',
    title: 'Find Your Event Photos in Seconds',
    body: 'Attended a recent celebration covered by Yogi Digital Studio? Scan the event QR or snap a selfie in AI Photo Model to view your shots!',
  },
  {
    id: 'selection-reminder',
    lang: 'en',
    name: 'Friendly Photo Selection Reminder',
    category: 'Selection',
    icon: BellRing,
    audience: 'pending_clients',
    route: '/client',
    title: 'Your Gallery Awaits Selection',
    body: 'Your curated photos are ready in Yogi Studio! Open your gallery to choose your favourites so we can begin album design.',
  },

  // ── Tamil + English Mixed (8) ─────────────────────────────────────────────────
  {
    id: 'wedding-season-tl',
    lang: 'tanglish',
    name: 'Wedding Dates Fast-aa Book Aaguthu',
    category: 'Wedding',
    icon: Heart,
    audience: 'all_devices',
    route: '/contact',
    title: 'Wedding Dates Fast-aa Book Aaguthu!',
    body: 'Unga 2026 wedding photography & 4K cinema film dates-a Yogi Digital Studio kooda book pannunga — Capturing Future Memories.',
  },
  {
    id: 'pre-wedding-tl',
    lang: 'tanglish',
    name: 'Pre-Wedding Outdoor Shoot (Tanglish)',
    category: 'Pre-Wedding',
    icon: Sparkles,
    audience: 'all_devices',
    route: '/#portfolio',
    title: 'Dreamy Pre-Wedding & Couple Shoot',
    body: 'Golden hour-la stylish outdoor couple portraits shoot pannalaama? Yogi Digital Studio team ready — Capturing Future Memories.',
  },
  {
    id: 'frames-albums-tl',
    lang: 'tanglish',
    name: 'Custom Albums & Wall Frames (Tanglish)',
    category: 'Albums & Frames',
    icon: Frame,
    audience: 'all_devices',
    route: '/#portfolio',
    title: 'Premium Albums & Custom Frames',
    body: 'Unga best memories-a classy Italian album-aavum wall frame-aavum maathunga. Namma portfolio paarunga — Capturing Future Memories.',
  },
  {
    id: 'candid-reels-tl',
    lang: 'tanglish',
    name: 'Candid & 4K Wedding Reels (Tanglish)',
    category: 'Cinema',
    icon: Film,
    audience: 'all_devices',
    route: '/#portfolio',
    title: 'Candid Moments & Wedding Reels',
    body: 'Every natural smile & emotion-a cinematic 4K reels-la paarka Yogi Digital Studio reels collection-a check pannunga — Capturing Future Memories.',
  },
  {
    id: 'ceremony-tl',
    lang: 'tanglish',
    name: 'Puberty & Family Functions (Tanglish)',
    category: 'Traditions',
    icon: Sparkles,
    audience: 'all_devices',
    route: '/contact',
    title: 'Puberty, Baby Naming & Family Functions',
    body: 'Veetu vishesham edhuva irundhaalum traditional & candid photography-kku Yogi Digital Studio kooda contact pannunga — Capturing Future Memories.',
  },
  {
    id: 'maternity-baby-tl',
    lang: 'tanglish',
    name: 'Maternity & Baby Shoot (Tanglish)',
    category: 'Milestones',
    icon: Heart,
    audience: 'all_devices',
    route: '/contact',
    title: 'Sweet Maternity & Baby Photoshoot',
    body: 'Cute baby milestones & maternity glow-a safe studio or home setup-la capture pannunga — Yogi Digital Studio.',
  },
  {
    id: 'portrait-family-tl',
    lang: 'tanglish',
    name: 'Family Studio Portrait (Tanglish)',
    category: 'Portraits',
    icon: ImageIcon,
    audience: 'all_devices',
    route: '/contact',
    title: 'Family Studio Portrait Session',
    body: 'Full family-oda oru timeless portrait edukkanuma? Erode Yogi Digital Studio-la session book pannunga — Capturing Future Memories.',
  },
  {
    id: 'ai-photo-finder-tl',
    lang: 'tanglish',
    name: 'AI Event Photo Finder (Tanglish)',
    category: 'AI Gallery',
    icon: Camera,
    audience: 'all_devices',
    route: '/ai-search',
    title: 'Unga Event Photos Instant-aa Paakalam!',
    body: 'Function-la edutha unga photos ellam AI Photo Model-la QR code scan panni illa selfie eduthu seconds-la paakalam!',
  },

  // ── Pure Tamil (8) ────────────────────────────────────────────────────────────
  {
    id: 'wedding-season-ta',
    lang: 'ta',
    name: 'திருமண புகைப்பட முன்பதிவு',
    category: 'Wedding',
    icon: Heart,
    audience: 'all_devices',
    route: '/contact',
    title: 'திருமண நாட்கள் விரைவாக முன்பதிவு!',
    body: 'உங்கள் திருமண புகைப்படம் மற்றும் 4K சினிமா படப்பிடிப்பிற்கு யோகி டிஜிட்டல் ஸ்டுடியோவை இன்றே முன்பதிவு செய்யுங்கள் — Capturing Future Memories.',
  },
  {
    id: 'pre-wedding-ta',
    lang: 'ta',
    name: 'ப்ரீ-வெட்டிங் போட்டோஷூட்',
    category: 'Pre-Wedding',
    icon: Sparkles,
    audience: 'all_devices',
    route: '/#portfolio',
    title: 'அழகிய ப்ரீ-வெட்டிங் போட்டோஷூட்',
    body: 'இயற்கை எழில் கொஞ்சும் இடங்களில் காலத்தால் அழியாத ஜோடி புகைப்படங்கள் — யோகி டிஜிட்டல் ஸ்டுடியோ, Capturing Future Memories.',
  },
  {
    id: 'frames-albums-ta',
    lang: 'ta',
    name: 'பிரத்யேக ஆல்பம் & சுவர் பிரேம்கள்',
    category: 'Albums & Frames',
    icon: Frame,
    audience: 'all_devices',
    route: '/#portfolio',
    title: 'பிரத்யேக ஆல்பம் & சுவர் பிரேம்கள்',
    body: 'உங்கள் இனிய நினைவுகளை உயர்தர இத்தாலியன் ஆல்பம் மற்றும் பிரேம்களாக மாற்றுங்கள். எங்கள் போர்ட்ஃபோலியோவைப் பாருங்கள்!',
  },
  {
    id: 'candid-reels-ta',
    lang: 'ta',
    name: 'கேன்டிட் & சினிமா ரீல்ஸ்',
    category: 'Cinema',
    icon: Film,
    audience: 'all_devices',
    route: '/#portfolio',
    title: 'கேன்டிட் புகைப்படம் & சினிமா ரீல்ஸ்',
    body: 'உணர்வுபூர்வமான தருணங்களை 4K தரத்தில் சினிமா ரீல்ஸ்களாகப் பாதுகாத்திடுங்கள் — யோகி டிஜிட்டல் ஸ்டுடியோ, Capturing Future Memories.',
  },
  {
    id: 'maternity-baby-ta',
    lang: 'ta',
    name: 'சீமந்தம் & குழந்தை போட்டோஷூட்',
    category: 'Milestones',
    icon: Heart,
    audience: 'all_devices',
    route: '/contact',
    title: 'சீமந்தம் & குழந்தை போட்டோஷூட்',
    body: 'மழலைச் சிரிப்பும் தாய்மைப் பொலிவும் அழகிய நினைவுகளாக மாற யோகி டிஜிட்டல் ஸ்டுடியோவுடன் இணையுங்கள்.',
  },
  {
    id: 'ceremony-ta',
    lang: 'ta',
    name: 'பாரம்பரிய குடும்ப விழா படப்பிடிப்பு',
    category: 'Traditions',
    icon: Sparkles,
    audience: 'all_devices',
    route: '/contact',
    title: 'பாரம்பரிய குடும்ப விழா படப்பிடிப்பு',
    body: 'மஞ்சள் நீராட்டு, பெயர் சூட்டு விழா மற்றும் நிச்சயதார்த்த நிகழ்வுகளை அழகுறப் பதிவு செய்ய இன்றே தொடர்பு கொள்ளுங்கள் — Capturing Future Memories.',
  },
  {
    id: 'portrait-family-ta',
    lang: 'ta',
    name: 'குடும்ப ஸ்டுடியோ போர்ட்ரெய்ட்',
    category: 'Portraits',
    icon: ImageIcon,
    audience: 'all_devices',
    route: '/contact',
    title: 'குடும்ப ஸ்டுடியோ புகைப்பட அமர்வு',
    body: 'உங்கள் குடும்பத்தின் ஒற்றுமையையும் மகிழ்ச்சியையும் ஈரோடு யோகி டிஜிட்டல் ஸ்டுடியோவில் அழகான போர்ட்ரெய்ட்டாகப் பதிவு செய்யுங்கள்.',
  },
  {
    id: 'selection-reminder-ta',
    lang: 'ta',
    name: 'புகைப்படத் தேர்வு நினைவூட்டல்',
    category: 'Selection',
    icon: BellRing,
    audience: 'pending_clients',
    route: '/client',
    title: 'உங்கள் புகைப்படங்கள் காத்திருக்கின்றன',
    body: 'உங்கள் விழாவின் புகைப்படங்கள் செயலியில் தயாராக உள்ளன. உங்களுக்குப் பிடித்த படங்களைத் தேர்வு செய்து ஆல்பம் வடிவமைப்பைத் தொடங்குங்கள்.',
  },
];

const AUDIENCE_BADGES = {
  all_devices: {
    label: 'All App Users',
    cls: 'bg-gold/15 text-gold border-gold/30',
  },
  pending_clients: {
    label: 'Pending Selection',
    cls: 'bg-amber-400/15 text-amber-300 border-amber-400/30',
  },
  specific_client: {
    label: 'Specific Client',
    cls: 'bg-blue-400/15 text-blue-300 border-blue-400/30',
  },
  ai_event: {
    label: 'AI Event',
    cls: 'bg-purple-400/15 text-purple-300 border-purple-400/30',
  },
  direct_token: {
    label: 'Test Token',
    cls: 'bg-white/10 text-silver border-white/20',
  },
  user_reminder: {
    label: 'User Reminder',
    cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  selection_reminder: {
    label: 'Selection Reminder',
    cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
};

function formatCampaignTime(item) {
  const rawIso = item?.createdAt || item?.sentAt || item?.timestamp;
  let parsed = rawIso ? new Date(rawIso) : null;
  if ((!parsed || Number.isNaN(parsed.getTime())) && typeof item?.SK === 'string' && item.SK.startsWith('HIST#')) {
    const parts = item.SK.split('#');
    if (parts[1]) {
      parsed = new Date(parts[1]);
    }
  }
  if (!parsed || Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function getAudienceBadge(audience) {
  return (
    AUDIENCE_BADGES[audience] || {
      label: audience ? String(audience).replace(/_/g, ' ') : 'Campaign',
      cls: 'bg-white/10 text-silver/80 border-white/15',
    }
  );
}

export default function NotificationManager({ users = [], events = [] }) {
  const [audience, setAudience] = useState('all_devices');
  const [selectedClientPhone, setSelectedClientPhone] = useState('');
  const [aiEventId, setAiEventId] = useState('');
  const [directToken, setDirectToken] = useState('');
  const [route, setRoute] = useState('/');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [activeTemplateId, setActiveTemplateId] = useState('');
  const [templateCategory, setTemplateCategory] = useState('en');

  const visibleTemplates = useMemo(
    () => PROMO_TEMPLATES.filter((tpl) => tpl.lang === templateCategory),
    [templateCategory]
  );

  const [history, setHistory] = useState([]);
  const [stats, setStats] = useState({ totalRegisteredDevices: null, pendingClientsCount: null });
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [historyError, setHistoryError] = useState('');

  const [isSending, setIsSending] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deliveryReport, setDeliveryReport] = useState(null);

  const localPendingClientsCount = useMemo(() => {
    const pendingPhones = new Set();
    events.forEach((ev) => {
      if ((ev.status === 'active' || ev.status === 'selection_in_progress') && ev.customerPhone) {
        pendingPhones.add(ev.customerPhone);
      }
    });
    return pendingPhones.size;
  }, [events]);

  const sortedUsers = useMemo(
    () =>
      [...users].sort((a, b) =>
        String(a.name || a.phone || '').localeCompare(String(b.name || b.phone || ''))
      ),
    [users]
  );

  const selectedClient = useMemo(
    () => users.find((u) => u.phone === selectedClientPhone) || null,
    [users, selectedClientPhone]
  );

  const fetchHistory = useCallback(async () => {
    setHistoryError('');
    try {
      const data = await getAdminPushHistory();
      setHistory(Array.isArray(data?.history) ? data.history : []);
      if (data?.stats && typeof data.stats === 'object') {
        setStats({
          totalRegisteredDevices: data.stats.totalRegisteredDevices ?? 0,
          pendingClientsCount: data.stats.pendingClientsCount ?? localPendingClientsCount,
        });
      }
    } catch (err) {
      setHistoryError(err.message || 'Unable to load notification history.');
    } finally {
      setLoadingHistory(false);
    }
  }, [localPendingClientsCount]);

  useEffect(() => {
    let active = true;
    const init = async () => {
      await Promise.resolve();
      if (!active) return;
      await fetchHistory();
    };
    init();
    return () => {
      active = false;
    };
  }, [fetchHistory]);

  const handleApplyTemplate = (tpl) => {
    setActiveTemplateId(tpl.id);
    setTitle(tpl.title);
    setBody(tpl.body);
    setRoute(tpl.route || '/');
    if (tpl.audience) {
      setAudience(tpl.audience);
    }
    setDeliveryReport(null);
  };

  const handleResetComposer = () => {
    setActiveTemplateId('');
    setTitle('');
    setBody('');
    setRoute('/');
    setDeliveryReport(null);
  };

  const targetValidationError = useMemo(() => {
    if (!title.trim()) return 'Notification title is required.';
    if (!body.trim()) return 'Notification message is required.';
    if (audience === 'specific_client' && !selectedClientPhone.trim()) {
      return 'Select a client to receive this notification.';
    }
    if (audience === 'ai_event' && !aiEventId.trim()) {
      return 'Enter an AI Event ID.';
    }
    if (audience === 'direct_token' && !directToken.trim()) {
      return 'Paste a device FCM token to send a test push.';
    }
    return '';
  }, [title, body, audience, selectedClientPhone, aiEventId, directToken]);

  const resolvePayload = () => {
    let targetId;
    let deviceToken;
    if (audience === 'specific_client') {
      targetId = selectedClientPhone.trim();
    } else if (audience === 'ai_event') {
      targetId = aiEventId.trim();
    } else if (audience === 'direct_token') {
      deviceToken = directToken.trim();
      targetId = directToken.trim();
    }

    return {
      audience,
      targetId,
      deviceToken,
      title: title.trim(),
      body: body.trim(),
      route,
      templateId: activeTemplateId || undefined,
    };
  };

  const executeBroadcast = async () => {
    if (isSending || targetValidationError) return;
    setIsSending(true);
    setDeliveryReport(null);

    try {
      const res = await broadcastAdminPush(resolvePayload());
      setDeliveryReport({
        ok: true,
        audience: res?.audience || audience,
        registeredDevices: res?.registeredDevices ?? 0,
        sentCount: res?.sentCount ?? 0,
        failedCount: res?.failedCount ?? 0,
        cleanedCount: res?.cleanedCount ?? 0,
        errors: Array.isArray(res?.errors) ? res.errors : [],
        message: res?.message || '',
      });
      setConfirmOpen(false);
      await fetchHistory();
    } catch (err) {
      setDeliveryReport({
        ok: false,
        error: err.message || 'Failed to send push notification.',
        errors: [],
      });
      setConfirmOpen(false);
    } finally {
      setIsSending(false);
    }
  };

  const handleSubmitComposer = (e) => {
    e.preventDefault();
    if (targetValidationError || isSending) return;
    if (audience === 'direct_token') {
      executeBroadcast();
    } else {
      setConfirmOpen(true);
    }
  };

  const totalDevicesDisplay = stats.totalRegisteredDevices ?? 0;
  const pendingClientsDisplay = stats.pendingClientsCount ?? localPendingClientsCount;
  const selectedRouteMeta =
    DESTINATION_ROUTES.find((r) => r.value === route) || DESTINATION_ROUTES[0];
  const selectedAudienceMeta =
    AUDIENCE_OPTIONS.find((a) => a.id === audience) || AUDIENCE_OPTIONS[0];

  const audienceSummaryText = useMemo(() => {
    if (audience === 'all_devices') {
      return `All App Users (${totalDevicesDisplay} registered device${totalDevicesDisplay === 1 ? '' : 's'})`;
    }
    if (audience === 'pending_clients') {
      return `Pending Selection Clients (${pendingClientsDisplay} client${pendingClientsDisplay === 1 ? '' : 's'})`;
    }
    if (audience === 'specific_client') {
      return selectedClient
        ? `${selectedClient.name} (${selectedClient.phone})`
        : selectedClientPhone;
    }
    if (audience === 'ai_event') {
      return `AI Event: ${aiEventId.trim()}`;
    }
    return 'Direct Test Token';
  }, [audience, totalDevicesDisplay, pendingClientsDisplay, selectedClient, selectedClientPhone, aiEventId]);

  const inputCls =
    'w-full bg-black/50 border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-white placeholder:text-silver/30 focus:outline-none focus:border-gold/40 transition-colors [color-scheme:dark]';

  return (
    <div className="max-w-7xl mx-auto space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-gold/70 text-[10px] tracking-[0.35em] uppercase mb-1">Mobile Campaigns</p>
          <h2 className="font-serif text-2xl sm:text-3xl text-white font-light">
            Push Notification Manager
          </h2>
          <p className="text-silver/45 text-sm mt-1">
            Send promotional offers, studio updates, selection reminders, and device test pushes.
          </p>
        </div>
        <button
          type="button"
          onClick={fetchHistory}
          disabled={loadingHistory}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-xs text-silver hover:text-white transition-colors self-start sm:self-auto cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? 'animate-spin' : ''}`} />
          Refresh Stats & History
        </button>
      </div>

      {/* Top Live Stats Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="glass rounded-2xl p-5 border border-gold/20 relative overflow-hidden"
        >
          <div className="inline-flex p-2.5 rounded-xl bg-gold/10 mb-3">
            <Smartphone className="w-5 h-5 text-gold" />
          </div>
          <p className="text-2xl sm:text-3xl font-serif text-white font-light">
            {loadingHistory && stats.totalRegisteredDevices === null ? '—' : totalDevicesDisplay}
          </p>
          <p className="text-silver/70 text-sm">Registered Mobile Devices</p>
          <p className="text-silver/40 text-xs mt-1">Active iOS & Android FCM tokens</p>
          <div className="absolute -right-6 -bottom-6 w-20 h-20 rounded-full bg-gold/10 blur-2xl opacity-50" />
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.06 }}
          className="glass rounded-2xl p-5 border border-amber-400/20 relative overflow-hidden"
        >
          <div className="inline-flex p-2.5 rounded-xl bg-amber-400/10 mb-3">
            <Clock className="w-5 h-5 text-amber-400" />
          </div>
          <p className="text-2xl sm:text-3xl font-serif text-white font-light">
            {pendingClientsDisplay}
          </p>
          <p className="text-silver/70 text-sm">Pending Selection Clients</p>
          <p className="text-silver/40 text-xs mt-1">Clients with active or in-progress galleries</p>
          <div className="absolute -right-6 -bottom-6 w-20 h-20 rounded-full bg-amber-400/10 blur-2xl opacity-50" />
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.12 }}
          className="glass rounded-2xl p-5 border border-emerald-400/20 relative overflow-hidden"
        >
          <div className="inline-flex p-2.5 rounded-xl bg-emerald-400/10 mb-3">
            <Megaphone className="w-5 h-5 text-emerald-400" />
          </div>
          <p className="text-2xl sm:text-3xl font-serif text-white font-light">
            {loadingHistory ? '—' : history.length}
          </p>
          <p className="text-silver/70 text-sm">Recent Campaigns</p>
          <p className="text-silver/40 text-xs mt-1">Broadcasts & reminders logged</p>
          <div className="absolute -right-6 -bottom-6 w-20 h-20 rounded-full bg-emerald-400/10 blur-2xl opacity-50" />
        </motion.div>
      </div>

      {/* Predefined Photography Promotional Templates across 3 Language Categories */}
      <section className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-3">
          <div>
            <p className="text-gold/70 text-[10px] tracking-[0.35em] uppercase mb-0.5">Quick Start</p>
            <h3 className="font-serif text-xl text-white font-light">
              Photography Promotional Templates
            </h3>
            <p className="text-silver/45 text-xs mt-0.5">
              Choose a language category and click any card to prefill title, message, target audience, and destination.
            </p>
          </div>

          {/* 3 Template Language Categories */}
          <div className="inline-flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-white/[0.03] border border-white/[0.06] self-start md:self-auto">
            {TEMPLATE_CATEGORIES.map((cat) => {
              const count = PROMO_TEMPLATES.filter((t) => t.lang === cat.id).length;
              const isActive = templateCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setTemplateCategory(cat.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-1.5 ${
                    isActive
                      ? 'bg-gold/15 text-gold border border-gold/30 shadow-sm'
                      : 'text-silver/55 hover:text-white border border-transparent'
                  }`}
                >
                  <span>{cat.label}</span>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full ${isActive ? 'bg-gold/20 text-gold' : 'bg-white/[0.06] text-silver/45'}`}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {visibleTemplates.map((tpl) => {
            const Icon = tpl.icon;
            const isSelected = activeTemplateId === tpl.id;
            const audBadge = getAudienceBadge(tpl.audience);
            return (
              <motion.button
                key={tpl.id}
                type="button"
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.99 }}
                onClick={() => handleApplyTemplate(tpl)}
                className={`glass rounded-2xl p-4 text-left border transition-all cursor-pointer flex flex-col justify-between gap-3 ${
                  isSelected
                    ? 'border-gold/60 bg-gold/[0.08] ring-1 ring-gold/30'
                    : 'border-white/[0.06] hover:border-gold/30 hover:bg-white/[0.03]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-2.5">
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wider bg-gold/10 text-gold border border-gold/20">
                      <Icon className="w-3 h-3" />
                      {tpl.category}
                    </span>
                    <span className={`px-2 py-0.5 rounded-full text-[9px] border ${audBadge.cls}`}>
                      {audBadge.label}
                    </span>
                  </div>
                  <p className="text-white text-sm font-medium leading-snug mb-1.5">
                    {tpl.name}
                  </p>
                  <p className="text-silver/50 text-xs line-clamp-2 leading-relaxed">
                    {tpl.body}
                  </p>
                </div>
                <div className="flex items-center justify-between text-[10px] text-silver/40 pt-2 border-t border-white/[0.05]">
                  <span className="truncate font-mono text-gold/70">{tpl.route}</span>
                  <span className="text-gold/80 font-medium">Use →</span>
                </div>
              </motion.button>
            );
          })}
        </div>
      </section>

      {/* Composer Form + Live Mobile Preview */}
      <section className="grid grid-cols-1 lg:grid-cols-[1.45fr_1fr] gap-6 items-start">
        <form
          onSubmit={handleSubmitComposer}
          className="glass rounded-2xl p-5 sm:p-6 border border-white/[0.07] space-y-5"
        >
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/[0.06]">
            <div>
              <p className="text-gold/70 text-[10px] tracking-[0.35em] uppercase mb-0.5">Composer</p>
              <h3 className="font-serif text-xl text-white font-light">Craft Push Notification</h3>
            </div>
            {(title || body || activeTemplateId) && (
              <button
                type="button"
                onClick={handleResetComposer}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs text-silver/50 hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear
              </button>
            )}
          </div>

          {/* Audience Selector */}
          <div>
            <label className="block text-silver/50 text-[10px] tracking-[0.25em] uppercase mb-2.5">
              Target Audience
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
              {AUDIENCE_OPTIONS.map((opt) => {
                const OptIcon = opt.icon;
                const active = audience === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setAudience(opt.id);
                      setDeliveryReport(null);
                    }}
                    className={`flex items-start gap-2.5 p-3 rounded-xl border text-left transition-all cursor-pointer ${
                      active
                        ? 'bg-gold/12 border-gold/45 text-white'
                        : 'bg-black/30 border-white/[0.07] text-silver/60 hover:border-white/20 hover:text-white'
                    }`}
                  >
                    <OptIcon className={`w-4 h-4 mt-0.5 flex-shrink-0 ${active ? 'text-gold' : 'text-silver/40'}`} />
                    <div className="min-w-0">
                      <p className="text-xs font-medium leading-tight">{opt.label}</p>
                      <p className="text-[10px] text-silver/40 mt-0.5 leading-snug">{opt.desc}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Conditional Target Input */}
          {audience === 'specific_client' && (
            <div>
              <label className="block text-silver/50 text-[10px] tracking-[0.25em] uppercase mb-2">
                Select Client
              </label>
              <select
                value={selectedClientPhone}
                onChange={(e) => setSelectedClientPhone(e.target.value)}
                className={inputCls}
              >
                <option value="">Choose a client…</option>
                {sortedUsers.map((u) => (
                  <option key={u.id || u.phone} value={u.phone}>
                    {u.name} — {u.phone}
                  </option>
                ))}
              </select>
            </div>
          )}

          {audience === 'ai_event' && (
            <div>
              <label className="block text-silver/50 text-[10px] tracking-[0.25em] uppercase mb-2">
                AI Event ID
              </label>
              <input
                type="text"
                value={aiEventId}
                onChange={(e) => setAiEventId(e.target.value)}
                placeholder="Enter AI Event ID (e.g. WED-2026)"
                className={inputCls}
              />
            </div>
          )}

          {audience === 'direct_token' && (
            <div>
              <label className="block text-silver/50 text-[10px] tracking-[0.25em] uppercase mb-2">
                Device FCM Token
              </label>
              <input
                type="text"
                value={directToken}
                onChange={(e) => setDirectToken(e.target.value)}
                placeholder="Paste a single FCM registration token for testing…"
                className={`${inputCls} font-mono text-xs`}
              />
              <p className="text-[11px] text-silver/40 mt-1.5">
                Single-token tests send immediately without an extra confirmation prompt.
              </p>
            </div>
          )}

          {/* Destination Screen Selector */}
          <div>
            <label className="block text-silver/50 text-[10px] tracking-[0.25em] uppercase mb-2">
              Tap Destination Screen
            </label>
            <div className="relative">
              <Compass className="w-4 h-4 text-gold/60 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                value={route}
                onChange={(e) => setRoute(e.target.value)}
                className={`${inputCls} pl-10`}
              >
                {DESTINATION_ROUTES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Title */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-silver/50 text-[10px] tracking-[0.25em] uppercase">
                Notification Title
              </label>
              <span className="text-[10px] text-silver/40">{title.length} / 80</span>
            </div>
            <input
              type="text"
              maxLength={80}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Wedding Season Dates Filling Fast"
              className={inputCls}
            />
          </div>

          {/* Message */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-silver/50 text-[10px] tracking-[0.25em] uppercase">
                Message
              </label>
              <span className="text-[10px] text-silver/40">{body.length} / 240</span>
            </div>
            <textarea
              rows={4}
              maxLength={240}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write a concise, engaging message for your clients…"
              className={`${inputCls} resize-none`}
            />
          </div>

          {/* Submit */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <p className="text-xs text-silver/45">
              Target: <span className="text-white/80 font-medium">{audienceSummaryText}</span>
            </p>
            <button
              type="submit"
              disabled={Boolean(targetValidationError) || isSending}
              className="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl gold-gradient text-black font-semibold text-sm hover:shadow-[0_0_24px_rgba(212,175,55,0.3)] transition-all disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
            >
              {isSending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Sending…
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  {audience === 'direct_token' ? 'Send Test Push' : 'Send Notification'}
                </>
              )}
            </button>
          </div>

          {/* Live Delivery Report */}
          <AnimatePresence>
            {deliveryReport && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                className={`rounded-xl px-4 py-3.5 text-xs border flex items-start justify-between gap-3 ${
                  deliveryReport.ok
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    : 'bg-red-500/10 border-red-500/30 text-red-300'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  {deliveryReport.ok ? (
                    <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-1 min-w-0">
                    {deliveryReport.ok ? (
                      <>
                        <p className="font-semibold text-white">
                          Sent: {deliveryReport.sentCount} | Failed: {deliveryReport.failedCount} | Cleaned: {deliveryReport.cleanedCount}
                        </p>
                        <p className="text-emerald-200/80">
                          Target devices: {deliveryReport.registeredDevices}
                          {deliveryReport.message ? ` · ${deliveryReport.message}` : ''}
                        </p>
                      </>
                    ) : (
                      <p className="font-medium">{deliveryReport.error}</p>
                    )}

                    {Array.isArray(deliveryReport.errors) && deliveryReport.errors.length > 0 && (
                      <div className="mt-1.5 rounded-lg bg-black/40 border border-amber-400/20 px-2.5 py-2 text-amber-300 font-mono text-[11px] break-all">
                        Errors: {deliveryReport.errors.join(' | ')}
                      </div>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDeliveryReport(null)}
                  className="p-1 text-silver/50 hover:text-white flex-shrink-0 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </form>

        {/* Live Mobile Notification Preview Card */}
        <div className="glass rounded-2xl p-5 sm:p-6 border border-gold/20 bg-gradient-to-b from-gold/[0.04] to-transparent space-y-5 lg:sticky lg:top-24">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-gold/70 text-[10px] tracking-[0.35em] uppercase mb-0.5">Preview</p>
              <h3 className="font-serif text-xl text-white font-light">Mobile Lock Screen</h3>
            </div>
            <Smartphone className="w-5 h-5 text-gold/70" />
          </div>

          <div className="rounded-[1.75rem] bg-[#070707] border border-white/10 p-4 shadow-2xl space-y-4">
            {/* Fake status bar */}
            <div className="flex items-center justify-between px-2 text-[10px] text-silver/50 font-mono">
              <span>9:41</span>
              <span className="w-16 h-3.5 rounded-full bg-black border border-white/10" />
              <span>5G</span>
            </div>

            {/* Notification Banner */}
            <div className="rounded-2xl bg-[#161618]/95 border border-white/10 p-3.5 shadow-lg space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <div className="w-5 h-5 rounded-md gold-gradient flex items-center justify-center text-black">
                    <Camera className="w-3 h-3" />
                  </div>
                  <span className="text-[10px] tracking-[0.18em] uppercase font-semibold text-silver/70">
                    Yogi Studio
                  </span>
                </div>
                <span className="text-[10px] text-silver/40">now</span>
              </div>

              <div className="space-y-1">
                <p className="text-white text-sm font-semibold leading-snug break-words">
                  {title.trim() || 'Notification Title'}
                </p>
                <p className="text-silver/75 text-xs leading-relaxed break-words">
                  {body.trim() || 'Your promotional message or client reminder preview will appear here.'}
                </p>
              </div>
            </div>

            {/* Routing summary */}
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3 space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-silver/45">Audience</span>
                <span className="text-white font-medium truncate">{selectedAudienceMeta.label}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-silver/45">Tap Opens</span>
                <span className="text-gold font-mono truncate">{selectedRouteMeta.value}</span>
              </div>
              {activeTemplateId && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-silver/45">Template</span>
                  <span className="text-emerald-300 truncate">{activeTemplateId}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Sent History Table */}
      <section className="glass rounded-2xl border border-white/[0.06] overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.06] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-white/[0.05] border border-white/10">
              <History className="w-4 h-4 text-gold" />
            </div>
            <div>
              <h3 className="font-serif text-lg text-white font-light">Sent History</h3>
              <p className="text-silver/40 text-xs">Recent broadcasts and selection reminders</p>
            </div>
          </div>
          {historyError && (
            <span className="text-xs text-red-300 flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5" />
              {historyError}
            </span>
          )}
        </div>

        {loadingHistory ? (
          <div className="py-12 flex items-center justify-center gap-2 text-silver/50 text-sm">
            <Loader2 className="w-4 h-4 animate-spin text-gold" />
            Loading campaign history…
          </div>
        ) : history.length === 0 ? (
          <div className="py-12 px-4 text-center">
            <Megaphone className="w-8 h-8 text-silver/20 mx-auto mb-2.5" />
            <p className="text-silver/50 text-sm">No push campaigns sent yet.</p>
            <p className="text-silver/30 text-xs mt-1">
              Choose a template above or compose a message to launch your first campaign.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.06] text-[10px] uppercase tracking-[0.2em] text-silver/45 bg-white/[0.02]">
                  <th className="py-3 px-4 font-medium whitespace-nowrap">Timestamp</th>
                  <th className="py-3 px-4 font-medium whitespace-nowrap">Audience</th>
                  <th className="py-3 px-4 font-medium">Title & Message</th>
                  <th className="py-3 px-4 font-medium whitespace-nowrap">Delivery</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-xs">
                {history.map((item, idx) => {
                  const badge = getAudienceBadge(item.audience);
                  const sent = item.sentCount ?? item.sent ?? 0;
                  const failed = item.failedCount ?? item.failed ?? 0;
                  const cleaned = item.cleanedCount ?? item.cleaned ?? 0;
                  const devices = item.registeredDevices ?? item.totalDevices;

                  return (
                    <tr
                      key={item.id || item.SK || `${item.createdAt || idx}`}
                      className="hover:bg-white/[0.02] transition-colors align-top"
                    >
                      <td className="py-3.5 px-4 text-silver/60 whitespace-nowrap">
                        {formatCampaignTime(item)}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] border ${badge.cls}`}>
                          {badge.label}
                        </span>
                        {item.targetId && (
                          <p className="text-[10px] text-silver/40 font-mono mt-1 max-w-[140px] truncate" title={item.targetId}>
                            {item.targetId}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 min-w-[240px] max-w-md">
                        <p className="text-white font-medium truncate" title={item.title}>
                          {item.title || '—'}
                        </p>
                        <p className="text-silver/55 mt-0.5 line-clamp-2" title={item.body}>
                          {item.body || '—'}
                        </p>
                        {item.route && (
                          <span className="inline-block mt-1 text-[10px] font-mono text-gold/70 bg-gold/5 border border-gold/15 px-1.5 py-0.5 rounded">
                            {item.route}
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/25 text-[10px] font-medium">
                            Sent: {sent}
                          </span>
                          {failed > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-red-500/15 text-red-300 border border-red-500/25 text-[10px] font-medium">
                              Failed: {failed}
                            </span>
                          )}
                          {cleaned > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-400/15 text-amber-300 border border-amber-400/25 text-[10px] font-medium">
                              Cleaned: {cleaned}
                            </span>
                          )}
                          {typeof devices === 'number' && (
                            <span className="text-[10px] text-silver/40">
                              / {devices} dev
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 1-Click Broadcast Confirmation Modal */}
      <AnimatePresence>
        {confirmOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-4"
          >
            <div
              className="absolute inset-0 bg-black/75 backdrop-blur-md"
              onClick={() => !isSending && setConfirmOpen(false)}
            />
            <motion.div
              initial={{ scale: 0.94, y: 16 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 10 }}
              className="relative w-full max-w-md glass-strong rounded-3xl p-6 sm:p-7 border border-gold/30 shadow-2xl space-y-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-gold/15 border border-gold/30 flex items-center justify-center">
                    <Megaphone className="w-5 h-5 text-gold" />
                  </div>
                  <div>
                    <h3 className="font-serif text-xl text-white font-light">Confirm Broadcast</h3>
                    <p className="text-silver/50 text-xs">Review recipients before sending live push</p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => setConfirmOpen(false)}
                  className="p-1.5 rounded-lg text-silver/40 hover:text-white hover:bg-white/5 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="rounded-2xl bg-black/50 border border-white/10 p-4 space-y-2.5 text-xs">
                <div>
                  <span className="text-silver/45 uppercase tracking-wider text-[10px]">Audience</span>
                  <p className="text-gold font-medium mt-0.5">{audienceSummaryText}</p>
                </div>
                <div className="pt-2 border-t border-white/[0.06]">
                  <span className="text-silver/45 uppercase tracking-wider text-[10px]">Message Preview</span>
                  <p className="text-white font-semibold text-sm mt-0.5">{title.trim()}</p>
                  <p className="text-silver/70 mt-1 leading-relaxed">{body.trim()}</p>
                </div>
                <div className="pt-2 border-t border-white/[0.06] flex items-center justify-between">
                  <span className="text-silver/45">Tap Destination</span>
                  <span className="text-gold font-mono">{route}</span>
                </div>
              </div>

              <div className="flex gap-3">
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => setConfirmOpen(false)}
                  className="flex-1 py-3 rounded-xl border border-white/10 text-silver/70 text-sm hover:text-white hover:bg-white/5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSending}
                  onClick={executeBroadcast}
                  className="flex-1 py-3 rounded-xl gold-gradient text-black font-semibold text-sm flex items-center justify-center gap-2 hover:shadow-[0_0_20px_rgba(212,175,55,0.3)] transition-all cursor-pointer disabled:opacity-60"
                >
                  {isSending ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Sending…
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      Send Now
                    </>
                  )}
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
