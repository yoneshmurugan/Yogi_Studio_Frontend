import { useState, useEffect, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Search, Users, Flame, Sparkles, CheckCircle2, Briefcase,
  Download, FileSpreadsheet, MessageCircle, Trash2, UserPlus,
  ExternalLink, RefreshCw, X, Save, Phone, MapPin, Calendar,
  ShieldCheck, Send, Filter, Edit3, Loader2, AlertCircle
} from 'lucide-react';
import { adminFetch } from '../../lib/api';
import {
  listAdminLeads,
  updateAdminLead,
  deleteAdminLead,
} from '../../lib/apiLeads';

const LEAD_STATUSES = ['new', 'contacted', 'quoted', 'booked', 'archived'];

const STATUS_BADGE = {
  new:       'bg-amber-400/10 text-amber-300 border-amber-400/25',
  contacted: 'bg-sky-400/10 text-sky-300 border-sky-400/25',
  quoted:    'bg-purple-400/10 text-purple-300 border-purple-400/25',
  booked:    'bg-emerald-400/10 text-emerald-300 border-emerald-400/25',
  archived:  'bg-white/5 text-silver/40 border-white/10',
  client:    'bg-gold/10 text-gold border-gold/25',
};

const SOURCE_TABS = [
  { id: 'all',             label: 'All Contacts' },
  { id: 'hot',             label: 'Hot Leads' },
  { id: 'ai_guest',        label: 'AI Guests' },
  { id: 'website_enquiry', label: 'Website Enquiries' },
  { id: 'clients',         label: 'Registered Clients' },
];

const WHATSAPP_TEMPLATES = [
  {
    id: 'english_ai',
    lang: 'English',
    title: 'AI Event & Shoot Enquiry',
    body: 'Hi {name}! Thanks for checking out your photos from {event} with Yogi Digital Studio. Hope you loved the shots! If you have an upcoming wedding, reception, or family event, we would love to share our latest photography & cinema packages with you.',
  },
  {
    id: 'tanglish_ai',
    lang: 'Tanglish',
    title: 'Friendly Tanglish Follow-Up',
    body: 'Hi {name}! Yogi Digital Studio-la irundhu pesurom. {event} AI gallery-la unga photos pathingala? Super-a irundhucha? Ungalukku oru upcoming function or shoot irundha sollunga, namma best package & dates share panrom!',
  },
  {
    id: 'tamil_ai',
    lang: 'Tamil',
    title: 'தமிழ் வாழ்த்து & தகவல்',
    body: 'வணக்கம் {name}! யோகி டிஜிட்டல் ஸ்டுடியோ சார்பாக பேசுகிறோம். {event} நிகழ்வின் புகைப்படங்களை AI கேலரியில் பார்த்தீர்களா? உங்கள் இல்லத் திருமணம் அல்லது சுப நிகழ்ச்சிகளுக்கு சிறந்த புகைப்படம் மற்றும் வீடியோ சேவைகளுக்கு எங்களைத் தொடர்பு கொள்ளவும்.',
  },
];

