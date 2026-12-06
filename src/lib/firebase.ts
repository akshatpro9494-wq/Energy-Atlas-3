import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  setPersistence,
  type Auth,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  type Firestore,
} from 'firebase/firestore';
import rawFirebaseConfig from '../../firebase-applet-config.json';

interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;
  oAuthClientId?: string;
  recaptchaSiteKey?: string;
}

export interface FirebaseConfigStatus {
  configured: boolean;
  projectId: string | null;
  firestoreDatabaseId: string | null;
  authDomain: string | null;
  missingFields: string[];
  invalidReason: string | null;
  quotaUpgradeUrl: string | null;
}

function readViteOverride(key: string): string | undefined {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const val = env?.[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
}

const baseConfig = rawFirebaseConfig as FirebaseAppletConfig;
const firebaseConfig: FirebaseAppletConfig = {
  ...baseConfig,
  projectId: readViteOverride('VITE_FIREBASE_PROJECT_ID') ?? baseConfig.projectId,
  appId: readViteOverride('VITE_FIREBASE_APP_ID') ?? baseConfig.appId,
  apiKey: readViteOverride('VITE_FIREBASE_API_KEY') ?? baseConfig.apiKey,
  authDomain: readViteOverride('VITE_FIREBASE_AUTH_DOMAIN') ?? baseConfig.authDomain,
  firestoreDatabaseId:
    readViteOverride('VITE_FIREBASE_DATABASE_ID') ?? baseConfig.firestoreDatabaseId,
  storageBucket: readViteOverride('VITE_FIREBASE_STORAGE_BUCKET') ?? baseConfig.storageBucket,
  messagingSenderId:
    readViteOverride('VITE_FIREBASE_MESSAGING_SENDER_ID') ?? baseConfig.messagingSenderId,
  measurementId: readViteOverride('VITE_FIREBASE_MEASUREMENT_ID') ?? baseConfig.measurementId,
};

const PLACEHOLDER_TOKENS = [
  'remixed-project-id',
  'your-project-id',
  'your-api-key',
  'replace-with',
];

function isPlaceholder(value: string | undefined): boolean {
  if (!value) return true;
  const normalized = value.trim().toLowerCase();
  if (!normalized) return true;
  return PLACEHOLDER_TOKENS.some((token) => normalized.includes(token));
}

function evaluateFirebaseConfig(cfg: FirebaseAppletConfig): FirebaseConfigStatus {
  const missingFields: string[] = [];

  if (isPlaceholder(cfg.projectId)) missingFields.push('projectId');
  if (isPlaceholder(cfg.apiKey)) missingFields.push('apiKey');
  if (isPlaceholder(cfg.authDomain)) missingFields.push('authDomain');
  if (isPlaceholder(cfg.appId)) missingFields.push('appId');
  if (isPlaceholder(cfg.firestoreDatabaseId)) missingFields.push('firestoreDatabaseId');

  if (missingFields.length > 0) {
    const isRemixed = cfg.projectId?.trim().toLowerCase() === 'remixed-project-id';
    return {
      configured: false,
      projectId: null,
      firestoreDatabaseId: null,
      authDomain: null,
      missingFields,
      invalidReason: isRemixed
        ? 'Placeholder remixed Firebase configuration detected. Run Firebase setup to connect your project.'
        : 'Firebase configuration in firebase-applet-config.json is incomplete.',
      quotaUpgradeUrl: null,
    };
  }

  const projectId = cfg.projectId.trim();
  const firestoreDatabaseId = cfg.firestoreDatabaseId.trim();

  return {
    configured: true,
    projectId,
    firestoreDatabaseId,
    authDomain: cfg.authDomain.trim(),
    missingFields: [],
    invalidReason: null,
    quotaUpgradeUrl: `https://console.firebase.google.com/project/${encodeURIComponent(projectId)}/firestore/databases/${encodeURIComponent(firestoreDatabaseId)}/data?openUpgradeDialog=true`,
  };
}

export const firebaseConfigStatus: FirebaseConfigStatus = evaluateFirebaseConfig(firebaseConfig);
export const isFirebaseConfigured: boolean = firebaseConfigStatus.configured;

let appInstance: FirebaseApp | null = null;
let dbInstance: Firestore | null = null;
let authInstance: Auth | null = null;

if (isFirebaseConfigured) {
  appInstance = initializeApp(firebaseConfig);
  // CRITICAL: Pass firestoreDatabaseId for AI Studio's named Enterprise Firestore database.
  dbInstance = getFirestore(appInstance, firebaseConfig.firestoreDatabaseId);
  authInstance = getAuth(appInstance);

  // Persist user sessions reliably across page reloads in browser storage.
  if (typeof window !== 'undefined') {
    void setPersistence(authInstance, browserLocalPersistence).catch(() => {
      // Fall back silently to Firebase's in-memory/default persistence if storage is blocked.
    });
  }
}

export const firebaseApp: FirebaseApp | null = appInstance;
export const db: Firestore | null = dbInstance;
export const auth: Auth | null = authInstance;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

/**
 * Startup connectivity check against the configured Firestore database.
 * Uses getDocFromServer once at boot (never polled). A permission-denied response
 * from default-deny rules confirms the server is reachable; only an offline error
 * indicates a broken configuration.
 */
async function testConnection(): Promise<void> {
  if (!dbInstance || typeof window === 'undefined') return;
  try {
    await getDocFromServer(doc(dbInstance, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
