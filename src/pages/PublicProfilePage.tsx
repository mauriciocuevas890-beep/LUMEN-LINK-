import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useParams, useSearchParams, useNavigate } from 'react-router-dom';
import { UserProfile, LinkItem, ClientProfile, CachedProfileEntry } from '../types';
import { ProfileView } from '../components/ProfileView';
import { ProfileSkeleton } from '../components/ProfileSkeleton';
import { PullToRefresh } from '../components/PullToRefresh';
import { Compass } from 'lucide-react';
import {
  sanitizeUsername,
  getCachedProfileSync,
  getCachedProfileAsync,
  persistProfileCache,
  prefetchProfileData,
} from '../utils/profilePrefetch';

type Unsubscribe = () => void;

export function PublicProfilePage() {
  const { username } = useParams<{ username: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  // Target handle from path param or query params (?u=..., ?username=..., ?p=..., ?profile=...)
  const targetUsername =
    username ||
    searchParams.get('u') ||
    searchParams.get('username') ||
    searchParams.get('p') ||
    searchParams.get('profile') ||
    searchParams.get('client') ||
    '';

  const cleanUsername = sanitizeUsername(targetUsername);

  // Synchronous cache hit (from memory or localStorage)
  const initialCache = cleanUsername ? getCachedProfileSync(cleanUsername) : null;

  const [profile, setProfile] = useState<UserProfile | null>(() => {
    return initialCache ? initialCache.profile : null;
  });

  const [links, setLinks] = useState<LinkItem[]>(() => {
    return initialCache ? initialCache.links : [];
  });

  // Track whether links have completed their initial network or cache resolution
  const [linksLoading, setLinksLoading] = useState<boolean>(() => {
    return !initialCache;
  });

  // If cached, render immediately (0ms). If cold first visit, show skeleton while fetching.
  const [loading, setLoading] = useState<boolean>(() => {
    return !initialCache;
  });
  const [notFound, setNotFound] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(() => {
    return initialCache ? new Date(initialCache.timestamp) : null;
  });

  const unsubProfileRef = useRef<Unsubscribe | null>(null);
  const unsubLinksRef = useRef<Unsubscribe | null>(null);
  const liveTimerRef = useRef<number | null>(null);
  const loadSeqRef = useRef(0);
  const profileRef = useRef<UserProfile | null>(profile);

  useEffect(() => {
    profileRef.current = profile;
  }, [profile]);

  // Persistent IndexedDB Layer (Tier 3): Instant cache hydration on iOS if not in memory/localStorage
  useEffect(() => {
    if (!initialCache && cleanUsername) {
      let isMounted = true;
      getCachedProfileAsync(cleanUsername)
        .then((idbHit) => {
          if (isMounted && idbHit && idbHit.profile) {
            setProfile((prev) => prev || idbHit.profile);
            setLinks((prev) => (prev.length > 0 ? prev : idbHit.links || []));
            setLinksLoading(false);
            setLoading(false);
            setLastUpdated((prev) => prev || new Date(idbHit.timestamp));
          }
        })
        .catch(() => {});
      return () => {
        isMounted = false;
      };
    }
  }, [cleanUsername, initialCache]);

  const cleanupListeners = useCallback(() => {
    if (liveTimerRef.current !== null) {
      window.clearTimeout(liveTimerRef.current);
      liveTimerRef.current = null;
    }
    if (unsubProfileRef.current) {
      unsubProfileRef.current();
      unsubProfileRef.current = null;
    }
    if (unsubLinksRef.current) {
      unsubLinksRef.current();
      unsubLinksRef.current = null;
    }
  }, []);

  const attachLiveListeners = useCallback(
    async (entry: CachedProfileEntry, expectedSeq: number) => {
      try {
        const [{ doc, collection, query, where, onSnapshot }, { db }] = await Promise.all([
          import('firebase/firestore'),
          import('../firebase/config'),
        ]);

        if (expectedSeq !== loadSeqRef.current) return;

        const { docSource, profileId, userUid } = entry;

        if (docSource === 'profiles' && profileId) {
          const profileDocRef = doc(db, 'profiles', profileId);
          unsubProfileRef.current = onSnapshot(
            profileDocRef,
            (snap) => {
              if (snap.exists()) {
                const clientData = snap.data() as ClientProfile;
                setProfile((prev) => ({
                  uid: clientData.ownerUid || prev?.uid || 'client',
                  username: clientData.username || prev?.username || cleanUsername,
                  email: prev?.email || '',
                  displayName: clientData.displayName || clientData.clientName || prev?.displayName || '',
                  bio: clientData.bio,
                  avatarUrl: clientData.avatarUrl,
                  customDomain: clientData.customDomain ?? prev?.customDomain,
                  theme_preferences: clientData.theme_preferences,
                  vcard_details: clientData.vcard_details,
                  modules: clientData.modules,
                  language: clientData.language ?? prev?.language,
                }));
                setLastUpdated(new Date());
              }
            },
            (err) => {
              console.warn('Real-time profile listener notice (handled):', err);
            }
          );
        } else if (docSource === 'users' && userUid) {
          const userDocRef = doc(db, 'users', userUid);
          unsubProfileRef.current = onSnapshot(
            userDocRef,
            (snap) => {
              if (snap.exists()) {
                const uData = snap.data() as UserProfile;
                setProfile((prev) => ({
                  ...prev,
                  ...uData,
                  uid: uData.uid || snap.id,
                  username: uData.username || prev?.username || cleanUsername,
                }));
                setLastUpdated(new Date());
              }
            },
            (err) => {
              console.warn('Real-time user listener notice (handled):', err);
            }
          );
        }

        const linksRef = collection(db, 'links');
        let linksQuery;
        if (profileId && profileId !== 'main') {
          linksQuery = query(linksRef, where('profileId', '==', profileId));
        } else if (userUid && userUid !== 'client') {
          linksQuery = query(linksRef, where('uid', '==', userUid));
        }

        if (linksQuery) {
          unsubLinksRef.current = onSnapshot(
            linksQuery,
            (snapshot) => {
              const fetchedLinks: LinkItem[] = [];
              snapshot.forEach((d) => {
                const data = d.data() as Omit<LinkItem, 'id'>;
                if (profileId && profileId !== 'main') {
                  fetchedLinks.push({ id: d.id, ...data });
                } else {
                  const linkProfileId = data.profileId || 'main';
                  if (linkProfileId === 'main') {
                    fetchedLinks.push({ id: d.id, ...data });
                  }
                }
              });

              fetchedLinks.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
              setLinks(fetchedLinks);
              setLinksLoading(false);
              setLastUpdated(new Date());

              const latestProfile = profileRef.current || entry.profile;
              if (latestProfile && docSource) {
                persistProfileCache(cleanUsername, {
                  profile: latestProfile,
                  links: fetchedLinks,
                  docSource,
                  userUid: userUid || 'client',
                  profileId,
                  timestamp: Date.now(),
                });
              }
            },
            (err) => {
              console.warn('Real-time links listener notice (handled):', err);
              setLinksLoading(false);
            }
          );
        }
      } catch (err) {
        console.warn('Deferred real-time listeners skipped:', err);
      }
    },
    [cleanUsername]
  );

  const loadPublicData = useCallback(
    async (isRefresh = false) => {
      const currentSeq = ++loadSeqRef.current;

      if (!cleanUsername) {
        setNotFound(true);
        setLoading(false);
        setLinksLoading(false);
        return;
      }

      // Avoid querying Firestore for browser asset requests (favicon.ico, manifest, etc.)
      if (/\.(png|jpe?g|gif|svg|ico|json|webmanifest|xml|txt|js|css|map)$/i.test(cleanUsername)) {
        setNotFound(true);
        setLoading(false);
        setLinksLoading(false);
        return;
      }

      cleanupListeners();

      // Redirect reserved system routes if they accidentally hit this wildcard
      if (['client', 'cliente', 'clientes', 'portal', 'perfil'].includes(cleanUsername)) {
        navigate('/client', { replace: true });
        return;
      }
      if (['dashboard', 'admin'].includes(cleanUsername)) {
        navigate('/dashboard', { replace: true });
        return;
      }
      if (['auth', 'login', 'signup'].includes(cleanUsername)) {
        navigate('/auth', { replace: true });
        return;
      }

      if (!isRefresh && !profileRef.current) {
        setLoading(true);
      }

      try {
        // Ultra-fast HTTP/2 REST lookup (bypasses iOS Safari WebChannel/LongPolling stall)
        const result = await prefetchProfileData(cleanUsername, {
          forceRefresh: isRefresh,
          onProfileReady: (partial) => {
            if (currentSeq !== loadSeqRef.current) return;
            setNotFound(false);
            setProfile(partial.profile);
            setLoading(false);
          },
        });

        if (currentSeq !== loadSeqRef.current) return;

        if (!result) {
          if (!isRefresh && !profileRef.current) {
            setNotFound(true);
          }
          setLoading(false);
          setLinksLoading(false);
          return;
        }

        setNotFound(false);
        setLinks(result.links);
        setProfile(result.profile);
        setLinksLoading(false);
        setLoading(false);
        setLastUpdated(new Date(result.timestamp));

        // Defer real-time Firestore SDK connection until after card is painted & interactive on iOS
        liveTimerRef.current = window.setTimeout(() => {
          if (currentSeq === loadSeqRef.current) {
            void attachLiveListeners(result, currentSeq);
          }
        }, 1200);
      } catch (err) {
        console.error('Error fetching public profile:', err);
        if (currentSeq === loadSeqRef.current && !isRefresh && !profileRef.current) {
          setNotFound(true);
          setLoading(false);
          setLinksLoading(false);
        }
      }
    },
    [cleanUsername, navigate, cleanupListeners, attachLiveListeners]
  );

  useEffect(() => {
    void loadPublicData(false);
    return () => {
      loadSeqRef.current += 1;
      cleanupListeners();
    };
  }, [loadPublicData, cleanupListeners]);

  // Pull-to-refresh callback triggered by user gesture
  const handlePullToRefresh = async () => {
    await loadPublicData(true);
  };

  // Sync document title with profile name for rich browser tabs & bookmarks
  useEffect(() => {
    if (profile?.displayName || profile?.username) {
      const name = profile.displayName || profile.username;
      document.title = `${name} • Tarjeta Digital`;
    }
  }, [profile?.displayName, profile?.username]);

  // Loading skeleton state - Smooth, high-fidelity placeholder layout while fetching data
  if (loading) {
    return <ProfileSkeleton handle={targetUsername || username} />;
  }

  // Not Found State - Clean, friendly, with zero promotional watermark or "Create your own" ads
  if (notFound || !profile) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col items-center justify-center p-6 selection:bg-sky-500 selection:text-white">
        <div className="max-w-md w-full bg-slate-900/90 border border-slate-800 rounded-3xl p-8 text-center shadow-2xl backdrop-blur-xl space-y-6">
          <div className="w-16 h-16 rounded-2xl bg-slate-800/80 border border-slate-700/60 flex items-center justify-center text-slate-400 mx-auto">
            <Compass className="w-8 h-8 text-amber-400" />
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl font-extrabold text-white">Perfil No Encontrado</h1>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              El perfil o tarjeta digital <span className="font-mono text-amber-400 font-bold">@{targetUsername || username}</span> no existe o la dirección web es incorrecta.
            </p>
          </div>

          <div className="pt-2">
            <p className="text-xs text-slate-500">
              Verifica que la dirección compartida no contenga errores de escritura.
            </p>
          </div>
        </div>
      </div>
    );
  }

  // Render Full Public Profile View with Pull-To-Refresh gesture support
  return (
    <PullToRefresh
      onRefresh={handlePullToRefresh}
      lastUpdated={lastUpdated}
      className="min-h-screen w-full relative"
    >
      <ProfileView profile={profile} links={links} isPreview={false} isLinksLoading={linksLoading} />
    </PullToRefresh>
  );
}