function normalizePhoneDigits(phone = '') {
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

function phoneMatchKey(phone = '') {
  const digits = String(phone).replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function formatPhoneForApi(phone = '') {
  const trimmed = String(phone || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('+')) return trimmed.replace(/\s+/g, '');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  return `+${digits}`;
}

function isHotLead(lead) {
  if (!lead) return false;
  return Boolean(
    lead.source === 'website_enquiry' ||
    (lead.shootInterest && String(lead.shootInterest).trim()) ||
    (lead.eventDate && String(lead.eventDate).trim()) ||
    (lead.eventMonth && String(lead.eventMonth).trim())
  );
}

function isAiGuest(lead) {
  if (!lead) return false;
  return Boolean(
    lead.source === 'ai_guest' ||
    (Array.isArray(lead.aiEventIds) && lead.aiEventIds.length > 0)
  );
}

function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function escapeCsvCell(val) {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeVCardText(val) {
  return String(val ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function triggerDownload(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function CRMManager({ users = [], events = [], onRefreshData }) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState(null);

  // Filters
  const [sourceTab, setSourceTab] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [eventFilter, setEventFilter] = useState(() => searchParams.get('eventId') || 'all');
  const [optInOnly, setOptInOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Row / Drawer state
  const [editingNotesPhone, setEditingNotesPhone] = useState(null);
  const [notesDraft, setNotesDraft] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  const [updatingPhone, setUpdatingPhone] = useState(null);
  const [convertingPhone, setConvertingPhone] = useState(null);
  const [confirmDeleteLead, setConfirmDeleteLead] = useState(null);
  const [deletingPhone, setDeletingPhone] = useState(null);

  // WhatsApp Drawer
  const [waContact, setWaContact] = useState(null);
  const [waTemplateId, setWaTemplateId] = useState(WHATSAPP_TEMPLATES[0].id);
  const [waMessage, setWaMessage] = useState('');

  const showToast = useCallback((message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3500);
  }, []);

  const fetchLeads = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    setError('');
    try {
      const data = await listAdminLeads();
      setLeads(Array.isArray(data?.leads) ? data.leads : []);
    } catch (err) {
      console.error('Failed to load CRM leads:', err);
      setError(err?.message || 'Failed to load leads from server.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await listAdminLeads();
        if (!cancelled) {
          setLeads(Array.isArray(data?.leads) ? data.leads : []);
        }
      } catch (err) {
        console.error('Failed to load CRM leads:', err);
        if (!cancelled) {
          setError(err?.message || 'Failed to load leads from server.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Sync URL ?eventId= param if it changes externally
  const paramEventId = searchParams.get('eventId') || 'all';
  const [prevParamEventId, setPrevParamEventId] = useState(paramEventId);
  if (paramEventId !== prevParamEventId) {
    setPrevParamEventId(paramEventId);
    setEventFilter(paramEventId);
    if (paramEventId !== 'all') {
      setSourceTab('all');
    }
  }

  const handleEventFilterChange = (val) => {
    setEventFilter(val);
    const nextParams = new URLSearchParams(searchParams);
    if (val === 'all') {
      nextParams.delete('eventId');
    } else {
      nextParams.set('eventId', val);
    }
    setSearchParams(nextParams, { replace: true });
  };

  // Map existing registered clients by normalized 10-digit phone
  const usersByPhoneKey = useMemo(() => {
    const map = new Map();
    users.forEach((u) => {
      const key = phoneMatchKey(u.phone);
      if (key) map.set(key, u);
    });
    return map;
  }, [users]);

  // Map events by customerPhone for quick display on client rows
  const eventsByUserPhoneKey = useMemo(() => {
    const map = new Map();
    events.forEach((ev) => {
      const key = phoneMatchKey(ev.customerPhone);
      if (!key) return;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(ev);
    });
    return map;
  }, [events]);

  // Collect all unique AI Event IDs from leads + URL param
  const allAiEventIds = useMemo(() => {
    const set = new Set();
    leads.forEach((l) => {
      if (Array.isArray(l.aiEventIds)) {
        l.aiEventIds.forEach((id) => {
          if (id) set.add(String(id));
        });
      }
    });
    const urlEv = searchParams.get('eventId');
    if (urlEv) set.add(urlEv);
    return Array.from(set).sort();
  }, [leads, searchParams]);

  // Unified contact list: all leads + registered clients not already represented as a lead
  const unifiedContacts = useMemo(() => {
    const seenKeys = new Set();
    const list = [];

    leads.forEach((lead) => {
      const key = phoneMatchKey(lead.phone);
      if (key) seenKeys.add(key);
      const matchedUser =
        (lead.convertedClientPhone && usersByPhoneKey.get(phoneMatchKey(lead.convertedClientPhone))) ||
        usersByPhoneKey.get(key) ||
        null;

      list.push({
        id: `lead:${lead.phone}`,
        kind: 'lead',
        phone: lead.phone,
        name: lead.name || matchedUser?.name || 'Guest',
        source: lead.source || 'ai_guest',
        aiEventIds: Array.isArray(lead.aiEventIds) ? lead.aiEventIds : [],
        shootInterest: lead.shootInterest || '',
        eventDate: lead.eventDate || '',
        eventMonth: lead.eventMonth || '',
        city: lead.city || '',
        notes: lead.notes || '',
        marketingOptIn: Boolean(lead.marketingOptIn),
        platform: lead.platform || '',
        status: lead.status || 'new',
        convertedClientPhone: lead.convertedClientPhone || '',
        createdAt: lead.createdAt,
        updatedAt: lead.updatedAt,
        matchedUser,
        rawLead: lead,
      });
    });

    users.forEach((u) => {
      const key = phoneMatchKey(u.phone);
      if (key && seenKeys.has(key)) return;
      const clientEvents = eventsByUserPhoneKey.get(key) || [];
      list.push({
        id: `client:${u.id || u.phone}`,
        kind: 'client',
        phone: u.phone,
        name: u.name || 'Client',
        source: 'registered_client',
        aiEventIds: [],
        shootInterest: clientEvents[0]?.category || '',
        eventDate: clientEvents[0]?.date || '',
        eventMonth: '',
        city: '',
        notes: `${clientEvents.length} portal event${clientEvents.length === 1 ? '' : 's'}`,
        marketingOptIn: true,
        platform: 'portal',
        status: 'booked',
        convertedClientPhone: u.phone,
        createdAt: u.createdAt,
        updatedAt: u.updatedAt || u.createdAt,
        matchedUser: u,
        rawLead: null,
      });
    });

    // Sort newest first
    list.sort((a, b) => {
      const ta = new Date(a.updatedAt || a.createdAt || 0).getTime() || 0;
      const tb = new Date(b.updatedAt || b.createdAt || 0).getTime() || 0;
      return tb - ta;
    });

    return list;
  }, [leads, users, usersByPhoneKey, eventsByUserPhoneKey]);

  // KPIs
  const kpis = useMemo(() => {
    const hotCount = leads.filter(isHotLead).length;
    const aiGuestsCount = leads.filter(isAiGuest).length;
    const bookedCount = leads.filter((l) => l.status === 'booked' || Boolean(l.convertedClientPhone)).length;
    return {
      totalContacts: unifiedContacts.length,
      hotLeads: hotCount,
      aiGuests: aiGuestsCount,
      registeredClients: users.length,
      bookedConversions: bookedCount,
    };
  }, [unifiedContacts.length, leads, users.length]);

  // Filtered contacts
  const filteredContacts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return unifiedContacts.filter((c) => {
      if (sourceTab === 'hot' && (c.kind !== 'lead' || !isHotLead(c))) return false;
      if (sourceTab === 'ai_guest' && (c.kind !== 'lead' || !isAiGuest(c))) return false;
      if (sourceTab === 'website_enquiry' && (c.kind !== 'lead' || c.source !== 'website_enquiry')) return false;
      if (sourceTab === 'clients' && !c.matchedUser) return false;

      if (statusFilter !== 'all') {
        if (c.kind === 'client') {
          if (statusFilter !== 'booked') return false;
        } else if (c.status !== statusFilter) {
          return false;
        }
      }

      if (eventFilter !== 'all') {
        if (!c.aiEventIds.includes(eventFilter)) return false;
      }

      if (optInOnly && !c.marketingOptIn) return false;

      if (q) {
        const haystack = [
          c.name,
          c.phone,
          c.city,
          c.shootInterest,
          c.notes,
          ...c.aiEventIds,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [unifiedContacts, sourceTab, statusFilter, eventFilter, optInOnly, searchQuery]);

  const exportableOptInContacts = useMemo(
    () => filteredContacts.filter((c) => c.marketingOptIn && c.phone),
    [filteredContacts]
  );

  // Actions
  const handleStatusChange = async (contact, nextStatus) => {
    if (contact.kind !== 'lead') return;
    const prevStatus = contact.status;
    setUpdatingPhone(contact.phone);
    setLeads((prev) =>
      prev.map((l) => (l.phone === contact.phone ? { ...l, status: nextStatus } : l))
    );
    try {
      const res = await updateAdminLead(contact.phone, { status: nextStatus });
      if (res?.lead) {
        setLeads((prev) => prev.map((l) => (l.phone === contact.phone ? res.lead : l)));
      }
      showToast(`Updated ${contact.name} to "${nextStatus}"`);
    } catch (err) {
      setLeads((prev) =>
        prev.map((l) => (l.phone === contact.phone ? { ...l, status: prevStatus } : l))
      );
      showToast(err?.message || 'Failed to update status', 'error');
    } finally {
      setUpdatingPhone(null);
    }
  };

  const openNotesEditor = (contact) => {
    setEditingNotesPhone(contact.phone);
    setNotesDraft(contact.notes || '');
  };

  const handleSaveNotes = async (contact) => {
    if (contact.kind !== 'lead') return;
    setSavingNotes(true);
    try {
      const res = await updateAdminLead(contact.phone, { notes: notesDraft.trim() });
      if (res?.lead) {
        setLeads((prev) => prev.map((l) => (l.phone === contact.phone ? res.lead : l)));
      } else {
        setLeads((prev) =>
          prev.map((l) => (l.phone === contact.phone ? { ...l, notes: notesDraft.trim() } : l))
        );
      }
      setEditingNotesPhone(null);
      showToast('Follow-up notes saved');
    } catch (err) {
      showToast(err?.message || 'Failed to save notes', 'error');
    } finally {
      setSavingNotes(false);
    }
  };

  const handleConvertToClient = async (contact) => {
    if (contact.matchedUser) {
      navigate(contact.matchedUser.id ? `/admin/users/${contact.matchedUser.id}` : '/admin/users');
      return;
    }

    const formattedPhone = formatPhoneForApi(contact.phone);
    if (!formattedPhone) {
      showToast('Valid phone number required to create client', 'error');
      return;
    }

    setConvertingPhone(contact.phone);
    try {
      const response = await adminFetch('/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: (contact.name || 'Studio Client').trim(),
          phone: formattedPhone,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error || 'Failed to create client account');
      }

      const clientPhone = data?.user?.phone || formattedPhone;
      if (contact.kind === 'lead') {
        const res = await updateAdminLead(contact.phone, {
          convertedClientPhone: clientPhone,
          status: 'booked',
        });
        if (res?.lead) {
          setLeads((prev) => prev.map((l) => (l.phone === contact.phone ? res.lead : l)));
        }
      }

      await onRefreshData?.();
      showToast(`${contact.name} converted to client & marked booked`);
    } catch (err) {
      console.error('Convert to client error:', err);
      showToast(err?.message || 'Failed to convert lead to client', 'error');
    } finally {
      setConvertingPhone(null);
    }
  };

  const handleDeleteLead = async () => {
    if (!confirmDeleteLead) return;
    const target = confirmDeleteLead;
    setDeletingPhone(target.phone);
    try {
      await deleteAdminLead(target.phone);
      setLeads((prev) => prev.filter((l) => l.phone !== target.phone));
      setConfirmDeleteLead(null);
      showToast(`Deleted lead ${target.name}`);
    } catch (err) {
      showToast(err?.message || 'Failed to delete lead', 'error');
    } finally {
      setDeletingPhone(null);
    }
  };

  // Exports
  const handleExportVCard = () => {
    if (exportableOptInContacts.length === 0) {
      showToast('No opted-in contacts in the current filter to export.', 'error');
      return;
    }
    const cards = exportableOptInContacts.map((c) => {
      const eventTag = c.aiEventIds[0] || c.shootInterest || (c.kind === 'client' ? 'Client' : 'Enquiry');
      const displayName = `${c.name || 'Guest'} · YogiAI ${eventTag}`;
      const noteParts = [
        `Source: ${c.source}`,
        c.status ? `Status: ${c.status}` : null,
        c.aiEventIds.length ? `AI Events: ${c.aiEventIds.join(', ')}` : null,
        c.shootInterest ? `Shoot: ${c.shootInterest}` : null,
        c.eventDate || c.eventMonth ? `Event Date: ${c.eventDate || c.eventMonth}` : null,
        c.city ? `City: ${c.city}` : null,
        c.notes ? `Notes: ${c.notes}` : null,
      ].filter(Boolean);

      return [
        'BEGIN:VCARD',
        'VERSION:3.0',
        `FN:${escapeVCardText(displayName)}`,
        `N:;${escapeVCardText(displayName)};;;`,
        'ORG:Yogi Digital Studio',
        `TEL;TYPE=CELL:${c.phone}`,
        `NOTE:${escapeVCardText(noteParts.join(' | '))}`,
        'END:VCARD',
      ].join('\r\n');
    });

    const dateStamp = new Date().toISOString().slice(0, 10);
    triggerDownload(cards.join('\r\n'), `yogi-studio-whatsapp-contacts-${dateStamp}.vcf`, 'text/vcard;charset=utf-8');
    showToast(`Exported ${exportableOptInContacts.length} opted-in contact${exportableOptInContacts.length === 1 ? '' : 's'} as vCard`);
  };

  const handleExportCsv = () => {
    if (filteredContacts.length === 0) {
      showToast('No contacts in the current filter to export.', 'error');
      return;
    }
    const headers = [
      'Name',
      'Phone',
      'Source',
      'Status',
      'Marketing Opt-In',
      'AI Events',
      'Shoot Interest',
      'Event Date / Month',
      'City',
      'Converted Client Phone',
      'Notes',
      'Created At',
    ];
    const rows = filteredContacts.map((c) => [
      c.name,
      c.phone,
      c.source,
      c.status,
      c.marketingOptIn ? 'Yes' : 'No',
      c.aiEventIds.join('; '),
      c.shootInterest,
      c.eventDate || c.eventMonth,
      c.city,
      c.convertedClientPhone,
      c.notes,
      c.createdAt || '',
    ]);

    const csv = [headers, ...rows]
      .map((row) => row.map(escapeCsvCell).join(','))
      .join('\r\n');

    const dateStamp = new Date().toISOString().slice(0, 10);
    triggerDownload(`\uFEFF${csv}`, `yogi-studio-crm-${dateStamp}.csv`, 'text/csv;charset=utf-8;');
    showToast(`Exported ${filteredContacts.length} contact${filteredContacts.length === 1 ? '' : 's'} to CSV`);
  };

  // WhatsApp Drawer helpers
  const fillTemplate = (templateBody, contact) => {
    const firstName = (contact?.name || 'there').trim();
    const eventName =
      contact?.aiEventIds?.[0] ||
      contact?.shootInterest ||
      'our recent Yogi Digital Studio event';
    return templateBody
      .replace(/\{name\}/g, firstName)
      .replace(/\{event\}/g, eventName);
  };

  const openWhatsAppDrawer = (contact) => {
    const defaultTpl = WHATSAPP_TEMPLATES[0];
    setWaContact(contact);
    setWaTemplateId(defaultTpl.id);
    setWaMessage(fillTemplate(defaultTpl.body, contact));
  };

  const handleSelectWaTemplate = (tpl) => {
    setWaTemplateId(tpl.id);
    if (waContact) {
      setWaMessage(fillTemplate(tpl.body, waContact));
    }
  };

  const handleSendWhatsApp = async () => {
    if (!waContact) return;
    const digits = normalizePhoneDigits(waContact.phone);
    if (!digits) {
      showToast('Invalid phone number for WhatsApp', 'error');
      return;
    }
    const url = `https://wa.me/${digits}?text=${encodeURIComponent(waMessage.trim())}`;
    window.open(url, '_blank', 'noopener,noreferrer');

    if (waContact.kind === 'lead' && waContact.status === 'new') {
      try {
        const res = await updateAdminLead(waContact.phone, { status: 'contacted' });
        if (res?.lead) {
          setLeads((prev) => prev.map((l) => (l.phone === waContact.phone ? res.lead : l)));
        } else {
          setLeads((prev) =>
            prev.map((l) => (l.phone === waContact.phone ? { ...l, status: 'contacted' } : l))
          );
        }
        showToast(`Opened WhatsApp & marked ${waContact.name} as contacted`);
      } catch (err) {
        console.error('Failed to mark lead contacted:', err);
      }
    }
    setWaContact(null);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            className={`fixed top-5 right-5 z-50 px-4 py-3 rounded-xl border text-xs font-medium shadow-2xl backdrop-blur-md flex items-center gap-2 ${
              toast.type === 'error'
                ? 'bg-red-950/90 border-red-500/30 text-red-200'
                : 'bg-obsidian/95 border-gold/30 text-gold'
            }`}
          >
            {toast.type === 'error' ? <AlertCircle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4" />}
            <span>{toast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <p className="text-gold/70 text-[10px] tracking-[0.35em] uppercase mb-1">Studio Growth & Pipeline</p>
          <h2 className="font-serif text-2xl md:text-3xl text-white font-light">CRM Management</h2>
          <p className="text-silver/45 text-sm mt-1">
            Unified AI event guests, website shoot enquiries, and registered portal clients.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => fetchLeads({ silent: true })}
            disabled={refreshing}
            className="px-3.5 py-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-silver/70 hover:text-white text-xs font-medium flex items-center gap-2 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={handleExportVCard}
            title="Export filtered opted-in contacts for WhatsApp Business Broadcast Lists"
            className="px-3.5 py-2.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/25 text-emerald-300 text-xs font-medium flex items-center gap-2 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Export vCard (.vcf)
            <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/20 text-[10px]">
              {exportableOptInContacts.length}
            </span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3.5 py-2.5 rounded-xl bg-gold/10 hover:bg-gold/20 border border-gold/25 text-gold text-xs font-medium flex items-center gap-2 transition-colors"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {[
          { label: 'Total Contacts',      value: kpis.totalContacts,     icon: Users,        accent: 'text-white border-white/10 bg-white/[0.03]' },
          { label: 'Hot Leads',           value: kpis.hotLeads,          icon: Flame,        accent: 'text-amber-300 border-amber-400/20 bg-amber-400/[0.05]' },
          { label: 'AI Guests',           value: kpis.aiGuests,          icon: Sparkles,     accent: 'text-sky-300 border-sky-400/20 bg-sky-400/[0.05]' },
          { label: 'Registered Clients',  value: kpis.registeredClients, icon: Briefcase,    accent: 'text-gold border-gold/20 bg-gold/[0.05]' },
          { label: 'Booked Conversions',  value: kpis.bookedConversions, icon: CheckCircle2, accent: 'text-emerald-300 border-emerald-400/20 bg-emerald-400/[0.05]' },
        ].map(({ label, value, icon: Icon, accent }) => (
          <div
            key={label}
            className={`rounded-2xl border p-4 transition-colors ${accent}`}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] tracking-[0.2em] uppercase text-silver/50">{label}</span>
              <Icon className="w-4 h-4 opacity-80" />
            </div>
            <p className="text-2xl font-serif font-light">{value}</p>
          </div>
        ))}
      </div>

      {/* Filters Bar */}
      <div className="rounded-2xl border border-white/[0.08] bg-charcoal/30 p-4 space-y-4">
        {/* Source Tabs */}
        <div className="flex flex-wrap items-center gap-2">
          {SOURCE_TABS.map((tab) => {
            const active = sourceTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSourceTab(tab.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-medium transition-all border ${
                  active
                    ? 'bg-gold/15 text-gold border-gold/30'
                    : 'bg-white/[0.03] text-silver/60 hover:text-white border-white/[0.06]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Search + Dropdowns + Opt-In Toggle */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-center">
          <div className="lg:col-span-5 relative">
            <Search className="w-4 h-4 text-silver/35 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search name, phone, city, notes, or event..."
              className="w-full bg-obsidian/70 border border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-sm text-white placeholder:text-silver/30 focus:outline-none focus:border-gold/40"
            />
          </div>

          <div className="lg:col-span-2">
            <div className="relative">
              <Filter className="w-3.5 h-3.5 text-silver/35 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full bg-obsidian/70 border border-white/10 rounded-xl pl-8 pr-3 py-2.5 text-xs text-white focus:outline-none focus:border-gold/40 [color-scheme:dark]"
              >
                <option value="all">All Statuses</option>
                {LEAD_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st.charAt(0).toUpperCase() + st.slice(1)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="lg:col-span-3">
            <select
              value={eventFilter}
              onChange={(e) => handleEventFilterChange(e.target.value)}
              className="w-full bg-obsidian/70 border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-gold/40 [color-scheme:dark]"
            >
              <option value="all">All AI Events</option>
              {allAiEventIds.map((evId) => (
                <option key={evId} value={evId}>
                  AI Event: {evId}
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-2 flex items-center justify-between sm:justify-end">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none px-3 py-2 rounded-xl bg-obsidian/60 border border-white/10 hover:border-white/20">
              <input
                type="checkbox"
                checked={optInOnly}
                onChange={(e) => setOptInOnly(e.target.checked)}
                className="accent-[#d4af37] w-3.5 h-3.5 rounded"
              />
              <span className="text-xs text-silver/80">Opt-In Only</span>
            </label>
          </div>
        </div>
      </div>

      {/* Error banner */}
      {error && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-xs text-red-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => fetchLeads()}
            className="underline hover:text-white ml-4"
          >
            Retry
          </button>
        </div>
      )}

      {/* Contacts List */}
      {loading ? (
        <div className="rounded-2xl border border-white/[0.06] bg-charcoal/20 py-16 flex items-center justify-center text-silver/50 text-sm">
          <Loader2 className="w-5 h-5 animate-spin mr-2.5 text-gold" />
          Loading CRM contacts...
        </div>
      ) : filteredContacts.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.06] bg-charcoal/20 py-16 text-center px-4">
          <Users className="w-10 h-10 text-silver/20 mx-auto mb-3" />
          <p className="text-white/80 text-sm font-medium">No contacts match your filters</p>
          <p className="text-silver/40 text-xs mt-1">
            Try clearing your search or switching source/status filters.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredContacts.map((contact) => {
            const isLead = contact.kind === 'lead';
            const hot = isLead && isHotLead(contact);
            const editingNotes = editingNotesPhone === contact.phone && isLead;
            const statusCls = STATUS_BADGE[isLead ? contact.status : 'client'] || STATUS_BADGE.new;

            return (
              <div
                key={contact.id}
                className="rounded-2xl border border-white/[0.08] bg-charcoal/30 hover:border-white/[0.14] transition-colors p-4 md:p-5"
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  {/* Left: Identity & Metadata */}
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-white font-medium text-base truncate">{contact.name}</h3>

                      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] uppercase tracking-wider border ${statusCls}`}>
                        {isLead ? contact.status : 'Registered Client'}
                      </span>

                      {hot && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wider bg-amber-500/15 text-amber-300 border border-amber-500/25">
                          <Flame className="w-3 h-3" />
                          Hot Lead
                        </span>
                      )}

                      {contact.marketingOptIn && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wider bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
                          <ShieldCheck className="w-3 h-3" />
                          WA Opt-In
                        </span>
                      )}

                      {contact.matchedUser && isLead && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] uppercase tracking-wider bg-gold/10 text-gold border border-gold/25">
                          <CheckCircle2 className="w-3 h-3" />
                          Client Account
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-silver/60">
                      <span className="inline-flex items-center gap-1.5 text-white/80 font-mono">
                        <Phone className="w-3.5 h-3.5 text-gold/70" />
                        {contact.phone}
                      </span>

                      {contact.city && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-silver/40" />
                          {contact.city}
                        </span>
                      )}

                      {(contact.eventDate || contact.eventMonth) && (
                        <span className="inline-flex items-center gap-1 text-amber-200/80">
                          <Calendar className="w-3.5 h-3.5" />
                          {contact.eventDate || contact.eventMonth}
                        </span>
                      )}

                      {contact.shootInterest && (
                        <span className="px-2 py-0.5 rounded-md bg-white/[0.05] text-silver/80 border border-white/[0.06]">
                          {contact.shootInterest}
                        </span>
                      )}

                      <span className="text-silver/40">
                        Added {formatDate(contact.createdAt)}
                      </span>
                    </div>

                    {/* AI Event Tags */}
                    {contact.aiEventIds.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        {contact.aiEventIds.map((evId) => (
                          <button
                            key={evId}
                            type="button"
                            onClick={() => handleEventFilterChange(evId)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/20 text-sky-300 text-[11px] transition-colors"
                          >
                            <Sparkles className="w-3 h-3" />
                            {evId}
                          </button>
                        ))}
                      </div>
                    )}

                    {/* Follow-Up Notes */}
                    {editingNotes ? (
                      <div className="pt-2 space-y-2 max-w-xl">
                        <textarea
                          rows={2}
                          value={notesDraft}
                          onChange={(e) => setNotesDraft(e.target.value)}
                          placeholder="Add follow-up notes, budget, venue, or callback time..."
                          className="w-full bg-obsidian/80 border border-gold/30 rounded-xl px-3 py-2 text-xs text-white placeholder:text-silver/30 focus:outline-none"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleSaveNotes(contact)}
                            disabled={savingNotes}
                            className="px-3 py-1.5 rounded-lg bg-gold text-obsidian text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                          >
                            {savingNotes ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                            Save Notes
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingNotesPhone(null)}
                            className="px-3 py-1.5 rounded-lg bg-white/5 text-silver/60 hover:text-white text-xs"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start gap-2 pt-1">
                        <p className="text-xs text-silver/50 italic">
                          {contact.notes ? contact.notes : isLead ? 'No follow-up notes yet.' : ''}
                        </p>
                        {isLead && (
                          <button
                            type="button"
                            onClick={() => openNotesEditor(contact)}
                            className="text-gold/70 hover:text-gold text-xs inline-flex items-center gap-1 shrink-0"
                            title="Edit follow-up notes"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>{contact.notes ? 'Edit' : 'Add note'}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Right: Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {isLead && (
                      <select
                        value={contact.status}
                        disabled={updatingPhone === contact.phone}
                        onChange={(e) => handleStatusChange(contact, e.target.value)}
                        className="bg-obsidian/80 border border-white/10 rounded-xl px-2.5 py-2 text-xs text-white focus:outline-none focus:border-gold/40 [color-scheme:dark] disabled:opacity-50"
                      >
                        {LEAD_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st.charAt(0).toUpperCase() + st.slice(1)}
                          </option>
                        ))}
                      </select>
                    )}

                    <button
                      type="button"
                      onClick={() => openWhatsAppDrawer(contact)}
                      className="px-3 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      WhatsApp
                    </button>

                    <button
                      type="button"
                      onClick={() => handleConvertToClient(contact)}
                      disabled={convertingPhone === contact.phone}
                      className={`px-3 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors border disabled:opacity-50 ${
                        contact.matchedUser
                          ? 'bg-white/[0.04] hover:bg-white/[0.08] border-white/15 text-white'
                          : 'bg-gold/15 hover:bg-gold/25 border-gold/30 text-gold'
                      }`}
                    >
                      {convertingPhone === contact.phone ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : contact.matchedUser ? (
                        <ExternalLink className="w-3.5 h-3.5" />
                      ) : (
                        <UserPlus className="w-3.5 h-3.5" />
                      )}
                      {contact.matchedUser ? 'View Client' : 'Convert to Client'}
                    </button>

                    {isLead && (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteLead(contact)}
                        title="Delete lead"
                        className="p-2 rounded-xl text-silver/40 hover:text-red-400 hover:bg-red-500/10 border border-transparent hover:border-red-500/20 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Delete Lead Confirmation Modal */}
      <AnimatePresence>
        {confirmDeleteLead && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/80 backdrop-blur-sm"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="w-full max-w-md rounded-2xl bg-charcoal border border-white/10 p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-white font-serif text-xl font-light">Delete Lead</h3>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteLead(null)}
                  className="p-1.5 text-silver/40 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-sm text-silver/70">
                Remove <span className="text-white font-medium">{confirmDeleteLead.name}</span> ({confirmDeleteLead.phone}) from CRM leads? This cannot be undone.
              </p>
              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setConfirmDeleteLead(null)}
                  className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-silver/70 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDeleteLead}
                  disabled={deletingPhone === confirmDeleteLead.phone}
                  className="px-4 py-2 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-500/30 text-red-200 text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {deletingPhone === confirmDeleteLead.phone && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Delete Lead
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 1-Click WhatsApp Follow-Up Drawer */}
      <AnimatePresence>
        {waContact && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-sm"
            onClick={() => setWaContact(null)}
          >
            <motion.div
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'spring', stiffness: 320, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md h-full bg-obsidian border-l border-white/10 p-6 flex flex-col justify-between overflow-y-auto shadow-2xl"
            >
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-3 border-b border-white/[0.08] pb-4">
                  <div>
                    <p className="text-emerald-400 text-[10px] tracking-[0.25em] uppercase mb-1">
                      1-Click WhatsApp Follow-Up
                    </p>
                    <h3 className="text-white font-serif text-xl font-light">{waContact.name}</h3>
                    <p className="text-silver/50 text-xs font-mono mt-0.5">{waContact.phone}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setWaContact(null)}
                    className="p-2 rounded-xl text-silver/40 hover:text-white hover:bg-white/5"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Language / Template Selector */}
                <div className="space-y-2">
                  <p className="text-[11px] uppercase tracking-[0.2em] text-silver/50">
                    Choose Template Language
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {WHATSAPP_TEMPLATES.map((tpl) => {
                      const active = waTemplateId === tpl.id;
                      return (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => handleSelectWaTemplate(tpl)}
                          className={`px-3 py-2.5 rounded-xl text-xs font-medium border transition-all ${
                            active
                              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                              : 'bg-white/[0.03] border-white/10 text-silver/60 hover:text-white'
                          }`}
                        >
                          {tpl.lang}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Editable Message */}
                <div className="space-y-2">
                  <label className="block text-[11px] uppercase tracking-[0.2em] text-silver/50">
                    Message Preview (Editable)
                  </label>
                  <textarea
                    rows={7}
                    value={waMessage}
                    onChange={(e) => setWaMessage(e.target.value)}
                    className="w-full bg-charcoal/60 border border-white/10 rounded-xl p-3.5 text-sm text-white leading-relaxed focus:outline-none focus:border-emerald-500/40"
                  />
                  <p className="text-[11px] text-silver/40">
                    Opens WhatsApp directly with this message and marks new leads as <span className="text-sky-300">contacted</span>.
                  </p>
                </div>
              </div>

              <div className="pt-6 border-t border-white/[0.08] flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setWaContact(null)}
                  className="px-4 py-3 rounded-xl bg-white/5 hover:bg-white/10 text-silver/70 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSendWhatsApp}
                  disabled={!waMessage.trim()}
                  className="flex-1 px-4 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-obsidian text-xs font-semibold uppercase tracking-wider inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                >
                  <Send className="w-4 h-4" />
                  Open in WhatsApp
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
