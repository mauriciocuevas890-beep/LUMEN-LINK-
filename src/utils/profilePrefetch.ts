import { UserProfile, LinkItem, ClientProfile, ThemePreferences, CachedProfileEntry } from '../types';
import { getIdbProfile, setIdbProfile } from './localProfileDb';
import { restGetDocument, restRunFieldEqualsQuery, restListCollection } from './firestoreRest';

export type { CachedProfileEntry };

const CACHE_PREFIX = 'lumen_profile_v2_';
const MAX_LOCALSTORAGE_CHARS = 380_000;

// 1. High-speed in-memory store for instantaneous intra-session hits
const memoryStore = new Map<string, CachedProfileEntry>();

// In-flight network deduplicator so early prefetch + component mount merge into 1 request
const inFlightRequests = new Map<string, Promise<CachedProfileEntry | null>>();
const inFlightPartialStore = new Map<string, CachedProfileEntry>();
const inFlightProfileListeners = new Map<string, Set<(partial: CachedProfileEntry) => void>>();

const RESERVED_HANDLES = new Set([
  'client',
  'cliente',
  'clientes',
  'dashboard',
  'admin',
  'auth',
  'login',
  'signup',
  'onboarding',
  'portal',
  'perfil',
  'c',
  'configurar',
  'setup',
]);

// Helper to sanitize handles
export function sanitizeUsername(raw: string): string {
  if (!raw) return '';
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw).trim();
  } catch {
    decoded = raw.trim();
  }
  return decoded.replace(/^@/, '').toLowerCase().trim();
}

function mapClientToUserProfile(clientData: ClientProfile, clean: string): UserProfile {
  return {
    uid: clientData.ownerUid || 'client',
    username: clientData.username || clean,
    email: '',
    displayName: clientData.displayName || clientData.clientName,
    bio: clientData.bio,
    avatarUrl: clientData.avatarUrl,
    customDomain: clientData.customDomain,
    theme_preferences: clientData.theme_preferences,
    vcard_details: clientData.vcard_details,
    modules: clientData.modules,
    language: clientData.language,
  };
}

// 2. Synchronous optimistic/stale cache reader (0ms latency from RAM or localStorage)
export function getCachedProfileSync(rawUsername: string): CachedProfileEntry | null {
  const clean = sanitizeUsername(rawUsername);
  if (!clean) return null;

  // Tier 1: In-memory RAM
  const memoryHit = memoryStore.get(clean);
  if (memoryHit) {
    return memoryHit;
  }

  // Tier 2: Persistent localStorage (also support legacy sessionStorage if present)
  try {
    const raw =
      localStorage.getItem(`${CACHE_PREFIX}${clean}`) ||
      sessionStorage.getItem(`${CACHE_PREFIX}${clean}`);
    if (raw) {
      const parsed = JSON.parse(raw) as CachedProfileEntry;
      if (parsed && parsed.profile) {
        memoryStore.set(clean, parsed);
        return parsed;
      }
    }
  } catch (e) {
    console.warn('Cache read error:', e);
  }

  return null;
}

// 2b. Asynchronous Tiered cache reader (RAM -> localStorage -> IndexedDB)
export async function getCachedProfileAsync(rawUsername: string): Promise<CachedProfileEntry | null> {
  const syncHit = getCachedProfileSync(rawUsername);
  if (syncHit) return syncHit;

  const clean = sanitizeUsername(rawUsername);
  if (!clean) return null;

  try {
    // Tier 3: IndexedDB (High-capacity persistent offline store on iOS)
    const idbHit = await getIdbProfile(clean);
    if (idbHit && idbHit.profile) {
      memoryStore.set(clean, idbHit);
      try {
        const serialized = JSON.stringify(idbHit);
        if (serialized.length < MAX_LOCALSTORAGE_CHARS) {
          localStorage.setItem(`${CACHE_PREFIX}${clean}`, serialized);
        }
      } catch (_) {}
      return idbHit;
    }
  } catch (idbErr) {
    console.warn('IndexedDB read fallback notice:', idbErr);
  }

  return null;
}

