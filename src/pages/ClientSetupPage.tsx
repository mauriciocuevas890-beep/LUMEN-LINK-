import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  doc,
  getDoc,
  collection,
  query,
  where,
  getDocs,
  writeBatch,
} from 'firebase/firestore';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  ExternalLink,
  Globe,
  Image as ImageIcon,
  Link2,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  Palette,
  Phone,
  Plus,
  RefreshCw,
  Save,
  Smartphone,
  Star,
  Trash2,
  Upload,
  User,
  X,
  ArrowUp,
  ArrowDown,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { db } from '../firebase/config';
import {
  ClientProfile,
  LinkItem,
  SetupInvite,
  ThemePreferences,
  UserProfile,
  VCardDetails,
} from '../types';
import { THEME_PRESETS, DEFAULT_THEME } from '../utils/themePresets';
import { ProfileView } from '../components/ProfileView';
import {
  AVATAR_OPTIONS,
  BACKGROUND_OPTIONS,
  processImageFile,
  validateImageFile,
} from '../utils/imageUpload';
import { cleanFirestoreData } from '../utils/cleanFirestoreData';
import { formatExternalUrl, getPublicProfileUrl } from '../utils/urlHelper';

type WizardStep = 1 | 2 | 3;

interface DraftLink {
  id: string;
  isNew?: boolean;
  title: string;
  url: string;
  group_name: string;
  order: number;
  isActive: boolean;
}

interface QuickChannel {
  id: string;
  label: string;
  defaultTitle: string;
  placeholder: string;
  prefixHint: string;
  group: string;
  normalize: (raw: string) => string;
}

