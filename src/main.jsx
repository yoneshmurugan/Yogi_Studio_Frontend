import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Capacitor } from '@capacitor/core'
import './index.css'
import App from './App.jsx'
import { ErrorBoundary } from './components/ErrorBoundary.jsx'
import { registerSW } from 'virtual:pwa-register'
import { hydrateAuthStorageFromPreferences } from './lib/api.js'

// Keep web browser tabs synchronized with latest Vercel deploys without trapping old builds
if (!Capacitor.isNativePlatform() && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  const hadController = Boolean(navigator.serviceWorker.controller)
  let refreshing = false

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || refreshing) return
    refreshing = true
    window.location.reload()
  })

  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return
      registration.update().catch(() => {})
      window.addEventListener('focus', () => {
        registration.update().catch(() => {})
      })
    },
  })
}

// Create a client
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5, // 5 minutes (Serverless Cache Rule)
      retry: 1, // Only retry once to avoid aggressive polling
      refetchOnWindowFocus: false, // Don't spam AWS every time they alt-tab back
    },
  },
})

async function bootstrap() {
  await hydrateAuthStorageFromPreferences().catch(() => {})

  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </QueryClientProvider>
      </ErrorBoundary>
    </StrictMode>,
  )
}

bootstrap()
