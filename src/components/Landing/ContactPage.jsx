import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RevealLinks } from './RevealLinks';
import ScrollReveal from '../ui/ScrollReveal';
import { AppStoreButton, GooglePlayButton } from '../base/buttons/app-store-buttons';
import {
  MapPin,
  Phone,
  Mail,
  Calendar,
  CheckCircle2,
  Loader2,
  MessageCircle,
  Sparkles,
} from 'lucide-react';
import {
  validateLeadName,
  validateLeadPhone,
  submitWebsiteEnquiry,
} from '../../lib/apiLeads';

export default function ContactPage() {
  const [searchParams] = useSearchParams();

  const [form, setForm] = useState(() => ({
    name: searchParams.get('name') || '',
    phone: searchParams.get('phone') || '',
    eventType: searchParams.get('eventType') || 'Wedding/Reception',
    eventDate: searchParams.get('eventDate') || '',
    city: '',
    notes: '',
  }));
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedEnquiry, setSubmittedEnquiry] = useState(null);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');

    const nameCheck = validateLeadName(form.name);
    if (!nameCheck.valid) {
      setFormError(nameCheck.error);
      return;
    }

    const phoneCheck = validateLeadPhone(form.phone);
    if (!phoneCheck.valid) {
      setFormError(phoneCheck.error);
      return;
    }

    const eventDateTrimmed = form.eventDate.trim();
    if (!eventDateTrimmed) {
      setFormError('Please enter your preferred event date or month.');
      return;
    }

    setIsSubmitting(true);
    try {
      const payload = {
        name: nameCheck.cleaned,
        phone: phoneCheck.cleaned,
        eventType: form.eventType,
        eventDate: eventDateTrimmed,
        city: form.city.trim(),
        notes: form.notes.trim(),
      };
      await submitWebsiteEnquiry(payload);
      setSubmittedEnquiry(payload);
    } catch (err) {
      setFormError(err?.message || 'Unable to submit enquiry. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const buildWhatsAppUrl = (enquiry) => {
    const lines = [
      `Hi Yogi Studio! I'm ${enquiry.name} (${enquiry.phone}).`,
      `Enquiring about: ${enquiry.eventType}`,
      enquiry.eventDate ? `Date/Month: ${enquiry.eventDate}` : '',
      enquiry.city ? `City: ${enquiry.city}` : '',
      enquiry.notes ? `Notes: ${enquiry.notes}` : '',
    ].filter(Boolean);
    return `https://wa.me/919842775676?text=${encodeURIComponent(lines.join('\n'))}`;
  };

  return (
    <div className="pt-28 md:pt-36 bg-black min-h-screen text-white flex flex-col items-center">

      {/* Header Section */}
      <div className="text-center w-full max-w-4xl mx-auto px-4 mb-16">
        <ScrollReveal>
          <p className="text-gold/80 text-xs tracking-[0.4em] uppercase mb-4">Get In Touch</p>
          <h1 className="text-5xl sm:text-6xl lg:text-7xl font-serif font-light text-white leading-tight mb-6">
            Let's Create <span className="italic gold-text">Magic</span>
          </h1>
          <p className="text-base sm:text-lg text-silver/60 max-w-2xl mx-auto">
            We would love to hear from you. Whether it's a wedding, a special event, or a personal shoot, let's discuss how we can bring your vision to life.
          </p>
        </ScrollReveal>
      </div>

      {/* Check Date & Request Quote Form */}
      <div className="w-full max-w-7xl mx-auto px-4 lg:px-8 mb-16">
        <ScrollReveal delay={0.1}>
          <div className="glass rounded-3xl border border-gold/25 p-6 sm:p-10 bg-gradient-to-b from-[#0d0d0d] to-black shadow-[0_0_50px_rgba(212,175,55,0.08)]">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-8 border-b border-white/10 pb-6">
              <div>
                <p className="text-gold/80 text-[11px] tracking-[0.3em] uppercase mb-2 flex items-center gap-2">
                  <Sparkles className="w-3.5 h-3.5" />
                  Availability &amp; Custom Quote
                </p>
                <h2 className="text-2xl sm:text-3xl font-serif text-white">
                  Check Date &amp; Request Quote
                </h2>
              </div>
              <p className="text-xs sm:text-sm text-silver/60 max-w-md">
                Share your function details and our studio executive will reply with availability &amp; tailored packages.
              </p>
            </div>

            {submittedEnquiry ? (
              <div className="py-8 px-4 text-center space-y-5">
                <div className="w-14 h-14 mx-auto rounded-full bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center text-emerald-400">
                  <CheckCircle2 className="w-7 h-7" />
                </div>
                <div>
                  <h3 className="text-2xl font-serif text-white mb-2">
                    Thank you, {submittedEnquiry.name}!
                  </h3>
                  <p className="text-sm text-silver/70 max-w-md mx-auto">
                    Your enquiry for <span className="text-gold">{submittedEnquiry.eventType}</span> has been received. Our team will reach out shortly on WhatsApp (+91 {submittedEnquiry.phone}).
                  </p>
                </div>
                <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                  <a
                    href={buildWhatsAppUrl(submittedEnquiry)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-gradient-to-r from-[#b8860b] via-[#d4a017] to-[#f0c040] text-black font-semibold text-sm shadow-[0_0_25px_rgba(212,175,55,0.25)] hover:brightness-105 transition-all"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>Continue on WhatsApp</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setSubmittedEnquiry(null);
                      setForm((prev) => ({ ...prev, eventDate: '', city: '', notes: '' }));
                    }}
                    className="px-5 py-3.5 rounded-xl border border-white/15 text-xs uppercase tracking-widest text-silver/70 hover:text-white hover:border-white/30 transition-colors"
                  >
                    Send Another Enquiry
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-5">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  <div>
                    <label className="block text-[10px] font-bold text-silver/60 uppercase tracking-[0.2em] mb-2">
                      Your Name *
                    </label>
                    <input
                      type="text"
                      required
                      value={form.name}
                      onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                      placeholder="Full Name"
                      className="w-full bg-[#060606] border border-white/10 rounded-xl px-4 py-3 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-gold/50"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-silver/60 uppercase tracking-[0.2em] mb-2">
                      WhatsApp Number *
                    </label>
                    <input
                      type="tel"
                      inputMode="numeric"
                      required
                      value={form.phone}
                      onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                      placeholder="10-digit WhatsApp number"
                      className="w-full bg-[#060606] border border-white/10 rounded-xl px-4 py-3 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-gold/50"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-silver/60 uppercase tracking-[0.2em] mb-2">
                      Event Type *
                    </label>
                    <select
                      value={form.eventType}
                      onChange={(e) => setForm((p) => ({ ...p, eventType: e.target.value }))}
                      className="w-full bg-[#060606] border border-white/10 rounded-xl px-4 py-3 text-sm text-white focus:outline-none focus:border-gold/50"
                    >
                      <option value="Wedding/Reception">Wedding / Reception</option>
                      <option value="Pre-Wedding/Outdoor">Pre-Wedding / Outdoor</option>
                      <option value="Puberty/Naming Ceremony">Puberty / Naming Ceremony</option>
                      <option value="Maternity/Baby">Maternity / Baby</option>
                      <option value="Family Portraits/Albums">Family Portraits / Albums</option>
                      <option value="Corporate / Other">Corporate / Other</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  <div>
                    <label className="block text-[10px] font-bold text-silver/60 uppercase tracking-[0.2em] mb-2">
                      Event Date / Month *
                    </label>
                    <div className="relative">
                      <Calendar className="w-4 h-4 text-gold/60 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        required
                        value={form.eventDate}
                        onChange={(e) => setForm((p) => ({ ...p, eventDate: e.target.value }))}
                        placeholder="e.g. 14 Feb 2027 or March"
                        className="w-full bg-[#060606] border border-white/10 rounded-xl pl-10 pr-4 py-3 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-gold/50"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-silver/60 uppercase tracking-[0.2em] mb-2">
                      City / Venue
                    </label>
                    <input
                      type="text"
                      value={form.city}
                      onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))}
                      placeholder="e.g. Erode, Coimbatore, Salem"
                      className="w-full bg-[#060606] border border-white/10 rounded-xl px-4 py-3 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-gold/50"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-silver/60 uppercase tracking-[0.2em] mb-2">
                      Notes (Optional)
                    </label>
                    <input
                      type="text"
                      value={form.notes}
                      onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                      placeholder="Candid, drone, LED wall, album..."
                      className="w-full bg-[#060606] border border-white/10 rounded-xl px-4 py-3 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-gold/50"
                    />
                  </div>
                </div>

                {formError && (
                  <div className="p-3 rounded-xl bg-red-950/30 border border-red-900/40 text-red-300 text-xs">
                    {formError}
                  </div>
                )}

                <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-2">
                  <p className="text-[11px] text-silver/50">
                    Zero spam — we only use your number to share availability &amp; quote details.
                  </p>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full sm:w-auto px-8 py-3.5 rounded-xl bg-gradient-to-r from-[#b8860b] via-[#d4a017] to-[#f0c040] text-black font-semibold text-sm flex items-center justify-center gap-2 shadow-[0_0_25px_rgba(212,175,55,0.25)] hover:brightness-105 transition-all disabled:opacity-60"
                  >
                    {isSubmitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Submitting...</span>
                      </>
                    ) : (
                      <span>Check Date &amp; Request Quote</span>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </ScrollReveal>
      </div>

      {/* Main Content Grid */}
      <div className="w-full max-w-7xl mx-auto px-4 lg:px-8 grid grid-cols-1 lg:grid-cols-2 gap-12 lg:gap-24 mb-24">

        {/* Left Column: Socials & Contact Details */}
        <div className="flex flex-col justify-between space-y-16">
          <ScrollReveal delay={0.2}>
            <div className="space-y-4">
              <h2 className="text-2xl font-serif text-white mb-8 border-b border-white/10 pb-4">Connect With Us</h2>
              <RevealLinks />

              <div className="pt-6 mt-6 border-t border-white/10">
                <h3 className="text-silver/80 text-sm tracking-[0.1em] uppercase mb-6 text-center lg:text-left">Download Our App</h3>
                <div className="flex flex-col sm:flex-row items-center lg:items-start gap-4">
                  <GooglePlayButton href="https://play.google.com/store/apps/details?id=com.yogistudio.app&pcampaignid=web_share" />
                  <AppStoreButton href="https://apps.apple.com/in/app/yogi-digital-studio/id6790760209" />
                </div>
              </div>
            </div>
          </ScrollReveal>

          <ScrollReveal delay={0.3}>
            <div className="space-y-8 glass p-8 rounded-2xl border border-white/5">
              <a href="tel:+919842775676" className="flex items-center gap-6 group">
                <div className="w-12 h-12 rounded-full border border-gold/30 flex items-center justify-center text-gold group-hover:bg-gold group-hover:text-black transition-all">
                  <Phone className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-silver/60 text-xs tracking-[0.2em] uppercase mb-1">Call or WhatsApp</p>
                  <p className="text-lg text-white group-hover:text-gold transition-colors">+91 98427 75676</p>
                </div>
              </a>

              <a href="mailto:snapyogibalu@gmail.com" className="flex items-center gap-6 group">
                <div className="w-12 h-12 rounded-full border border-gold/30 flex items-center justify-center text-gold group-hover:bg-gold group-hover:text-black transition-all">
                  <Mail className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-silver/60 text-xs tracking-[0.2em] uppercase mb-1">Email Us</p>
                  <p className="text-lg text-white group-hover:text-gold transition-colors">snapyogibalu@gmail.com</p>
                </div>
              </a>

              <a 
                href="https://www.google.com/maps/search/?api=1&query=Yogi+Digital+Studio+Erode" 
                target="_blank" 
                rel="noopener noreferrer" 
                className="flex items-center gap-6 group"
              >
                <div className="w-12 h-12 rounded-full border border-gold/30 flex items-center justify-center text-gold group-hover:bg-gold group-hover:text-black transition-all cursor-pointer">
                  <MapPin className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-silver/60 text-xs tracking-[0.2em] uppercase mb-1">Visit Studio</p>
                  <p className="text-lg text-white group-hover:text-gold transition-colors">Yogi Digital Studio, Erode, Tamil Nadu</p>
                </div>
              </a>
            </div>
          </ScrollReveal>
        </div>

        {/* Right Column: Google Map */}
        <ScrollReveal delay={0.4} className="h-full min-h-[500px] lg:min-h-full rounded-2xl overflow-hidden border border-white/10 glass">
          <iframe
            src="https://maps.google.com/maps?q=Yogi%20Studio%20Erode&t=&z=13&ie=UTF8&iwloc=&output=embed"
            width="100%"
            height="100%"
            style={{ border: 0, minHeight: '500px' }}
            allowFullScreen=""
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
            className="filter grayscale-[0.8] contrast-[1.2] opacity-80 hover:grayscale-0 hover:opacity-100 transition-all duration-700"
          ></iframe>
        </ScrollReveal>
      </div>
    </div>
  );
}
