import { Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useCallback, useEffect, useRef } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { FirebaseMessaging } from '@capacitor-firebase/messaging';
import { StatusBar } from '@capacitor/status-bar';
import Navigation from './components/Navigation/Navigation';
import LandingPage from './components/Landing/LandingPage';
import TestimonialsPage from './components/Landing/TestimonialsPage';
import ContactPage from './components/Landing/ContactPage';
import LoginPage from './components/Login/LoginPage';
import AdminDashboard from './components/Admin/AdminDashboard';
import CustomerPortal from './components/Customer/CustomerPortal';
import ProtectedRoute from './components/ProtectedRoute';
import PrivacyPolicy from './components/Legal/PrivacyPolicy';
import FaceSearch from './components/Customer/FaceSearch';
import AppRedirectGate, { CONTINUE_IN_BROWSER_KEY } from './components/Customer/AppRedirectGate';
import {
  claimDeferredDeepLink,
  markDeferredLinkClaimed,
  normalizeInternalRoute,
  parseDeepLinkToRoute,
} from './lib/installReferrer';
import { registerDevicePushToken } from './lib/pushNotifications';
import {
  CUSTOMER_TOKEN_KEY,
  getValidAdminToken,
  getValidCustomerToken,
  isJwtExpired,
  persistCustomerToken,
  registerCustomerPushToken,
} from './lib/api';

const pageTransition = {
  initial: { opacity: 0, y: 20 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -20 },
  transition: { duration: 0.4, ease: 'easeInOut' },
};

