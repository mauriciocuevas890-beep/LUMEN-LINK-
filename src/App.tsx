import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useSearchParams } from 'react-router-dom';
import { PublicProfilePage } from './pages/PublicProfilePage';
import { ProfileSkeleton } from './components/ProfileSkeleton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ErrorBoundary } from './components/ErrorBoundary';

/**
 * Safe lazy loader with auto-retry and multi-export fallback.
 * Prevents "Failed to fetch dynamically imported module" errors when
 * browser caches stale chunks or when Vite re-indexes modules during development.
 */
function safeLazy<T extends React.ComponentType<any>>(
  factory: () => Promise<any>,
  componentName?: string
) {
  return lazy(async () => {
    const maxRetries = 3;
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const mod = await factory();
        const Component = componentName
          ? mod[componentName] || mod.default
          : mod.default || mod[Object.keys(mod)[0]];

        if (!Component) {
          throw new Error(`Component ${componentName || 'default'} not found in module`);
        }
        return { default: Component as T };
      } catch (err) {
        if (attempt >= maxRetries) {
          console.error(`Failed to load dynamic module after ${maxRetries} attempts:`, err);
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
      }
    }
    throw new Error('Module import failed');
  });
}

// Lazy-load AuthProvider + dashboard/management routes only when visited
const AuthenticatedApp = safeLazy(() => import('./components/AuthenticatedApp'), 'AuthenticatedApp');
const ClientSetupPage = safeLazy(() => import('./pages/ClientSetupPage'), 'ClientSetupPage');

// Serve query-param NFC links (/?u=..., /?username=...) directly without booting AuthProvider
function RootRoute() {
  const [searchParams] = useSearchParams();
  const queryUsername =
    searchParams.get('u') ||
    searchParams.get('username') ||
    searchParams.get('profile') ||
    searchParams.get('p') ||
    searchParams.get('client');

  if (queryUsername && queryUsername.trim()) {
    return <PublicProfilePage />;
  }

  return <AuthenticatedApp view="home" />;
}

export default function App() {
  return (
    <BrowserRouter>
      <ErrorBoundary>
        <Suspense fallback={<ProfileSkeleton />}>
          <Routes>
            {/* Landing or instant query-param public profile (?u=...) */}
            <Route path="/" element={<RootRoute />} />

            {/* Authentication & Onboarding (lazy-loaded with AuthProvider) */}
            <Route path="/auth" element={<AuthenticatedApp view="auth" />} />
            <Route path="/onboarding" element={<AuthenticatedApp view="onboarding" />} />

            {/* Private Admin Dashboard (Master view of all client profiles) */}
            <Route path="/dashboard" element={<AuthenticatedApp view="dashboard" />} />
            <Route path="/admin" element={<AuthenticatedApp view="dashboard" />} />

            {/* Client Dedicated Page */}
            <Route path="/client/:clientId" element={<AuthenticatedApp view="client" />} />
            <Route path="/client" element={<AuthenticatedApp view="client" />} />
            <Route path="/cliente/:clientId" element={<AuthenticatedApp view="client" />} />
            <Route path="/cliente" element={<AuthenticatedApp view="client" />} />
            <Route path="/clientes/:clientId" element={<AuthenticatedApp view="client" />} />
            <Route path="/clientes" element={<AuthenticatedApp view="client" />} />
            <Route path="/portal/:clientId" element={<AuthenticatedApp view="client" />} />
            <Route path="/portal" element={<AuthenticatedApp view="client" />} />
            <Route path="/perfil/:clientId" element={<AuthenticatedApp view="client" />} />
            <Route path="/perfil" element={<AuthenticatedApp view="client" />} />
            <Route path="/c/:clientId" element={<AuthenticatedApp view="client" />} />
            <Route path="/c" element={<AuthenticatedApp view="client" />} />

            {/* Guided Client Self-Setup Link (Token-Gated, No Account Required) */}
            <Route path="/configurar/:token" element={<ClientSetupPage />} />
            <Route path="/setup/:token" element={<ClientSetupPage />} />

            {/* Public Profile Routes (zero AuthProvider overhead, instant REST hydration) */}
            <Route path="/u/:username" element={<PublicProfilePage />} />
            <Route path="/user/:username" element={<PublicProfilePage />} />
            <Route path="/profile/:username" element={<PublicProfilePage />} />
            <Route path="/p/:username" element={<PublicProfilePage />} />
            <Route path="/@:username" element={<PublicProfilePage />} />
            <Route path="/:username" element={<PublicProfilePage />} />

            {/* Catch-all redirect */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </ErrorBoundary>

      <OfflineIndicator />
    </BrowserRouter>
  );
}
