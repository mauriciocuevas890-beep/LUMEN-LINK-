import firebaseLocalConfig from '../../firebase-applet-config.json';

const PROJECT_ID =
  import.meta.env.VITE_FIREBASE_PROJECT_ID ||
  firebaseLocalConfig.projectId ||
  'lumen-link-nfc-cards';

const DATABASE_ID =
  import.meta.env.VITE_FIREBASE_DATABASE_ID ||
  firebaseLocalConfig.firestoreDatabaseId ||
  '(default)';

const API_KEY =
  import.meta.env.VITE_FIREBASE_API_KEY ||
  firebaseLocalConfig.apiKey ||
  '';

const DOCS_BASE_URL = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
  PROJECT_ID
)}/databases/${encodeURIComponent(DATABASE_ID)}/documents`;

interface FirestoreRestValue {
  nullValue?: null;
  booleanValue?: boolean;
  integerValue?: string | number;
  doubleValue?: number;
  timestampValue?: string;
  stringValue?: string;
  bytesValue?: string;
  referenceValue?: string;
  geoPointValue?: { latitude: number; longitude: number };
  arrayValue?: { values?: FirestoreRestValue[] };
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
}

interface FirestoreRestDoc {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
  createTime?: string;
  updateTime?: string;
}

function decodeRestValue(val: FirestoreRestValue | undefined): any {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) {
    const num = Number(val.integerValue);
    return Number.isNaN(num) ? val.integerValue : num;
  }
  if ('doubleValue' in val) return val.doubleValue;
  if ('stringValue' in val) return val.stringValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('referenceValue' in val) return val.referenceValue;
  if ('bytesValue' in val) return val.bytesValue;
  if ('geoPointValue' in val) return val.geoPointValue;
  if ('arrayValue' in val) {
    const items = val.arrayValue?.values || [];
    return items.map((item) => decodeRestValue(item));
  }
  if ('mapValue' in val) {
    const fields = val.mapValue?.fields || {};
    return decodeRestFields(fields);
  }
  return undefined;
}

export function decodeRestFields<T = Record<string, any>>(
  fields?: Record<string, FirestoreRestValue>
): T {
  const result: Record<string, any> = {};
  if (!fields) return result as T;
  for (const key of Object.keys(fields)) {
    result[key] = decodeRestValue(fields[key]);
  }
  return result as T;
}

function extractDocId(name?: string): string {
  if (!name) return '';
  const parts = name.split('/');
  return parts[parts.length - 1] || '';
}

function withKey(url: string): string {
  return API_KEY ? `${url}${url.includes('?') ? '&' : '?'}key=${encodeURIComponent(API_KEY)}` : url;
}

/**
 * Fetches a single public Firestore document using lightweight HTTP/2 JSON REST API.
 * Eliminates Firestore SDK WebChannel / autoDetectLongPolling handshake latency on iOS Safari.
 */
export async function restGetDocument<T = Record<string, any>>(
  collectionName: string,
  docId: string
): Promise<{ id: string; data: T } | null> {
  if (!collectionName || !docId) return null;

  const url = withKey(
    `${DOCS_BASE_URL}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`
  );

  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error(`Firestore REST getDoc failed (${response.status})`);
  }

  const json = (await response.json()) as FirestoreRestDoc;
  if (!json || !json.fields) return null;

  return {
    id: extractDocId(json.name) || docId,
    data: decodeRestFields<T>(json.fields),
  };
}

/**
 * Executes a single-equality structuredQuery against Firestore REST API.
 */
export async function restRunFieldEqualsQuery<T = Record<string, any>>(
  collectionId: string,
  fieldPath: string,
  value: string,
  limitCount?: number
): Promise<Array<{ id: string; data: T }>> {
  const url = withKey(`${DOCS_BASE_URL}:runQuery`);

  const structuredQuery: Record<string, any> = {
    from: [{ collectionId }],
    where: {
      fieldFilter: {
        field: { fieldPath },
        op: 'EQUAL',
        value: { stringValue: value },
      },
    },
  };

  if (typeof limitCount === 'number' && limitCount > 0) {
    structuredQuery.limit = limitCount;
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ structuredQuery }),
  });

  if (!response.ok) {
    throw new Error(`Firestore REST runQuery failed (${response.status})`);
  }

  const rows = (await response.json()) as Array<{ document?: FirestoreRestDoc }>;
  const docs: Array<{ id: string; data: T }> = [];

  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (row.document && row.document.fields) {
        docs.push({
          id: extractDocId(row.document.name),
          data: decodeRestFields<T>(row.document.fields),
        });
      }
    }
  }

  return docs;
}

/**
 * Fallback collection list via REST API (capped pageSize) if targeted lookups miss.
 */
export async function restListCollection<T = Record<string, any>>(
  collectionId: string,
  pageSize = 100
): Promise<Array<{ id: string; data: T }>> {
  const url = withKey(
    `${DOCS_BASE_URL}/${encodeURIComponent(collectionId)}?pageSize=${pageSize}`
  );

  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Firestore REST list failed (${response.status})`);
  }

  const json = (await response.json()) as { documents?: FirestoreRestDoc[] };
  const docs: Array<{ id: string; data: T }> = [];

  if (Array.isArray(json.documents)) {
    for (const docItem of json.documents) {
      if (docItem.fields) {
        docs.push({
          id: extractDocId(docItem.name),
          data: decodeRestFields<T>(docItem.fields),
        });
      }
    }
  }

  return docs;
}
