import React, { Suspense, lazy } from 'react';
import { AuthProvider } from '../context/AuthContext';
import { ProfileSkeleton } from './ProfileSkeleton';
import { PWAInstallBanner } from './PWAInstallBanner';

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

const HomePage = safeLazy(() => import('../pages/HomePage'), 'HomePage');
const AuthPage = safeLazy(() => import('../pages/AuthPage'), 'AuthPage');
const OnboardingPage = safeLazy(() => import('../pages/OnboardingPage'), 'OnboardingPage');
const DashboardPage = safeLazy(() => import('../pages/DashboardPage'), 'DashboardPage');
const ClientPortalPage = safeLazy(() => import('../pages/ClientPortalPage'), 'ClientPortalPage');

export type AuthenticatedView = 'home' | 'auth' | 'onboarding' | 'dashboard' | 'client';

interface AuthenticatedAppProps {
  view: AuthenticatedView;
}

export function AuthenticatedApp({ view }: AuthenticatedAppProps) {
  const renderPage = () => {
    switch (view) {
      case 'home':
        return <HomePage />;
      case 'auth':
        return <AuthPage />;
      case 'onboarding':
        return <OnboardingPage />;
      case 'dashboard':
        return <DashboardPage />;
      case 'client':
        return <ClientPortalPage />;
    }
  };

  return (
    <AuthProvider>
      <Suspense fallback={<ProfileSkeleton />}>{renderPage()}</Suspense>
      <PWAInstallBanner />
    </AuthProvider>
  );
}

export default AuthenticatedApp;
