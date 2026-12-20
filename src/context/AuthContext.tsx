import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { auth, authFetch, logOut, signInWithGoogle } from '../lib/firebase.ts';
import type { UserPreferences } from '../shared/types.ts';

interface AuthContextValue {
  firebaseUser: FirebaseUser | null;
  profile: UserPreferences | null;
  loading: boolean;
  authError: string | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  updatePreferences: (patch: Partial<UserPreferences>) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<UserPreferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  // Sync Tailwind dark class on <html>
  const applyThemeClass = useCallback((theme: 'dark' | 'light') => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, []);

  const syncProfile = useCallback(async () => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    try {
      const res = await authFetch('/api/auth/me', { signal: controller.signal });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Could not load account.');
      }
      const data = await res.json();
      setProfile(data.user);
      applyThemeClass(data.user.readingTheme === 'light' ? 'light' : 'dark');
      setAuthError(null);
    } catch (err) {
      console.error('Failed to sync profile:', err);
      if (!(err instanceof Error && err.name === 'AbortError')) {
        setAuthError(err instanceof Error ? err.message : 'Unable to connect to your account.');
      }
    } finally {
      window.clearTimeout(timer);
    }
  }, [applyThemeClass]);

  useEffect(() => {
    let resolved = false;
    const safetyTimer = window.setTimeout(() => {
      if (!resolved) setLoading(false);
    }, 3000);

    const unsubscribe = onAuthStateChanged(auth, (user) => {
      resolved = true;
      window.clearTimeout(safetyTimer);
      setFirebaseUser(user);
      if (user) {
        void syncProfile();
      } else {
        setProfile(null);
        applyThemeClass('dark');
      }
      setLoading(false);
    });
    return () => {
      window.clearTimeout(safetyTimer);
      unsubscribe();
    };
  }, [syncProfile, applyThemeClass]);

  const signIn = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      console.error('Sign in failed:', err);
      const message =
        err instanceof Error ? err.message : 'Sign-in could not be completed. Please try again.';
      setAuthError(message);
    }
  }, []);

  const signOut = useCallback(async () => {
    await logOut();
    setProfile(null);
  }, []);

  const updatePreferences = useCallback(
    async (patch: Partial<UserPreferences>) => {
      if (!profile) return;
      const optimistic: UserPreferences = { ...profile, ...patch };
      setProfile(optimistic);
      if (patch.readingTheme) {
        applyThemeClass(patch.readingTheme);
      }
      try {
        const res = await authFetch('/api/preferences', {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
        if (res.ok) {
          const data = await res.json();
          setProfile(data.user);
        }
      } catch (err) {
        console.error('Failed to persist preference:', err);
      }
    },
    [profile, applyThemeClass],
  );

  return (
    <AuthContext.Provider
      value={{ firebaseUser, profile, loading, authError, signIn, signOut, updatePreferences }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
