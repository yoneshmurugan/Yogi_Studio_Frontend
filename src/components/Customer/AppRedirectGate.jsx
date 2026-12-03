import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { ExternalLink, Smartphone, ArrowRight } from 'lucide-react';
import appLogo from '../../assets/Headerlogo.png';
import { getValidCustomerToken } from '../../lib/api';

const IOS_APP_STORE_URL = 'https://apps.apple.com/in/app/yogi-digital-studio/id6790760209';
const ANDROID_PLAY_BASE_URL = 'https://play.google.com/store/apps/details?id=com.yogistudio.app';
const API_BASE = (import.meta.env?.VITE_API_BASE_URL || 'https://api.yogidigitalstudio.in/api/v1').replace(/\/+$/, '');
export const CONTINUE_IN_BROWSER_KEY = 'yogi_continue_in_browser';
const REDIRECT_ATTEMPT_PREFIX = 'yogi_store_redirect_attempted:';

function detectMobileOS() {
  if (typeof navigator === 'undefined') return null;
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'android';
  const isIPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  if (/iphone|ipod|ipad/i.test(ua) || isIPadOS) return 'ios';
  return null;
}

function extractEventId(pathname, search) {
  const params = new URLSearchParams(search || '');
  const queryEventId = params.get('eventId');
  if (queryEventId) return queryEventId;

  const match = pathname.match(/^\/client\/photoselection\/([^/]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

/**
 * Gates deep-linkable web routes on uninstalled mobile browsers so guests are
 * seamlessly routed to the App Store / Play Store with deferred deep-link context,
 * while preserving desktop access and an explicit "Continue in browser" escape hatch.
 */
export default function AppRedirectGate({ children }) {
  const location = useLocation();
  const mobileOS = useMemo(() => detectMobileOS(), []);
  const isNative = Capacitor.isNativePlatform();

  const searchParams = useMemo(() => new URLSearchParams(location.search || ''), [location.search]);
  const hasWebOverride = searchParams.get('web') === '1' || searchParams.get('web') === 'true';
  const isInternalNavigation = Boolean(location.key && location.key !== 'default');
  const isSelectionRoute = location.pathname.startsWith('/client/photoselection');
  const isAuthenticatedWebCustomer = !isNative && isSelectionRoute && Boolean(getValidCustomerToken());

  const [bypassed, setBypassed] = useState(() => {
    if (isNative || !mobileOS || hasWebOverride || isInternalNavigation || isAuthenticatedWebCustomer) {
      return true;
    }
    try {
      return sessionStorage.getItem(CONTINUE_IN_BROWSER_KEY) === '1';
    } catch {
      return false;
    }
  });

  const redirectTimerRef = useRef(null);
  const postedRouteRef = useRef(null);

  const targetRoute = `${location.pathname}${location.search || ''}`;
  const attemptStorageKey = `${REDIRECT_ATTEMPT_PREFIX}${targetRoute}`;
  const [alreadyAttemptedRedirect, setAlreadyAttemptedRedirect] = useState(() => {
    try {
      return sessionStorage.getItem(attemptStorageKey) === '1';
    } catch {
      return false;
    }
  });
  const eventId = useMemo(() => extractEventId(location.pathname, location.search), [location.pathname, location.search]);

  const storeUrl = useMemo(() => {
    if (mobileOS === 'ios') return IOS_APP_STORE_URL;
    const referrerPayload = `route=${encodeURIComponent(targetRoute)}`;
    return `${ANDROID_PLAY_BASE_URL}&referrer=${encodeURIComponent(referrerPayload)}`;
  }, [mobileOS, targetRoute]);

  const shouldBypass =
    isNative ||
    !mobileOS ||
    hasWebOverride ||
    isInternalNavigation ||
    isAuthenticatedWebCustomer ||
    bypassed;

  useEffect(() => {
    if (shouldBypass) return;

    if (postedRouteRef.current !== targetRoute) {
      postedRouteRef.current = targetRoute;
      fetch(`${API_BASE}/public/deferred-link`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({
          route: targetRoute,
          eventId: eventId || undefined,
          platform: mobileOS,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
          screenWidth: window.screen?.width || 0,
          screenHeight: window.screen?.height || 0,
        }),
      }).catch(() => {});
    }

    if (alreadyAttemptedRedirect) {
      return;
    }

    redirectTimerRef.current = setTimeout(() => {
      try {
        sessionStorage.setItem(attemptStorageKey, '1');
      } catch {
        // Ignore storage errors in private mode
      }
      setAlreadyAttemptedRedirect(true);
      window.location.assign(storeUrl);
    }, 800);

    return () => {
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
        redirectTimerRef.current = null;
      }
    };
  }, [shouldBypass, alreadyAttemptedRedirect, attemptStorageKey, targetRoute, eventId, mobileOS, storeUrl]);

  const handleContinueInBrowser = () => {
    if (redirectTimerRef.current) {
      clearTimeout(redirectTimerRef.current);
      redirectTimerRef.current = null;
    }
    try {
      sessionStorage.setItem(CONTINUE_IN_BROWSER_KEY, '1');
    } catch {
      // Ignore storage errors in private mode
    }
    setBypassed(true);
  };

  if (shouldBypass) {
    return children;
  }

  return (
    <div className="min-h-screen bg-[#050505] text-white flex items-center justify-center px-5 py-10 relative overflow-hidden">
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background: 'radial-gradient(circle at 50% 25%, rgba(212, 175, 55, 0.14), transparent 60%)',
        }}
      />

      <div className="relative z-10 w-full max-w-md rounded-2xl border border-white/10 bg-[#0B0B0B]/90 backdrop-blur-xl p-7 shadow-2xl text-center">
        <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl border border-[#D4AF37]/30 bg-[#141414]">
          <img
            src={appLogo}
            alt="Yogi Digital Studio"
            className="h-11 w-11 object-contain"
          />
        </div>

        <p className="text-[11px] uppercase tracking-[0.28em] text-[#D4AF37] font-medium mb-2">
          Yogi Digital Studio
        </p>

        <h1 className="font-serif text-2xl sm:text-3xl font-semibold text-white mb-2">
          {isSelectionRoute ? 'Open Photo Selection' : 'Open AI Photo Finder'}
        </h1>

        <p className="text-sm text-[#9CA3AF] leading-relaxed mb-5">
          {isSelectionRoute
            ? 'Opening the Yogi Studio app so you can curate and save your event selections seamlessly.'
            : 'Opening the Yogi Studio app for instant face matching, high-res downloads, and live photo alerts.'}
        </p>

        {eventId && (
          <div className="inline-flex items-center gap-2 rounded-full border border-[#D4AF37]/25 bg-[#D4AF37]/10 px-3.5 py-1 text-xs font-medium text-[#E8C84A] mb-6">
            <Smartphone className="w-3.5 h-3.5" />
            <span>Event: {eventId}</span>
          </div>
        )}

        <a
          href={storeUrl}
          className="w-full inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3.5 text-sm font-semibold text-black transition-transform active:scale-[0.99] shadow-lg"
          style={{ background: 'linear-gradient(135deg, #D4AF37, #E8C84A, #D4AF37)' }}
        >
          <span>{mobileOS === 'ios' ? 'Get the iOS App' : 'Get it on Google Play'}</span>
          <ExternalLink className="w-4 h-4" />
        </a>

        <p className="mt-3 text-xs text-[#9CA3AF]/70">
          {alreadyAttemptedRedirect
            ? `Tap above to open ${mobileOS === 'ios' ? 'App Store' : 'Google Play'}, or continue in browser.`
            : `Redirecting to ${mobileOS === 'ios' ? 'App Store' : 'Google Play'}…`}
        </p>

        <div className="mt-6 pt-5 border-t border-white/10">
          <button
            type="button"
            onClick={handleContinueInBrowser}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#9CA3AF] hover:text-white transition-colors underline underline-offset-4 cursor-pointer"
          >
            <span>Continue in browser</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