function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const currentRouteRef = useRef(`${location.pathname}${location.search || ''}${location.hash || ''}`);
  const lastDeepLinkRef = useRef({ route: null, at: 0 });
  const checkingLoginRef = useRef(false);

  useEffect(() => {
    currentRouteRef.current = `${location.pathname}${location.search || ''}${location.hash || ''}`;
  }, [location.pathname, location.search, location.hash]);

  useEffect(() => {
    let isMounted = true;
    let backButtonHandle = null;

    const handleBackButton = ({ canGoBack }) => {
      if (!canGoBack || location.pathname === '/') {
        CapacitorApp.exitApp();
      } else {
        navigate(-1);
      }
    };

    // Add listener only if CapacitorApp is available (native mobile)
    CapacitorApp.addListener('backButton', handleBackButton)
      .then((handle) => {
        if (isMounted) {
          backButtonHandle = handle;
        } else {
          handle.remove().catch(() => {});
        }
      })
      .catch(() => {});

    // Hide the native status bar to make the app fully immersive
    StatusBar.hide().catch(() => {});

    return () => {
      isMounted = false;
      if (backButtonHandle) {
        backButtonHandle.remove().catch(() => {});
      }
    };
  }, [location.pathname, navigate]);

  useEffect(() => {
    let isMounted = true;
    let appUrlOpenHandle = null;
    let notifActionHandle = null;

    const navigateToDeepLink = (route) => {
      if (!isMounted || !route) return;
      const now = Date.now();
      if (
        lastDeepLinkRef.current.route === route &&
        now - lastDeepLinkRef.current.at < 1500
      ) {
        return;
      }
      const hasHash = route.includes('#');
      if (currentRouteRef.current === route && !hasHash) return;
      lastDeepLinkRef.current = { route, at: now };
      if (hasHash) {
        navigate(route, { state: { scrollTrigger: now } });
      } else {
        navigate(route);
      }
    };

    const resolvePushRoute = (event) => {
      const notification = event?.notification || {};
      const data = notification?.data && typeof notification.data === 'object' ? notification.data : {};
      const eventId = data.eventId ? String(data.eventId).trim() : '';

      if (data.route) {
        const normalized = normalizeInternalRoute(String(data.route));
        if (normalized) {
          if (eventId && normalized === '/ai-search') {
            return `/ai-search?eventId=${encodeURIComponent(eventId)}`;
          }
          return normalized;
        }
      }

      if (eventId) {
        return `/ai-search?eventId=${encodeURIComponent(eventId)}`;
      }

      const rawLink = notification?.link || data.url;
      if (rawLink) {
        return parseDeepLinkToRoute(String(rawLink));
      }

      return null;
    };

    CapacitorApp.addListener('appUrlOpen', ({ url }) => {
      const route = parseDeepLinkToRoute(url);
      if (route) {
        markDeferredLinkClaimed();
        navigateToDeepLink(route);
      }
    })
      .then((handle) => {
        if (isMounted) {
          appUrlOpenHandle = handle;
        } else {
          handle.remove().catch(() => {});
        }
      })
      .catch(() => {});

    if (Capacitor.isNativePlatform()) {
      registerDevicePushToken()
        .catch(() => {})
        .finally(() => {
          if (getValidCustomerToken()) {
            registerCustomerPushToken().catch(() => {});
          }
        });

      FirebaseMessaging.addListener('notificationActionPerformed', (event) => {
        const route = resolvePushRoute(event);
        if (route) navigateToDeepLink(route);
      })
        .then((handle) => {
          if (isMounted) {
            notifActionHandle = handle;
          } else {
            handle.remove().catch(() => {});
          }
        })
        .catch(() => {});
    }

    (async () => {
      try {
        const launch = await CapacitorApp.getLaunchUrl().catch(() => null);
        const launchRoute = parseDeepLinkToRoute(launch?.url);
        if (launchRoute) {
          await markDeferredLinkClaimed();
          navigateToDeepLink(launchRoute);
          return;
        }
      } catch {
        // Ignore launch URL read errors
      }

      const deferred = await claimDeferredDeepLink().catch(() => ({ route: null }));
      if (deferred?.route) {
        navigateToDeepLink(deferred.route);
      }
    })();

    return () => {
      isMounted = false;
      if (appUrlOpenHandle) {
        appUrlOpenHandle.remove().catch(() => {});
      }
      if (notifActionHandle) {
        notifActionHandle.remove().catch(() => {});
      }
    };
  }, [navigate]);

  const handleNavigateHome = () => {
    navigate('/');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleLogin = async () => {
    if (checkingLoginRef.current) return;
    checkingLoginRef.current = true;

    try {
      let customerToken = getValidCustomerToken();
      if (!customerToken) {
        try {
          const { value } = await Preferences.get({ key: CUSTOMER_TOKEN_KEY });
          if (value && !isJwtExpired(value)) {
            await persistCustomerToken(value);
            customerToken = value;
          } else if (value && isJwtExpired(value)) {
            await Preferences.remove({ key: CUSTOMER_TOKEN_KEY }).catch(() => {});
          }
        } catch {
          // Ignore Preferences errors
        }
      }

      if (customerToken) {
        navigate('/client');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      const adminToken = await getValidAdminToken().catch(() => null);
      if (adminToken) {
        navigate('/admin/overview');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      navigate('/login');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      checkingLoginRef.current = false;
    }
  };

  const handleLoginSuccess = useCallback((role) => {
    if (role === 'admin') {
      navigate('/admin/overview');
    } else {
      if (!Capacitor.isNativePlatform()) {
        try {
          sessionStorage.setItem(CONTINUE_IN_BROWSER_KEY, '1');
        } catch {
          // Ignore storage errors in private mode
        }
      }
      const redirectUrl = sessionStorage.getItem('redirectUrl');
      if (redirectUrl) {
        sessionStorage.removeItem('redirectUrl');
        navigate(redirectUrl);
      } else {
        navigate('/client');
      }
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [navigate]);

  const isFullPage = location.pathname.startsWith('/admin') || location.pathname.startsWith('/client');
  const showNav = !isFullPage;

  return (
    <div className={`${isFullPage ? '' : 'min-h-screen bg-black text-white'}`}>
      {showNav && (
        <Navigation onLogin={handleLogin} onHome={handleNavigateHome} />
      )}

      {isFullPage ? (
        <Routes location={location} key={location.pathname.split('/')[1]}>
          <Route 
            path="/admin/*" 
            element={
              <ProtectedRoute>
                <AdminDashboard />
              </ProtectedRoute>
            } 
          />
          <Route
            path="/client/*"
            element={
              location.pathname.startsWith('/client/photoselection/') ? (
                <AppRedirectGate>
                  <CustomerPortal />
                </AppRedirectGate>
              ) : (
                <CustomerPortal />
              )
            }
          />
        </Routes>
      ) : (
        <AnimatePresence mode="wait">
          <motion.main
            key={location.pathname}
            initial={pageTransition.initial}
            animate={pageTransition.animate}
            exit={pageTransition.exit}
            transition={pageTransition.transition}
          >
            <Routes location={location} key={location.pathname}>
              <Route path="/" element={<LandingPage />} />
              <Route path="/testimonials" element={<TestimonialsPage />} />
              <Route path="/contact" element={<ContactPage />} />
              <Route path="/login" element={<LoginPage onLoginSuccess={handleLoginSuccess} onBack={handleNavigateHome} />} />
              <Route path="/privacy-policy" element={<PrivacyPolicy />} />
              <Route
                path="/ai-search"
                element={
                  <AppRedirectGate>
                    <FaceSearch />
                  </AppRedirectGate>
                }
              />
            </Routes>
          </motion.main>
        </AnimatePresence>
      )}
    </div>
  );
}

export default App;