// 3. Save profile and links non-blockingly across Memory (L1), localStorage (L2), and IndexedDB (L3)
export function persistProfileCache(cleanUsername: string, entry: CachedProfileEntry): void {
  const clean = sanitizeUsername(cleanUsername);
  if (!clean || !entry.profile) return;

  // Tier 1: In-memory store
  memoryStore.set(clean, entry);

  // Tier 2: localStorage only when lightweight (<380KB) to avoid blocking iOS main thread or exceeding quota
  try {
    const serialized = JSON.stringify(entry);
    if (serialized.length < MAX_LOCALSTORAGE_CHARS) {
      localStorage.setItem(`${CACHE_PREFIX}${clean}`, serialized);
    } else {
      // Remove stale lightweight copy if profile grew large with embedded photos; IDB handles large payloads
      try {
        localStorage.removeItem(`${CACHE_PREFIX}${clean}`);
      } catch (_) {}
    }
  } catch (e) {
    console.warn('Storage quota warning (IndexedDB handles large payloads):', e);
  }

  // Tier 3: Defer IndexedDB write slightly so initial paint/interaction never contends with IDB transaction
  setTimeout(() => {
    try {
      setIdbProfile(clean, entry).catch((err) => {
        console.warn('Background IndexedDB write notice:', err);
      });
    } catch (idbErr) {
      console.warn('IndexedDB put exception:', idbErr);
    }
  }, 0);
}

// 4. Default theme for optimistic UI render
export const defaultOptimisticTheme: ThemePreferences = {
  bgColor: '#020617',
  cardBgColor: '#0f172a',
  cardTextColor: '#f8fafc',
  cardBorderColor: '#1e293b',
  fontStyle: 'sans',
  buttonStyle: 'rounded-lg',
  buttonVariant: 'filled',
  accentColor: '#38bdf8',
};

// 5. Generate an optimistic placeholder profile while background fetch finishes
export function createOptimisticProfile(rawUsername: string): UserProfile {
  const clean = sanitizeUsername(rawUsername);
  const formattedName = clean
    ? clean.charAt(0).toUpperCase() + clean.slice(1).replace(/[-_.]/g, ' ')
    : 'Cargando...';

  return {
    uid: 'optimistic_pending',
    username: clean,
    displayName: formattedName,
    email: '',
    bio: '',
    theme_preferences: defaultOptimisticTheme,
    vcard_details: {
      fullName: formattedName,
      enabled: false,
      showQuickCall: false,
      showQrButton: false,
    },
    modules: {},
    isOptimistic: true,
  };
}

export interface PrefetchOptions {
  forceRefresh?: boolean;
  onProfileReady?: (partial: CachedProfileEntry) => void;
}

