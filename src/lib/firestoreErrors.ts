import { auth, firebaseConfigStatus } from './firebase';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

/**
 * Structured Firestore error wrapper required by the Firebase integration contract.
 * Logs and throws a JSON-serialized FirestoreErrorInfo containing operation, path, and auth metadata.
 */
export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = auth?.currentUser ?? null;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  const serialized = JSON.stringify(errInfo);
  console.error('Firestore Error: ', serialized);
  throw new Error(serialized);
}

/**
 * Safely parses a JSON-serialized FirestoreErrorInfo if present.
 */
export function tryParseFirestoreErrorInfo(error: unknown): FirestoreErrorInfo | null {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : null;
  if (!raw || !raw.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
    if (typeof parsed.error === 'string' && typeof parsed.operationType === 'string') {
      return parsed as FirestoreErrorInfo;
    }
    return null;
  } catch {
    return null;
  }
}

export function isQuotaExceededMessage(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('quota exceeded') ||
    lower.includes('resource-exhausted') ||
    lower.includes('free daily')
  );
}

/**
 * Converts Firebase Auth, Cloud Firestore, or structured FirestoreErrorInfo errors
 * into calm, accurate, user-facing messages.
 */
export function formatFirebaseError(
  error: unknown,
  fallback = 'Request could not be completed. Your entered values have been preserved.'
): string {
  if (!error) return fallback;

  const parsedInfo = tryParseFirestoreErrorInfo(error);
  const rawCode =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  const rawMessage = parsedInfo
    ? parsedInfo.error
    : error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';

  const lowerMsg = rawMessage.toLowerCase();

  // Duplicate billing-period guard raised explicitly by repository transactions
  if (rawMessage === 'DUPLICATE_BILLING_PERIOD') {
    return 'A record with these exact billing-period dates already exists in this workspace.';
  }

  // Firebase Auth specific codes
  switch (rawCode) {
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before completing authentication.';
    case 'auth/cancelled-popup-request':
      return 'Sign-in popup request was cancelled. Please try again.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google sign-in popup. Allow popups for this site and try again.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled in the Firebase project yet. Enable Email/Password in Firebase Console → Authentication → Sign-in method, or use Google Sign-In.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for Firebase Authentication. Add this app host under Firebase Console → Authentication → Settings → Authorized domains.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Check your credentials and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email address already exists. Switch to Sign in instead.';
    case 'auth/weak-password':
      return 'Password is too weak. Use at least 8 characters including letters and numbers.';
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many authentication attempts. Wait a moment and try again.';
    case 'auth/network-request-failed':
      return 'Network error while contacting Firebase Authentication. Check your connection and try again.';
    case 'auth/user-disabled':
      return 'This account has been disabled by the project administrator.';
    default:
      break;
  }

  // Quota exhaustion guidance (Firestore Enterprise free tier)
  if (isQuotaExceededMessage(rawMessage) || rawCode === 'resource-exhausted') {
    const isFreeDailyMetric = lowerMsg.includes('free daily');
    const upgradeHint =
      isFreeDailyMetric && firebaseConfigStatus.quotaUpgradeUrl
        ? ` You can review or upgrade your database plan at ${firebaseConfigStatus.quotaUpgradeUrl}.`
        : '';
    return `Daily Firestore quota exceeded. Free-tier quotas reset at midnight Pacific time.${upgradeHint}`;
  }

  // Permission denials
  if (
    rawCode === 'permission-denied' ||
    lowerMsg.includes('missing or insufficient permissions') ||
    lowerMsg.includes('permission_denied')
  ) {
    if (parsedInfo?.authInfo?.emailVerified === false) {
      return 'Verify your email address before reading or saving workspace data. Check your inbox for the Firebase verification link, then refresh your status.';
    }
    return 'You do not have permission to perform this action in this workspace.';
  }

  if (
    rawCode === 'unavailable' ||
    lowerMsg.includes('the client is offline') ||
    lowerMsg.includes('failed to fetch') ||
    lowerMsg.includes('network')
  ) {
    return 'Unable to reach Cloud Firestore right now. Check your connection; your entered values have been preserved.';
  }

  if (rawCode === 'not-found' || lowerMsg.includes('no document to update')) {
    return 'The requested workspace item could not be found. Refresh and try again.';
  }

  if (rawMessage && !rawMessage.startsWith('{')) {
    return rawMessage;
  }

  return fallback;
}