const QUICK_CHANNELS: QuickChannel[] = [
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    defaultTitle: 'Escríbeme por WhatsApp',
    placeholder: 'Ej: 5215512345678 (con lada)',
    prefixHint: 'Solo escribe tu número con código de país',
    group: 'Contacto',
    normalize: (raw) => {
      const trimmed = raw.trim();
      if (/^https?:\/\//i.test(trimmed)) return trimmed;
      const digits = trimmed.replace(/[^\d]/g, '');
      return digits ? `https://wa.me/${digits}` : trimmed;
    },
  },
  {
    id: 'instagram',
    label: 'Instagram',
    defaultTitle: 'Instagram',
    placeholder: 'Ej: @tunegocio o instagram.com/tunegocio',
    prefixHint: 'Puedes poner solo tu @usuario o el enlace completo',
    group: 'Redes Sociales',
    normalize: (raw) => {
      const trimmed = raw.trim();
      if (/^https?:\/\//i.test(trimmed)) return trimmed;
      if (trimmed.includes('instagram.com')) return `https://${trimmed.replace(/^\/+/, '')}`;
      const handle = trimmed.replace(/^@+/, '');
      return handle ? `https://instagram.com/${handle}` : trimmed;
    },
  },
  {
    id: 'facebook',
    label: 'Facebook',
    defaultTitle: 'Facebook',
    placeholder: 'Ej: facebook.com/tunegocio',
    prefixHint: 'Pega el enlace de tu página o perfil de Facebook',
    group: 'Redes Sociales',
    normalize: (raw) => {
      const trimmed = raw.trim();
      if (/^https?:\/\//i.test(trimmed)) return trimmed;
      if (trimmed.includes('facebook.com') || trimmed.includes('fb.com')) {
        return `https://${trimmed.replace(/^\/+/, '')}`;
      }
      const handle = trimmed.replace(/^@+/, '');
      return handle ? `https://facebook.com/${handle}` : trimmed;
    },
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    defaultTitle: 'TikTok',
    placeholder: 'Ej: @tunegocio',
    prefixHint: 'Escribe tu @usuario de TikTok o pega el enlace',
    group: 'Redes Sociales',
    normalize: (raw) => {
      const trimmed = raw.trim();
      if (/^https?:\/\//i.test(trimmed)) return trimmed;
      if (trimmed.includes('tiktok.com')) return `https://${trimmed.replace(/^\/+/, '')}`;
      const handle = trimmed.replace(/^@+/, '');
      return handle ? `https://tiktok.com/@${handle}` : trimmed;
    },
  },
  {
    id: 'maps',
    label: 'Ubicación Maps',
    defaultTitle: 'Cómo llegar (Google Maps)',
    placeholder: 'Pega el enlace de Google Maps de tu negocio',
    prefixHint: 'Abre Google Maps, toca Compartir y pega el enlace aquí',
    group: 'Ubicación',
    normalize: (raw) => formatExternalUrl(raw),
  },
  {
    id: 'reviews',
    label: 'Reseñas Google',
    defaultTitle: 'Califícanos en Google',
    placeholder: 'Pega tu enlace de reseñas de Google',
    prefixHint: 'Ideal para conseguir más reseñas de 5 estrellas',
    group: 'Opiniones',
    normalize: (raw) => formatExternalUrl(raw),
  },
  {
    id: 'website',
    label: 'Sitio Web',
    defaultTitle: 'Sitio Web Oficial',
    placeholder: 'Ej: www.tunegocio.com',
    prefixHint: 'Tu página web, tienda en línea o menú digital',
    group: 'Principal',
    normalize: (raw) => formatExternalUrl(raw),
  },
  {
    id: 'custom',
    label: 'Otro Enlace',
    defaultTitle: '',
    placeholder: 'https://...',
    prefixHint: 'Cualquier enlace, catálogo, agenda o red social',
    group: 'Principal',
    normalize: (raw) => formatExternalUrl(raw),
  },
];

const DEMO_PROFILE: ClientProfile = {
  id: 'demo-profile',
  ownerUid: 'demo-owner',
  username: 'tu-negocio',
  clientName: 'Estudio Creativo Demo',
  displayName: 'Dra. Sofía Mendoza',
  bio: 'Odontología estética e implantología. Agenda tu cita por WhatsApp.',
  avatarUrl: '',
  theme_preferences: THEME_PRESETS[1].theme,
  vcard_details: {
    enabled: true,
    showQuickCall: true,
    showQrButton: true,
    fullName: 'Dra. Sofía Mendoza',
    company: 'Clínica Dental Mendoza',
    jobTitle: 'Especialista en Estética Dental',
    phone: '+52 55 1234 5678',
    email: 'citas@clinicamendoza.com',
    website: '',
    note: '',
  },
};

const DEMO_LINKS: DraftLink[] = [
  {
    id: 'demo-1',
    title: 'Agendar cita por WhatsApp',
    url: 'https://wa.me/525512345678',
    group_name: 'Contacto',
    order: 0,
    isActive: true,
  },
  {
    id: 'demo-2',
    title: 'Instagram',
    url: 'https://instagram.com/clinicamendoza',
    group_name: 'Redes Sociales',
    order: 1,
    isActive: true,
  },
];

export function ClientSetupPage() {
  const { token } = useParams<{ token: string }>();
  const isDemo = token === 'demo';

  const [loading, setLoading] = useState(true);
  const [invite, setInvite] = useState<SetupInvite | null>(null);
  const [profileDoc, setProfileDoc] = useState<ClientProfile | null>(null);
  const [statusError, setStatusError] = useState<'not_found' | 'locked' | 'error' | null>(null);

  // Guided wizard state
  const [step, setStep] = useState<WizardStep>(1);
  const [showMobilePreview, setShowMobilePreview] = useState(false);

  // Step 1: Basic Info & Photo
  const [displayName, setDisplayName] = useState('');
  const [jobTitle, setJobTitle] = useState('');
  const [company, setCompany] = useState('');
  const [bio, setBio] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  // Step 2: Links
  const [draftLinks, setDraftLinks] = useState<DraftLink[]>([]);
  const [removedExistingIds, setRemovedExistingIds] = useState<string[]>([]);
  const [activeChannel, setActiveChannel] = useState<QuickChannel | null>(null);
  const [editingLinkId, setEditingLinkId] = useState<string | null>(null);
  const [linkTitleInput, setLinkTitleInput] = useState('');
  const [linkUrlInput, setLinkUrlInput] = useState('');
  const [linkGroupInput, setLinkGroupInput] = useState('Principal');
  const [linkFormError, setLinkFormError] = useState<string | null>(null);

  // Step 3: Design
  const [theme, setTheme] = useState<ThemePreferences>(DEFAULT_THEME);
  const [uploadingBg, setUploadingBg] = useState(false);
  const [showCustomBgOption, setShowCustomBgOption] = useState(false);
  const bgInputRef = useRef<HTMLInputElement | null>(null);

  // Submission state
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [completed, setCompleted] = useState(false);

  // Load invite + profile + links
  useEffect(() => {
    let cancelled = false;

    async function loadSetupData() {
      if (!token) {
        setStatusError('not_found');
        setLoading(false);
        return;
      }

      if (isDemo) {
        setProfileDoc(DEMO_PROFILE);
        setDisplayName(DEMO_PROFILE.displayName || '');
        setJobTitle(DEMO_PROFILE.vcard_details.jobTitle || '');
        setCompany(DEMO_PROFILE.vcard_details.company || '');
        setBio(DEMO_PROFILE.bio || '');
        setPhone(DEMO_PROFILE.vcard_details.phone || '');
        setEmail(DEMO_PROFILE.vcard_details.email || '');
        setAvatarUrl(DEMO_PROFILE.avatarUrl || '');
        setTheme(DEMO_PROFILE.theme_preferences || DEFAULT_THEME);
        setDraftLinks(DEMO_LINKS);
        setLoading(false);
        return;
      }

      setLoading(true);
      setStatusError(null);

      try {
        const inviteSnap = await getDoc(doc(db, 'setup_invites', token));
        if (cancelled) return;

        if (!inviteSnap.exists()) {
          setStatusError('not_found');
          setLoading(false);
          return;
        }

        const inviteData = inviteSnap.data() as SetupInvite;
        setInvite({ ...inviteData, token: inviteData.token || inviteSnap.id });

        if (!inviteData.active) {
          setStatusError('locked');
          setLoading(false);
          return;
        }

        const profSnap = await getDoc(doc(db, 'profiles', inviteData.profileId));
        if (cancelled) return;

        if (!profSnap.exists()) {
          setStatusError('not_found');
          setLoading(false);
          return;
        }

        const rawProfile = profSnap.data() as Omit<ClientProfile, 'id'>;
        const fullProfile: ClientProfile = {
          id: profSnap.id,
          ...rawProfile,
        };
        setProfileDoc(fullProfile);

        // Hydrate form fields from existing profile
        setDisplayName(fullProfile.displayName || fullProfile.clientName || '');
        setJobTitle(fullProfile.vcard_details?.jobTitle || '');
        setCompany(fullProfile.vcard_details?.company || '');
        setBio(fullProfile.bio || '');
        setPhone(fullProfile.vcard_details?.phone || '');
        setEmail(fullProfile.vcard_details?.email || '');
        setAvatarUrl(fullProfile.avatarUrl || '');
        setTheme(fullProfile.theme_preferences || DEFAULT_THEME);

        // Fetch active links for this profile
        const linksSnap = await getDocs(
          query(collection(db, 'links'), where('profileId', '==', fullProfile.id))
        );
        if (cancelled) return;

        const loadedLinks: DraftLink[] = [];
        linksSnap.forEach((d) => {
          const lData = d.data() as Omit<LinkItem, 'id'>;
          if (lData.isActive !== false) {
            loadedLinks.push({
              id: d.id,
              isNew: false,
              title: lData.title || '',
              url: lData.url || '',
              group_name: lData.group_name || 'Principal',
              order: lData.order ?? 0,
              isActive: true,
            });
          }
        });
        loadedLinks.sort((a, b) => a.order - b.order);
        setDraftLinks(loadedLinks);
      } catch (err) {
        console.error('Error loading client setup link:', err);
        if (!cancelled) {
          setStatusError('error');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadSetupData();
    return () => {
      cancelled = true;
    };
  }, [token, isDemo]);

  // Construct live preview profile object
  const previewProfile: UserProfile = useMemo(() => {
    const existingVcard = profileDoc?.vcard_details;
    const vcard: VCardDetails = {
      enabled: existingVcard?.enabled ?? true,
      showQuickCall: existingVcard?.showQuickCall ?? true,
      showQrButton: existingVcard?.showQrButton ?? true,
      fullName: displayName.trim() || profileDoc?.clientName || 'Tu Nombre',
      jobTitle: jobTitle.trim(),
      company: company.trim(),
      phone: phone.trim(),
      email: email.trim(),
      website: existingVcard?.website || '',
      note: existingVcard?.note || '',
    };

    return {
      uid: profileDoc?.ownerUid || 'preview',
      username: profileDoc?.username || 'tu-negocio',
      email: email.trim(),
      displayName: displayName.trim() || profileDoc?.clientName || 'Tu Nombre',
      bio: bio.trim(),
      avatarUrl,
      theme_preferences: theme,
      vcard_details: vcard,
      modules: profileDoc?.modules,
      language: profileDoc?.language,
    };
  }, [profileDoc, displayName, jobTitle, company, bio, phone, email, avatarUrl, theme]);

  const previewLinks: LinkItem[] = useMemo(() => {
    return draftLinks
      .filter((l) => l.isActive)
      .map((l, idx) => ({
        id: l.id,
        uid: profileDoc?.ownerUid || 'preview',
        profileId: profileDoc?.id || 'demo-profile',
        title: l.title,
        url: l.url,
        group_name: l.group_name,
        order: idx,
        isActive: true,
      }));
  }, [draftLinks, profileDoc]);

  // Avatar upload handler
  const handleAvatarSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarError(null);

    const validation = validateImageFile(file);
    if (!validation.valid) {
      setAvatarError(validation.error || 'Selecciona una imagen válida.');
      return;
    }

    try {
      setUploadingAvatar(true);
      const dataUrl = await processImageFile(file, AVATAR_OPTIONS);
      setAvatarUrl(dataUrl);
    } catch (err) {
      setAvatarError(err instanceof Error ? err.message : 'No se pudo procesar la foto.');
    } finally {
      setUploadingAvatar(false);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
    }
  };

  // Optional custom background upload
  const handleBgSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const validation = validateImageFile(file);
    if (!validation.valid) return;

    try {
      setUploadingBg(true);
      const dataUrl = await processImageFile(file, BACKGROUND_OPTIONS);
      setTheme((prev) => ({
        ...prev,
        bgType: 'image',
        bgImageUrl: dataUrl,
        bgImageOverlay: prev.bgImageOverlay || 'dark',
        bgImageOpacity: prev.bgImageOpacity ?? 0.85,
      }));
    } catch (err) {
      console.error('Error processing background:', err);
    } finally {
      setUploadingBg(false);
      if (bgInputRef.current) bgInputRef.current.value = '';
    }
  };

  // Quick channel picker -> opens clean inline editor
  const handleSelectQuickChannel = (channel: QuickChannel) => {
    setActiveChannel(channel);
    setEditingLinkId(null);
    setLinkTitleInput(channel.defaultTitle);
    setLinkUrlInput('');
    setLinkGroupInput(channel.group);
    setLinkFormError(null);
  };

  const handleEditLink = (item: DraftLink) => {
    setEditingLinkId(item.id);
    setActiveChannel({
      id: 'edit',
      label: 'Editar enlace',
      defaultTitle: item.title,
      placeholder: 'https://...',
      prefixHint: 'Actualiza el nombre o la dirección del botón',
      group: item.group_name || 'Principal',
      normalize: (raw) => formatExternalUrl(raw),
    });
    setLinkTitleInput(item.title);
    setLinkUrlInput(item.url);
    setLinkGroupInput(item.group_name || 'Principal');
    setLinkFormError(null);
  };

  const handleSaveInlineLink = (e: React.FormEvent) => {
    e.preventDefault();
    setLinkFormError(null);

    const cleanTitle = linkTitleInput.trim();
    const rawUrl = linkUrlInput.trim();

    if (!cleanTitle) {
      setLinkFormError('Escribe un nombre para este botón (ej: Instagram o Mi WhatsApp).');
      return;
    }
    if (!rawUrl) {
      setLinkFormError('Escribe el enlace, usuario o número de teléfono.');
      return;
    }

    const normalizedUrl = activeChannel ? activeChannel.normalize(rawUrl) : formatExternalUrl(rawUrl);

    if (editingLinkId) {
      setDraftLinks((prev) =>
        prev.map((l) =>
          l.id === editingLinkId
            ? { ...l, title: cleanTitle, url: normalizedUrl, group_name: linkGroupInput.trim() || 'Principal' }
            : l
        )
      );
    } else {
      const newLink: DraftLink = {
        id: `new_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        isNew: true,
        title: cleanTitle,
        url: normalizedUrl,
        group_name: linkGroupInput.trim() || 'Principal',
        order: draftLinks.length,
        isActive: true,
      };
      setDraftLinks((prev) => [...prev, newLink]);
    }

    setActiveChannel(null);
    setEditingLinkId(null);
    setLinkTitleInput('');
    setLinkUrlInput('');
  };

  const handleRemoveLink = (item: DraftLink) => {
    setDraftLinks((prev) => prev.filter((l) => l.id !== item.id));
    if (!item.isNew) {
      setRemovedExistingIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
    }
  };

  const handleMoveLink = (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= draftLinks.length) return;
    setDraftLinks((prev) => {
      const copy = [...prev];
      const temp = copy[index];
      copy[index] = copy[targetIndex];
      copy[targetIndex] = temp;
      return copy.map((item, idx) => ({ ...item, order: idx }));
    });
  };

  // Final Save to Firestore (atomic batch validated by setup_invites token)
  const handlePublishCard = async () => {
    setSaveError(null);

    if (!displayName.trim()) {
      setStep(1);
      setSaveError('Por favor escribe tu nombre o el nombre de tu negocio en el Paso 1.');
      return;
    }

    if (isDemo) {
      setSaving(true);
      setTimeout(() => {
        setSaving(false);
        setCompleted(true);
      }, 500);
      return;
    }

    if (!invite || !profileDoc || !token) return;

    try {
      setSaving(true);
      const now = new Date().toISOString();
      const batch = writeBatch(db);

      const updatedVcard: VCardDetails = {
        ...(profileDoc.vcard_details || { fullName: '' }),
        enabled: profileDoc.vcard_details?.enabled ?? true,
        showQuickCall: profileDoc.vcard_details?.showQuickCall ?? true,
        showQrButton: profileDoc.vcard_details?.showQrButton ?? true,
        fullName: displayName.trim(),
        jobTitle: jobTitle.trim(),
        company: company.trim(),
        phone: phone.trim(),
        email: email.trim(),
      };

      // 1. Update profile presentation fields only (strictly allowed by firestore.rules)
      const profileRef = doc(db, 'profiles', profileDoc.id);
      batch.update(
        profileRef,
        cleanFirestoreData({
          displayName: displayName.trim(),
          bio: bio.trim(),
          avatarUrl: avatarUrl || '',
          theme_preferences: theme,
          vcard_details: updatedVcard,
          setupCompletedAt: now,
          setupTokenRef: token,
          updatedAt: now,
        })
      );

      // 2. Sync active links (create new, update existing)
      draftLinks.forEach((item, index) => {
        if (item.isNew) {
          const newLinkRef = doc(collection(db, 'links'));
          batch.set(
            newLinkRef,
            cleanFirestoreData({
              uid: invite.ownerUid,
              profileId: profileDoc.id,
              title: item.title,
              url: item.url,
              group_name: item.group_name || 'Principal',
              order: index,
              isActive: true,
              setupTokenRef: token,
              createdAt: now,
              updatedAt: now,
            })
          );
        } else {
          const existingRef = doc(db, 'links', item.id);
          batch.update(
            existingRef,
            cleanFirestoreData({
              title: item.title,
              url: item.url,
              group_name: item.group_name || 'Principal',
              order: index,
              isActive: true,
              setupTokenRef: token,
              updatedAt: now,
            })
          );
        }
      });

      // 3. Soft-deactivate links removed by the client
      removedExistingIds.forEach((removedId) => {
        const removedRef = doc(db, 'links', removedId);
        batch.update(removedRef, {
          isActive: false,
          setupTokenRef: token,
          updatedAt: now,
        });
      });

      // 4. Mark invite completed timestamp
      const inviteRef = doc(db, 'setup_invites', token);
      batch.update(inviteRef, {
        completedAt: now,
        updatedAt: now,
      });

      await batch.commit();
      setRemovedExistingIds([]);
      setCompleted(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      console.error('Error saving client setup:', err);
      setSaveError(
        'No se pudieron guardar los cambios. Es posible que tu asesor haya cerrado este enlace o que tu conexión se haya interrumpido.'
      );
    } finally {
      setSaving(false);
    }
  };

  // --- LOADING STATE ---
  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col items-center justify-center p-6">
        <div className="w-10 h-10 rounded-full border-2 border-slate-800 border-t-sky-400 animate-spin mb-4" />
        <p className="text-sm font-medium text-slate-300">Cargando tu tarjeta digital...</p>
      </div>
    );
  }

  // --- LOCKED / INVALID LINK STATE ---
  if (statusError) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col items-center justify-center p-6">
        <div className="max-w-md w-full bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-slate-800 text-slate-300 flex items-center justify-center mx-auto">
            {statusError === 'locked' ? (
              <Lock className="w-7 h-7 text-amber-400" />
            ) : (
              <AlertCircle className="w-7 h-7 text-rose-400" />
            )}
          </div>
          <div className="space-y-2">
            <h1 className="text-xl font-bold text-white">
              {statusError === 'locked'
                ? 'Este enlace de configuración ya fue cerrado'
                : statusError === 'error'
                ? 'No pudimos conectar con el servidor'
                : 'Enlace de configuración no válido'}
            </h1>
            <p className="text-sm text-slate-400 leading-relaxed">
              {statusError === 'locked'
                ? 'Tu tarjeta está protegida contra ediciones. Si necesitas actualizar tu foto, enlaces o datos, pídele a tu asesor que reactive el enlace.'
                : statusError === 'error'
                ? 'Verifica tu conexión a internet e intenta recargar esta página.'
                : 'Revisa que hayas copiado el enlace completo que te compartieron por WhatsApp.'}
            </p>
          </div>
          {invite?.username && (
            <Link
              to={`/${invite.username}`}
              className="inline-flex items-center justify-center gap-2 w-full min-h-[48px] px-5 py-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-sm transition-colors"
            >
              <span>Ver mi tarjeta pública</span>
              <ExternalLink className="w-4 h-4" />
            </Link>
          )}
        </div>
      </div>
    );
  }

  // --- COMPLETED CONFIRMATION SCREEN ---
  const publicUrl = getPublicProfileUrl(profileDoc?.username, profileDoc?.customDomain);

  if (completed) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
        <header className="h-14 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img
              src="/logo.png"
              alt="LumenBase NFC"
              className="w-7 h-7 rounded-lg object-contain bg-slate-900 p-0.5 border border-slate-800"
            />
            <span className="font-bold text-sm text-white whitespace-nowrap">LumenBase NFC</span>
          </div>
          <span className="text-xs text-slate-400 font-mono">@{profileDoc?.username}</span>
        </header>

        <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-6 space-y-6">
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <CheckCircle2 className="w-8 h-8" />
            </div>

            <div className="space-y-2">
              <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
                {isDemo ? 'Así queda lista la tarjeta de tu cliente' : '¡Tu tarjeta digital está lista!'}
              </h1>
              <p className="text-sm sm:text-base text-slate-400 leading-relaxed">
                {isDemo
                  ? 'En un enlace real, todos los datos, foto, enlaces y colores que llenó tu cliente se publican al instante en su tarjeta NFC.'
                  : 'Tus datos, foto, enlaces y diseño ya quedaron guardados y publicados en tu tarjeta digital NFC.'}
              </p>
            </div>

            {!isDemo && (
              <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-1">
                <p className="text-xs text-slate-400">Tu enlace público</p>
                <p className="text-sm font-mono text-sky-400 break-all">{publicUrl}</p>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              {!isDemo ? (
                <a
                  href={`/${profileDoc?.username}`}
                  className="flex-1 min-h-[48px] px-6 py-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                >
                  <span>Ver mi tarjeta publicada</span>
                  <ExternalLink className="w-4 h-4" />
                </a>
              ) : (
                <Link
                  to="/dashboard"
                  className="flex-1 min-h-[48px] px-6 py-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                >
                  <span>Ir a mi panel de clientes</span>
                  <ChevronRight className="w-4 h-4" />
                </Link>
              )}

              <button
                type="button"
                onClick={() => setCompleted(false)}
                className="min-h-[48px] px-5 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-800 font-semibold text-sm transition-colors whitespace-nowrap cursor-pointer"
              >
                Seguir editando
              </button>
            </div>
          </div>

          <div className="lg:col-span-6 flex justify-center">
            <div className="w-full max-w-[360px] rounded-[36px] border-[8px] border-slate-800 bg-slate-950 shadow-2xl overflow-hidden">
              <div className="max-h-[580px] overflow-y-auto">
                <ProfileView profile={previewProfile} links={previewLinks} isPreview={true} />
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  // --- MAIN 3-STEP GUIDED WIZARD ---
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col pb-24 lg:pb-10">
      {/* Compact Sticky Top Bar (56px, <= 15% mobile height) */}
      <header className="sticky top-0 z-30 h-14 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-md px-4 sm:px-6">
        <div className="max-w-6xl mx-auto h-full flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/logo.png"
              alt="LumenBase NFC"
              className="w-7 h-7 rounded-lg object-contain bg-slate-900 p-0.5 border border-slate-800 shrink-0"
            />
            <span className="font-bold text-sm text-white whitespace-nowrap">LumenBase NFC</span>
          </div>

          <div className="text-xs font-medium text-slate-400 whitespace-nowrap tabular-nums">
            Paso {step} de 3
          </div>

          <button
            type="button"
            onClick={() => setShowMobilePreview(true)}
            className="lg:hidden min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-sky-400 font-semibold text-xs flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Eye className="w-4 h-4" />
            <span>Ver tarjeta</span>
          </button>

          <div className="hidden lg:flex items-center gap-2 text-xs text-slate-400 shrink-0">
            <span className="font-mono text-slate-300">@{profileDoc?.username}</span>
          </div>
        </div>
      </header>

      {/* Demo mode info strip (only when viewing /configurar/demo) */}
      {isDemo && (
        <div className="bg-sky-500/10 border-b border-sky-500/20 px-4 py-2.5">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs text-sky-200">
            <span>
              Vista de prueba interactiva — Así es como tu cliente llena su tarjeta en 3 pasos sin crear cuenta.
            </span>
            <Link
              to="/dashboard"
              className="font-bold text-sky-400 hover:text-sky-300 underline underline-offset-2 whitespace-nowrap"
            >
              Volver al Panel
            </Link>
          </div>
        </div>
      )}

      {/* Main Content: 12-col responsive grid (full 1440px desktop presence + crisp mobile stack) */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-6 lg:pt-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left 7 Columns: Guided Step Form */}
        <div className="lg:col-span-7 space-y-6">
          {/* Welcome Heading + Segmented 3-Step Navigation */}
          <div className="space-y-4">
            <div className="space-y-1">
              <p className="text-xs text-slate-400">
                Configuración de tarjeta · <span className="font-mono text-slate-300">@{profileDoc?.username}</span>
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold text-white tracking-tight">
                {step === 1 && 'Tu foto y datos básicos'}
                {step === 2 && 'Tus enlaces y redes sociales'}
                {step === 3 && 'Elige el diseño de tu tarjeta'}
              </h1>
              <p className="text-sm text-slate-400">
                {step === 1 && 'Sube tu foto o logotipo y escribe la información con la que quieres que te identifiquen.'}
                {step === 2 && 'Toca los botones de tus redes o contacto para agregarlos rápidamente.'}
                {step === 3 && 'Selecciona los colores que mejor combinen con tu marca y guarda tu tarjeta.'}
              </p>
            </div>

            {/* Interactive 3-Step Segmented Tabs */}
            <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-900 border border-slate-800 rounded-2xl">
              <button
                type="button"
                onClick={() => setStep(1)}
                className={`min-h-[44px] px-2 sm:px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                  step === 1
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <User className="w-4 h-4 shrink-0" />
                <span>1. Datos</span>
              </button>
              <button
                type="button"
                onClick={() => setStep(2)}
                className={`min-h-[44px] px-2 sm:px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                  step === 2
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Link2 className="w-4 h-4 shrink-0" />
                <span>2. Enlaces</span>
              </button>
              <button
                type="button"
                onClick={() => setStep(3)}
                className={`min-h-[44px] px-2 sm:px-3 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                  step === 3
                    ? 'bg-sky-500 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Palette className="w-4 h-4 shrink-0" />
                <span>3. Diseño</span>
              </button>
            </div>
          </div>

          {saveError && (
            <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm flex items-start gap-3">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5 text-rose-400" />
              <span>{saveError}</span>
            </div>
          )}

          {/* ==================== STEP 1: PHOTO & BASIC INFO ==================== */}
          {step === 1 && (
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 space-y-6">
              {/* Photo Upload Row */}
              <div className="flex flex-col sm:flex-row items-center gap-5 pb-6 border-b border-slate-800">
                <div className="relative shrink-0">
                  {avatarUrl ? (
                    <img
                      src={avatarUrl}
                      alt={displayName || 'Foto de perfil'}
                      className="w-24 h-24 rounded-full object-cover border-2 border-slate-700 bg-slate-800"
                    />
                  ) : (
                    <div className="w-24 h-24 rounded-full bg-slate-800 border-2 border-dashed border-slate-700 flex items-center justify-center text-slate-400">
                      <Camera className="w-8 h-8" />
                    </div>
                  )}
                </div>

                <div className="flex-1 text-center sm:text-left space-y-2.5">
                  <div>
                    <h2 className="text-base font-bold text-white">Foto de perfil o logotipo</h2>
                    <p className="text-xs text-slate-400">
                      Se optimiza automáticamente para cargar rápido en cualquier teléfono.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5">
                    <input
                      ref={avatarInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleAvatarSelected}
                      className="hidden"
                      id="setup-avatar-input"
                    />
                    <label
                      htmlFor="setup-avatar-input"
                      className="min-h-[44px] px-4 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-xs inline-flex items-center gap-2 cursor-pointer transition-colors"
                    >
                      {uploadingAvatar ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          <span>Procesando...</span>
                        </>
                      ) : (
                        <>
                          <Upload className="w-4 h-4" />
                          <span>{avatarUrl ? 'Cambiar foto' : 'Subir foto desde mi dispositivo'}</span>
                        </>
                      )}
                    </label>

                    {avatarUrl && (
                      <button
                        type="button"
                        onClick={() => setAvatarUrl('')}
                        className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        Quitar
                      </button>
                    )}
                  </div>

                  {avatarError && <p className="text-xs text-rose-400">{avatarError}</p>}
                </div>
              </div>

              {/* Essential Profile Fields (16px text-base on mobile to prevent iOS Safari zoom) */}
              <div className="space-y-4">
                <div>
                  <label htmlFor="setup-name" className="block text-sm font-semibold text-slate-200 mb-1.5">
                    Nombre completo o nombre del negocio *
                  </label>
                  <input
                    id="setup-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Ej: Carlos Ramírez o Café Aurora"
                    maxLength={120}
                    className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-white text-base sm:text-sm placeholder-slate-500 focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="setup-job" className="block text-sm font-semibold text-slate-200 mb-1.5">
                      Puesto o profesión
                    </label>
                    <input
                      id="setup-job"
                      type="text"
                      value={jobTitle}
                      onChange={(e) => setJobTitle(e.target.value)}
                      placeholder="Ej: Asesor Inmobiliario"
                      maxLength={80}
                      className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-white text-base sm:text-sm placeholder-slate-500 focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                    />
                  </div>

                  <div>
                    <label htmlFor="setup-company" className="block text-sm font-semibold text-slate-200 mb-1.5">
                      Empresa o marca
                    </label>
                    <input
                      id="setup-company"
                      type="text"
                      value={company}
                      onChange={(e) => setCompany(e.target.value)}
                      placeholder="Ej: Grupo Horizonte"
                      maxLength={80}
                      className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-white text-base sm:text-sm placeholder-slate-500 focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label htmlFor="setup-bio" className="text-sm font-semibold text-slate-200">
                      Descripción corta (Bio)
                    </label>
                    <span className="text-xs text-slate-500 tabular-nums">{bio.length}/280</span>
                  </div>
                  <textarea
                    id="setup-bio"
                    rows={3}
                    value={bio}
                    onChange={(e) => setBio(e.target.value.slice(0, 280))}
                    placeholder="Cuenta brevemente qué haces o cómo puedes ayudar a tus clientes."
                    className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-white text-base sm:text-sm placeholder-slate-500 focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500 resize-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-800">
                  <div>
                    <label htmlFor="setup-phone" className="block text-sm font-semibold text-slate-200 mb-1.5">
                      Teléfono / WhatsApp
                    </label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="setup-phone"
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+52 55 1234 5678"
                        className="w-full min-h-[48px] pl-10 pr-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-white text-base sm:text-sm placeholder-slate-500 focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                      />
                    </div>
                    <p className="text-xs text-slate-500 mt-1">
                      Se usa para los botones de Llamar, WhatsApp y Guardar Contacto.
                    </p>
                  </div>

                  <div>
                    <label htmlFor="setup-email" className="block text-sm font-semibold text-slate-200 mb-1.5">
                      Correo electrónico (opcional)
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="setup-email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="contacto@tunegocio.com"
                        className="w-full min-h-[48px] pl-10 pr-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-white text-base sm:text-sm placeholder-slate-500 focus:outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ==================== STEP 2: LINKS & SOCIALS ==================== */}
          {step === 2 && (
            <div className="space-y-5">
              {/* Quick Add Buttons */}
              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 space-y-4">
                <div>
                  <h2 className="text-base font-bold text-white">Agregar un botón rápido</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Toca la red social o enlace que quieras añadir a tu tarjeta.
                  </p>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {QUICK_CHANNELS.map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => handleSelectQuickChannel(ch)}
                      className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                        activeChannel?.id === ch.id
                          ? 'bg-sky-500 text-slate-950 border-sky-400'
                          : 'bg-slate-950 hover:bg-slate-800 text-slate-200 border-slate-800'
                      }`}
                    >
                      {ch.id === 'whatsapp' && <MessageCircle className="w-4 h-4 shrink-0" />}
                      {ch.id === 'maps' && <MapPin className="w-4 h-4 shrink-0" />}
                      {ch.id === 'reviews' && <Star className="w-4 h-4 shrink-0" />}
                      {ch.id === 'website' && <Globe className="w-4 h-4 shrink-0" />}
                      {ch.id === 'custom' && <Plus className="w-4 h-4 shrink-0" />}
                      {!['whatsapp', 'maps', 'reviews', 'website', 'custom'].includes(ch.id) && (
                        <Link2 className="w-4 h-4 shrink-0" />
                      )}
                      <span className="truncate">{ch.label}</span>
                    </button>
                  ))}
                </div>

                {/* Inline Link Form */}
                {activeChannel && (
                  <form
                    onSubmit={handleSaveInlineLink}
                    className="pt-4 mt-2 border-t border-slate-800 space-y-3.5"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold text-white">
                        {editingLinkId ? 'Editar enlace' : `Agregar ${activeChannel.label}`}
                      </h3>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveChannel(null);
                          setEditingLinkId(null);
                        }}
                        className="p-2 text-slate-400 hover:text-white rounded-lg cursor-pointer"
                        aria-label="Cerrar formulario"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div>
                      <label htmlFor="inline-link-title" className="block text-xs font-semibold text-slate-300 mb-1">
                        Texto del botón
                      </label>
                      <input
                        id="inline-link-title"
                        type="text"
                        value={linkTitleInput}
                        onChange={(e) => setLinkTitleInput(e.target.value)}
                        placeholder="Ej: Sígueme en Instagram"
                        maxLength={120}
                        className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-base sm:text-sm placeholder-slate-500 focus:outline-none focus:border-sky-500"
                      />
                    </div>

                    <div>
                      <label htmlFor="inline-link-url" className="block text-xs font-semibold text-slate-300 mb-1">
                        Enlace, usuario o número
                      </label>
                      <input
                        id="inline-link-url"
                        type="text"
                        value={linkUrlInput}
                        onChange={(e) => setLinkUrlInput(e.target.value)}
                        placeholder={activeChannel.placeholder}
                        className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-base sm:text-sm placeholder-slate-500 focus:outline-none focus:border-sky-500"
                      />
                      <p className="text-xs text-slate-400 mt-1">{activeChannel.prefixHint}</p>
                    </div>

                    {linkFormError && (
                      <p className="text-xs text-rose-400">{linkFormError}</p>
                    )}

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveChannel(null);
                          setEditingLinkId(null);
                        }}
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        className="min-h-[44px] px-5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Check className="w-4 h-4" />
                        <span>{editingLinkId ? 'Actualizar botón' : 'Añadir a mi tarjeta'}</span>
                      </button>
                    </div>
                  </form>
                )}
              </div>

              {/* Current Links List */}
              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-white">Tus botones agregados</h2>
                  <span className="text-xs text-slate-400 tabular-nums">
                    {draftLinks.length} {draftLinks.length === 1 ? 'enlace' : 'enlaces'}
                  </span>
                </div>

                {draftLinks.length === 0 ? (
                  <div className="py-8 text-center space-y-2 border border-dashed border-slate-800 rounded-2xl">
                    <Link2 className="w-7 h-7 text-slate-600 mx-auto" />
                    <p className="text-sm text-slate-300 font-medium">Aún no has agregado enlaces</p>
                    <p className="text-xs text-slate-500 max-w-xs mx-auto">
                      Selecciona cualquier opción arriba (Instagram, WhatsApp, Ubicación, Sitio Web) para empezar.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800">
                    {draftLinks.map((item, idx) => (
                      <div
                        key={item.id}
                        className="py-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-white truncate">{item.title}</p>
                          <p className="text-xs text-slate-400 truncate font-mono mt-0.5">{item.url}</p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleMoveLink(idx, 'up')}
                            disabled={idx === 0}
                            aria-label="Subir enlace"
                            className="min-h-[40px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowUp className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveLink(idx, 'down')}
                            disabled={idx === draftLinks.length - 1}
                            aria-label="Bajar enlace"
                            className="min-h-[40px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-30 cursor-pointer"
                          >
                            <ArrowDown className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleEditLink(item)}
                            className="min-h-[40px] px-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveLink(item)}
                            aria-label="Eliminar enlace"
                            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ==================== STEP 3: DESIGN & COLORS ==================== */}
          {step === 3 && (
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 space-y-6">
              {/* Theme Presets */}
              <div className="space-y-3">
                <div>
                  <h2 className="text-base font-bold text-white">Paleta de colores</h2>
                  <p className="text-xs text-slate-400">
                    Toca un estilo para ver cómo luce tu tarjeta al instante.
                  </p>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {THEME_PRESETS.map((preset) => {
                    const isSelected = theme.presetId === preset.id && theme.bgType !== 'image';
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          setTheme({
                            ...preset.theme,
                            bgImageUrl: undefined,
                            bgType: preset.theme.bgType || 'solid',
                          })
                        }
                        className={`p-3 rounded-2xl border text-left transition-all cursor-pointer ${
                          isSelected
                            ? 'border-sky-400 ring-2 ring-sky-500/30 bg-slate-950'
                            : 'border-slate-800 hover:border-slate-700 bg-slate-950/60'
                        }`}
                      >
                        <div
                          className="h-14 rounded-xl mb-2.5 p-2 flex flex-col justify-end border border-black/10"
                          style={{
                            background: preset.theme.bgGradient || preset.theme.bgColor,
                          }}
                        >
                          <div
                            className="h-3.5 w-3/4 rounded-md"
                            style={{ backgroundColor: preset.theme.accentColor }}
                          />
                        </div>
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-bold text-white truncate">{preset.name}</span>
                          {isSelected && <Check className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Button Shape Selector */}
              <div className="pt-5 border-t border-slate-800 space-y-3">
                <h2 className="text-sm font-bold text-white">Forma de los botones</h2>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'rounded-lg', label: 'Suave' },
                    { id: 'rounded-full', label: 'Redondo' },
                    { id: 'rounded-none', label: 'Recto' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        setTheme((prev) => ({
                          ...prev,
                          buttonStyle: opt.id as ThemePreferences['buttonStyle'],
                        }))
                      }
                      className={`min-h-[44px] px-3 py-2 text-xs font-semibold border transition-colors cursor-pointer ${
                        opt.id === 'rounded-full'
                          ? 'rounded-full'
                          : opt.id === 'rounded-none'
                          ? 'rounded-none'
                          : 'rounded-xl'
                      } ${
                        theme.buttonStyle === opt.id
                          ? 'bg-sky-500 text-slate-950 border-sky-400'
                          : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional Custom Background Image */}
              <div className="pt-5 border-t border-slate-800 space-y-3">
                <button
                  type="button"
                  onClick={() => setShowCustomBgOption((v) => !v)}
                  className="w-full flex items-center justify-between text-left text-sm font-semibold text-slate-200 hover:text-white cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <ImageIcon className="w-4 h-4 text-slate-400" />
                    <span>Foto de fondo personalizada (opcional)</span>
                  </span>
                  <ChevronRight
                    className={`w-4 h-4 text-slate-400 transition-transform ${
                      showCustomBgOption ? 'rotate-90' : ''
                    }`}
                  />
                </button>

                {showCustomBgOption && (
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <input
                      ref={bgInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleBgSelected}
                      className="hidden"
                      id="setup-bg-input"
                    />
                    <label
                      htmlFor="setup-bg-input"
                      className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                    >
                      {uploadingBg ? (
                        <>
                          <RefreshCw className="w-4 h-4 animate-spin" />
                          <span>Procesando...</span>
                        </>
                      ) : (
                        <>
                          <Upload className="w-4 h-4" />
                          <span>{theme.bgImageUrl ? 'Cambiar foto de fondo' : 'Subir imagen de fondo'}</span>
                        </>
                      )}
                    </label>
                    {theme.bgImageUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setTheme((prev) => ({
                            ...prev,
                            bgType: 'solid',
                            bgImageUrl: undefined,
                          }))
                        }
                        className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
                      >
                        Quitar fondo
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Desktop Navigation Controls */}
          <div className="hidden lg:flex items-center justify-between pt-2">
            {step > 1 ? (
              <button
                type="button"
                onClick={() => setStep((s) => (s - 1) as WizardStep)}
                className="min-h-[48px] px-5 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 font-semibold text-sm flex items-center gap-2 transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Paso anterior</span>
              </button>
            ) : (
              <div />
            )}

            {step < 3 ? (
              <button
                type="button"
                onClick={() => {
                  setStep((s) => (s + 1) as WizardStep);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="min-h-[48px] px-6 py-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-sm flex items-center gap-2 transition-colors cursor-pointer"
              >
                <span>{step === 1 ? 'Continuar a Enlaces' : 'Continuar a Diseño'}</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handlePublishCard}
                disabled={saving}
                className="min-h-[48px] px-7 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-bold text-sm flex items-center gap-2 transition-colors cursor-pointer"
              >
                {saving ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Guardando...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-4 h-4" />
                    <span>Guardar y publicar mi tarjeta</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Right 5 Columns: Sticky Live Phone Simulator on Desktop */}
        <div className="hidden lg:flex lg:col-span-5 sticky top-20 flex-col items-center">
          <div className="w-full max-w-[370px] space-y-3">
            <div className="flex items-center justify-between px-1">
              <span className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                <Smartphone className="w-4 h-4 text-sky-400" />
                <span>Vista previa en vivo</span>
              </span>
              <span className="text-xs text-slate-500">Se actualiza mientras escribes</span>
            </div>

            <div className="w-full rounded-[40px] border-[9px] border-slate-800 bg-slate-950 shadow-2xl overflow-hidden">
              <div className="h-5 bg-slate-900 flex items-center justify-center">
                <div className="w-20 h-3 bg-black rounded-b-xl" />
              </div>
              <div className="min-h-[540px] max-h-[600px] overflow-y-auto">
                <ProfileView profile={previewProfile} links={previewLinks} isPreview={true} />
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Mobile Thumb-Zone Sticky Bottom Action Bar */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-slate-950/95 backdrop-blur-md border-t border-slate-800 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="max-w-lg mx-auto flex items-center gap-3">
          {step > 1 && (
            <button
              type="button"
              onClick={() => {
                setStep((s) => (s - 1) as WizardStep);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="min-h-[48px] px-4 py-3 rounded-xl bg-slate-900 border border-slate-800 text-slate-200 font-semibold text-sm flex items-center justify-center gap-1 shrink-0 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Atrás</span>
            </button>
          )}

          {step < 3 ? (
            <button
              type="button"
              onClick={() => {
                setStep((s) => (s + 1) as WizardStep);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="flex-1 min-h-[48px] px-5 py-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <span>{step === 1 ? 'Siguiente: Enlaces' : 'Siguiente: Diseño'}</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handlePublishCard}
              disabled={saving}
              className="flex-1 min-h-[48px] px-5 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {saving ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Guardando...</span>
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  <span>Guardar mi tarjeta</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Mobile Bottom-Sheet Live Preview */}
      {showMobilePreview && (
        <div
          onClick={() => setShowMobilePreview(false)}
          className="lg:hidden fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-slate-900 border-t border-slate-800 rounded-t-3xl w-full max-w-md h-[88dvh] flex flex-col overflow-hidden"
          >
            <div className="w-10 h-1.5 bg-slate-700 rounded-full mx-auto mt-2.5" />
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <span className="text-sm font-bold text-white flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-sky-400" />
                <span>Así se verá tu tarjeta</span>
              </span>
              <button
                type="button"
                onClick={() => setShowMobilePreview(false)}
                className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-slate-800 text-slate-200 text-xs font-semibold flex items-center gap-1 cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>Cerrar</span>
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2.5">
              <div className="rounded-2xl overflow-hidden border border-slate-800">
                <ProfileView profile={previewProfile} links={previewLinks} isPreview={true} />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default ClientSetupPage;