// 6. Ultra-fast HTTP/2 Firestore REST prefetcher (bypasses iOS Safari WebChannel handshake stall)
export async function prefetchProfileData(
  rawUsername: string,
  options?: PrefetchOptions
): Promise<CachedProfileEntry | null> {
  const clean = sanitizeUsername(rawUsername);
  if (!clean) return null;

  if (
    RESERVED_HANDLES.has(clean) ||
    /\.(png|jpe?g|gif|svg|ico|json|webmanifest|xml|txt|js|css|map)$/i.test(clean)
  ) {
    return null;
  }

  const forceRefresh = Boolean(options?.forceRefresh);
  const onProfileReady = options?.onProfileReady;

  // Deduplicate concurrent requests (e.g. initEarlyProfilePrefetch + PublicProfilePage mount)
  if (!forceRefresh && inFlightRequests.has(clean)) {
    const existingPartial = inFlightPartialStore.get(clean);
    if (existingPartial && onProfileReady) {
      onProfileReady(existingPartial);
    } else if (onProfileReady) {
      let listeners = inFlightProfileListeners.get(clean);
      if (!listeners) {
        listeners = new Set();
        inFlightProfileListeners.set(clean, listeners);
      }
      listeners.add(onProfileReady);
    }
    return inFlightRequests.get(clean)!;
  }

  if (onProfileReady) {
    let listeners = inFlightProfileListeners.get(clean);
    if (!listeners) {
      listeners = new Set();
      inFlightProfileListeners.set(clean, listeners);
    }
    listeners.add(onProfileReady);
  }

  const notifyPartialReady = (partial: CachedProfileEntry) => {
    inFlightPartialStore.set(clean, partial);
    const listeners = inFlightProfileListeners.get(clean);
    if (listeners) {
      listeners.forEach((cb) => {
        try {
          cb(partial);
        } catch (_) {}
      });
    }
  };

  const fetchPromise = (async (): Promise<CachedProfileEntry | null> => {
    try {
      let userUid: string | null = null;
      let profileId: string | null = null;
      let loadedProfile: UserProfile | null = null;
      let docSource: 'profiles' | 'users' | null = null;
      let speculativeLinksPromise: Promise<Array<{ id: string; data: Omit<LinkItem, 'id'> }>> | null = null;

      // SINGLE PARALLEL BURST: Resolve direct IDs, username index, and username field queries together
      const [
        profileDirectRes,
        profilesQueryRes,
        usernameSnapRes,
        userDirectRes,
        usersQueryRes,
      ] = await Promise.allSettled([
        restGetDocument<ClientProfile>('profiles', clean),
        restRunFieldEqualsQuery<ClientProfile>('profiles', 'username', clean, 1),
        restGetDocument<Record<string, any>>('usernames', clean),
        restGetDocument<UserProfile>('users', clean),
        restRunFieldEqualsQuery<UserProfile>('users', 'username', clean, 1),
      ]);

      // 1. Direct doc in 'profiles'
      if (profileDirectRes.status === 'fulfilled' && profileDirectRes.value) {
        const clientData = profileDirectRes.value.data;
        profileId = profileDirectRes.value.id;
        userUid = clientData.ownerUid || 'client';
        docSource = 'profiles';
        loadedProfile = mapClientToUserProfile(clientData, clean);
      }

      // 2. Query match in 'profiles'
      if (
        !loadedProfile &&
        profilesQueryRes.status === 'fulfilled' &&
        profilesQueryRes.value.length > 0
      ) {
        const docHit = profilesQueryRes.value[0];
        const clientData = docHit.data;
        profileId = docHit.id;
        userUid = clientData.ownerUid || 'client';
        docSource = 'profiles';
        loadedProfile = mapClientToUserProfile(clientData, clean);
      }

      // 3. Direct doc in 'users'
      if (!loadedProfile && userDirectRes.status === 'fulfilled' && userDirectRes.value) {
        const uData = userDirectRes.value.data;
        userUid = uData.uid || userDirectRes.value.id;
        docSource = 'users';
        loadedProfile = {
          ...uData,
          uid: userUid,
          username: uData.username || clean,
        };
      }

      // 4. Query match in 'users'
      if (
        !loadedProfile &&
        usersQueryRes.status === 'fulfilled' &&
        usersQueryRes.value.length > 0
      ) {
        const docHit = usersQueryRes.value[0];
        const uData = docHit.data;
        userUid = uData.uid || docHit.id;
        docSource = 'users';
        loadedProfile = {
          ...uData,
          uid: userUid,
          username: uData.username || clean,
        };
      }

      // 5. Fast username pointer index ('usernames/{clean}') — fetch profile AND links in parallel
      if (!loadedProfile && usernameSnapRes.status === 'fulfilled' && usernameSnapRes.value) {
        const unameData = usernameSnapRes.value.data;
        const targetProfileId: string | null =
          typeof unameData?.profileId === 'string' && unameData.profileId ? unameData.profileId : null;
        const targetUid: string | null =
          typeof unameData?.uid === 'string' && unameData.uid ? unameData.uid : null;

        if (targetProfileId) {
          // Start fetching links at the exact same moment as the profile doc
          speculativeLinksPromise = restRunFieldEqualsQuery<Omit<LinkItem, 'id'>>(
            'links',
            'profileId',
            targetProfileId
          ).catch(() => []);

          try {
            const pHit = await restGetDocument<ClientProfile>('profiles', targetProfileId);
            if (pHit) {
              profileId = pHit.id;
              userUid = pHit.data.ownerUid || targetUid || 'client';
              docSource = 'profiles';
              loadedProfile = mapClientToUserProfile(pHit.data, clean);
            }
          } catch (e) {
            console.warn('Index profile resolve error:', e);
          }
        }

        if (!loadedProfile && targetUid) {
          if (!speculativeLinksPromise) {
            speculativeLinksPromise = restRunFieldEqualsQuery<Omit<LinkItem, 'id'>>(
              'links',
              'uid',
              targetUid
            ).catch(() => []);
          }

          try {
            const uHit = await restGetDocument<UserProfile>('users', targetUid);
            if (uHit) {
              const resolvedUid = uHit.data.uid || targetUid;
              userUid = resolvedUid;
              docSource = 'users';
              loadedProfile = {
                ...uHit.data,
                uid: resolvedUid,
                username: uHit.data.username || clean,
              };
            }
          } catch (e) {
            console.warn('Index user resolve error:', e);
          }
        }
      }

      // 6. Rare fallback scan ONLY if all targeted REST lookups missed (casing/clientName fallback)
      if (!loadedProfile) {
        try {
          const [allProfilesRes, allUsersRes] = await Promise.allSettled([
            restListCollection<ClientProfile>('profiles', 100),
            restListCollection<UserProfile>('users', 100),
          ]);

          if (allProfilesRes.status === 'fulfilled') {
            for (const docHit of allProfilesRes.value) {
              const d = docHit.data;
              const u = (d.username || '').toLowerCase().trim();
              const cn = (d.clientName || '').toLowerCase().trim();
              const dn = (d.displayName || '').toLowerCase().trim();

              if (
                u === clean ||
                docHit.id.toLowerCase() === clean ||
                (cn && (cn === clean || cn.replace(/\s+/g, '') === clean)) ||
                (dn && (dn === clean || dn.replace(/\s+/g, '') === clean))
              ) {
                profileId = docHit.id;
                userUid = d.ownerUid || 'client';
                docSource = 'profiles';
                loadedProfile = mapClientToUserProfile(d, clean);
                break;
              }
            }
          }

          if (!loadedProfile && allUsersRes.status === 'fulfilled') {
            for (const docHit of allUsersRes.value) {
              const uData = docHit.data;
              const u = (uData.username || '').toLowerCase().trim();
              const dn = (uData.displayName || '').toLowerCase().trim();

              if (
                u === clean ||
                docHit.id.toLowerCase() === clean ||
                (dn && dn === clean)
              ) {
                userUid = uData.uid || docHit.id;
                docSource = 'users';
                loadedProfile = {
                  ...uData,
                  uid: userUid,
                  username: uData.username || clean,
                };
                break;
              }
            }
          }
        } catch (fallbackErr) {
          console.warn('Collection fallback scan error:', fallbackErr);
        }
      }

      if (!loadedProfile) {
        return null;
      }

      userUid = userUid || loadedProfile.uid || 'client';

      // Notify UI immediately so header/avatar/theme/vCard paint BEFORE links finish loading
      notifyPartialReady({
        profile: loadedProfile,
        links: [],
        docSource: docSource || 'profiles',
        userUid,
        profileId,
        timestamp: Date.now(),
      });

      // Fetch links via fast HTTP/2 REST API (or await the speculative request already in flight)
      const links: LinkItem[] = [];
      try {
        if (profileId && profileId !== 'main') {
          const linkDocs = speculativeLinksPromise
            ? await speculativeLinksPromise
            : await restRunFieldEqualsQuery<Omit<LinkItem, 'id'>>('links', 'profileId', profileId);

          for (const d of linkDocs) {
            links.push({ id: d.id, ...d.data });
          }
        }

        if (links.length === 0 && userUid && userUid !== 'client') {
          const uLinkDocs =
            !profileId && speculativeLinksPromise
              ? await speculativeLinksPromise
              : await restRunFieldEqualsQuery<Omit<LinkItem, 'id'>>('links', 'uid', userUid);

          for (const d of uLinkDocs) {
            const data = d.data;
            const linkProfileId = data.profileId || 'main';
            if (profileId && profileId !== 'main') {
              if (linkProfileId === profileId) {
                links.push({ id: d.id, ...data });
              }
            } else if (linkProfileId === 'main') {
              links.push({ id: d.id, ...data });
            }
          }
        }

        links.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      } catch (linkErr) {
        console.warn('Prefetch links error:', linkErr);
      }

      const result: CachedProfileEntry = {
        profile: loadedProfile,
        links,
        docSource: docSource || 'profiles',
        userUid,
        profileId,
        timestamp: Date.now(),
      };

      persistProfileCache(clean, result);
      return result;
    } catch (err) {
      console.error('Prefetch profile failed:', err);
      return null;
    } finally {
      inFlightRequests.delete(clean);
      inFlightPartialStore.delete(clean);
      inFlightProfileListeners.delete(clean);
    }
  })();

  inFlightRequests.set(clean, fetchPromise);
  return fetchPromise;
}

// 7. Early initialization hook to start network fetch immediately before React mounts
export function initEarlyProfilePrefetch(): void {
  if (typeof window === 'undefined') return;

  try {
    const pathname = window.location.pathname;
    const parts = pathname.split('/').filter(Boolean);
    let targetHandle: string | null = null;

    if (parts.length === 1) {
      const first = parts[0];
      if (first.startsWith('@')) {
        targetHandle = first.slice(1);
      } else if (!RESERVED_HANDLES.has(first.toLowerCase())) {
        targetHandle = first;
      }
    } else if (parts.length >= 2 && ['u', 'user', 'profile', 'p'].includes(parts[0].toLowerCase())) {
      targetHandle = parts[1];
    } else if (parts.length === 0 && window.location.search) {
      const params = new URLSearchParams(window.location.search);
      targetHandle =
        params.get('u') ||
        params.get('username') ||
        params.get('p') ||
        params.get('profile') ||
        params.get('client');
    }

    if (targetHandle) {
      // Fire network fetch synchronously right now in parallel with React boot
      void prefetchProfileData(targetHandle);
    }
  } catch (e) {
    console.warn('Early prefetch init error:', e);
  }
}
