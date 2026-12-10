import type { ThemePreferences } from '../types';
import {
  AVATAR_OPTIONS,
  BACKGROUND_OPTIONS,
  CARD_TEMPLATE_OPTIONS,
  optimizeDataUrlToWebp,
  optimizeProfileImagesToWebp,
} from './imageUpload';

const STORAGE_UPLOAD_TIMEOUT_MS = 5500;

// Session flag to avoid repeating timeouts when Storage bucket isn't activated yet in Firebase Console
let storageUnavailableInSession = false;

function dataUrlToBlob(dataUrl: string): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Invalid data URL');
  }
  const header = dataUrl.slice(0, commaIdx);
  const base64 = dataUrl.slice(commaIdx + 1);
  const mimeMatch = header.match(/data:([^;]+)/i);
  const mime = mimeMatch ? mimeMatch[1] : 'image/webp';

  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function getExtensionForMime(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('png')) return 'png';
  if (lower.includes('gif')) return 'gif';
  return 'jpg';
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);

    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Uploads an optimized image Data URL to Firebase Storage with immutable 1-year CDN caching.
 * If Firebase Storage is not activated yet or unavailable, seamlessly falls back to the lightweight Data URL.
 */
export async function uploadDataUrlToStorage(
  dataUrl: string | undefined,
  pathWithoutExt: string
): Promise<{ url: string; storedInCloud: boolean }> {
  if (!dataUrl || typeof dataUrl !== 'string') {
    return { url: '', storedInCloud: false };
  }

  const trimmed = dataUrl.trim();
  if (
    !trimmed.startsWith('data:image/') ||
    trimmed.startsWith('data:image/svg')
  ) {
    return { url: trimmed, storedInCloud: trimmed.includes('firebasestorage.googleapis.com') };
  }

  if (storageUnavailableInSession) {
    return { url: trimmed, storedInCloud: false };
  }

  try {
    const [{ getStorage, ref, uploadBytes, getDownloadURL }, { app, firebaseConfig }] =
      await Promise.all([import('firebase/storage'), import('../lib/firebase')]);

    const bucketName = firebaseConfig.storageBucket?.trim();
    if (!bucketName) {
      return { url: trimmed, storedInCloud: false };
    }

    const bucketUrl = bucketName.startsWith('gs://') ? bucketName : `gs://${bucketName}`;
    const storage = getStorage(app, bucketUrl);
    const blob = dataUrlToBlob(trimmed);
    const ext = getExtensionForMime(blob.type || 'image/webp');
    const objectRef = ref(storage, `${pathWithoutExt}_${Date.now()}.${ext}`);

    const snapshot = await withTimeout(
      uploadBytes(objectRef, blob, {
        contentType: blob.type || 'image/webp',
        cacheControl: 'public,max-age=31536000,immutable',
      }),
      STORAGE_UPLOAD_TIMEOUT_MS,
      'Firebase Storage upload'
    );

    const downloadUrl = await withTimeout(
      getDownloadURL(snapshot.ref),
      STORAGE_UPLOAD_TIMEOUT_MS,
      'Firebase Storage getDownloadURL'
    );

    return { url: downloadUrl, storedInCloud: true };
  } catch (err: any) {
    const code = String(err?.code || '');
    const msg = String(err?.message || '');
    if (
      code.includes('bucket-not-found') ||
      code.includes('project-not-found') ||
      code.includes('retry-limit-exceeded') ||
      msg.includes('404') ||
      msg.includes('Not Found') ||
      msg.includes('timed out')
    ) {
      storageUnavailableInSession = true;
    }
    console.warn('Firebase Storage fallback to optimized WebP Data URL:', code || msg);
    return { url: trimmed, storedInCloud: false };
  }
}

export interface PrepareImagesParams {
  avatarUrl?: string;
  theme: ThemePreferences;
  ownerType: 'profile' | 'user';
  targetId: string;
  setupToken?: string;
}

/**
 * 1) Converts any legacy JPG/PNG embedded images into lightweight WebP
 * 2) Uploads embedded images to Firebase Storage CDN (with automatic WebP fallback if bucket isn't active)
 */
export async function prepareProfileImagesForSave({
  avatarUrl,
  theme,
  ownerType,
  targetId,
  setupToken,
}: PrepareImagesParams): Promise<{
  avatarUrl: string;
  theme: ThemePreferences;
  usedStorage: boolean;
}> {
  const optimized = await optimizeProfileImagesToWebp(avatarUrl, theme);

  if (!targetId) {
    return {
      avatarUrl: optimized.avatarUrl,
      theme: optimized.theme,
      usedStorage: false,
    };
  }

  const folder = setupToken
    ? `setup_uploads/${setupToken}/${targetId}`
    : ownerType === 'user'
    ? `users/${targetId}`
    : `profiles/${targetId}`;

  const [avatarRes, bgRes, templateRes] = await Promise.all([
    optimized.avatarUrl
      ? uploadDataUrlToStorage(optimized.avatarUrl, `${folder}/avatar`)
      : Promise.resolve({ url: '', storedInCloud: false }),
    optimized.theme.bgImageUrl
      ? uploadDataUrlToStorage(optimized.theme.bgImageUrl, `${folder}/background`)
      : Promise.resolve({ url: '', storedInCloud: false }),
    optimized.theme.cardTemplateUrl
      ? uploadDataUrlToStorage(optimized.theme.cardTemplateUrl, `${folder}/template`)
      : Promise.resolve({ url: '', storedInCloud: false }),
  ]);

  const nextTheme: ThemePreferences = {
    ...optimized.theme,
    ...(optimized.theme.bgImageUrl ? { bgImageUrl: bgRes.url || optimized.theme.bgImageUrl } : {}),
    ...(optimized.theme.cardTemplateUrl
      ? { cardTemplateUrl: templateRes.url || optimized.theme.cardTemplateUrl }
      : {}),
  };

  return {
    avatarUrl: avatarRes.url || optimized.avatarUrl,
    theme: nextTheme,
    usedStorage: avatarRes.storedInCloud || bgRes.storedInCloud || templateRes.storedInCloud,
  };
}

/**
 * Optimizes + uploads a single avatar/background/template image for quick modal saves.
 */
export async function prepareSingleImageForSave(
  dataUrl: string,
  params: {
    kind: 'avatar' | 'background' | 'template';
    ownerType: 'profile' | 'user';
    targetId: string;
    setupToken?: string;
  }
): Promise<string> {
  const opts =
    params.kind === 'avatar'
      ? AVATAR_OPTIONS
      : params.kind === 'template'
      ? CARD_TEMPLATE_OPTIONS
      : BACKGROUND_OPTIONS;

  const optimized = (await optimizeDataUrlToWebp(dataUrl, opts)) || dataUrl;
  if (!params.targetId) return optimized;

  const folder = params.setupToken
    ? `setup_uploads/${params.setupToken}/${params.targetId}`
    : params.ownerType === 'user'
    ? `users/${params.targetId}`
    : `profiles/${params.targetId}`;

  const res = await uploadDataUrlToStorage(optimized, `${folder}/${params.kind}`);
  return res.url || optimized;
}
