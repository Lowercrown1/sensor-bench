import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInAnonymously,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  setDoc,
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import type { SavedBenchRun } from '../types/telemetry';

const LOCAL_STORAGE_KEY = 'sensorbench_studio_runs_v1';

export interface BenchUser {
  uid: string;
  displayName: string;
  email: string | null;
  isAnonymous: boolean;
  provider: 'firebase' | 'local';
}

export interface FirebaseStatus {
  configured: boolean;
  projectId: string | null;
  mode: 'firebase' | 'local-fallback';
}

interface FirebaseRuntime {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
}

let cachedRuntime: FirebaseRuntime | null = null;

function readFirebaseEnvConfig() {
  const apiKey = (import.meta.env.VITE_FIREBASE_API_KEY as string | undefined)?.trim();
  const authDomain = (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined)?.trim();
  const projectId = (import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined)?.trim();
  const storageBucket = (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined)?.trim();
  const messagingSenderId = (
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined
  )?.trim();
  const appId = (import.meta.env.VITE_FIREBASE_APP_ID as string | undefined)?.trim();

  if (!apiKey || !projectId || !appId) {
    return null;
  }

  return {
    apiKey,
    authDomain: authDomain || `${projectId}.firebaseapp.com`,
    projectId,
    storageBucket: storageBucket || `${projectId}.appspot.com`,
    messagingSenderId: messagingSenderId || '',
    appId,
  };
}

export function getFirebaseStatus(): FirebaseStatus {
  const cfg = readFirebaseEnvConfig();
  return {
    configured: Boolean(cfg),
    projectId: cfg?.projectId ?? null,
    mode: cfg ? 'firebase' : 'local-fallback',
  };
}

function getRuntime(): FirebaseRuntime | null {
  if (cachedRuntime) return cachedRuntime;
  const cfg = readFirebaseEnvConfig();
  if (!cfg) return null;

  try {
    const app = getApps().length > 0 ? getApps()[0] : initializeApp(cfg);
    const auth = getAuth(app);
    const db = getFirestore(app);
    cachedRuntime = { app, auth, db };
    return cachedRuntime;
  } catch {
    return null;
  }
}

function mapFirebaseUser(user: User): BenchUser {
  return {
    uid: user.uid,
    displayName:
      user.displayName ||
      (user.isAnonymous ? 'Guest Bench Session' : user.email ?? 'Signed-In User'),
    email: user.email,
    isAnonymous: user.isAnonymous,
    provider: 'firebase',
  };
}

export function subscribeToAuth(
  onUserChange: (user: BenchUser | null) => void
): () => void {
  const runtime = getRuntime();
  if (!runtime) {
    onUserChange({
      uid: 'local-bench-user',
      displayName: 'Local Bench (Offline)',
      email: null,
      isAnonymous: true,
      provider: 'local',
    });
    return () => {};
  }

  return onAuthStateChanged(runtime.auth, (user: User | null) => {
    onUserChange(user ? mapFirebaseUser(user) : null);
  });
}

export async function signInWithGoogleBench(): Promise<BenchUser | null> {
  const runtime = getRuntime();
  if (!runtime) {
    throw new Error(
      'Firebase env vars are not configured yet. Running in safe localStorage fallback mode.'
    );
  }
  const provider = new GoogleAuthProvider();
  const cred = await signInWithPopup(runtime.auth, provider);
  return mapFirebaseUser(cred.user);
}

export async function signInAnonymouslyBench(): Promise<BenchUser | null> {
  const runtime = getRuntime();
  if (!runtime) {
    return {
      uid: 'local-bench-user',
      displayName: 'Local Bench (Offline)',
      email: null,
      isAnonymous: true,
      provider: 'local',
    };
  }
  const cred = await signInAnonymously(runtime.auth);
  return mapFirebaseUser(cred.user);
}

export async function signOutBench(): Promise<void> {
  const runtime = getRuntime();
  if (!runtime) return;
  await signOut(runtime.auth);
}

// LocalStorage helpers (used both when Firebase isn't configured and as offline mirror)
function readLocalRuns(): SavedBenchRun[] {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedBenchRun[]) : [];
  } catch {
    return [];
  }
}

function writeLocalRuns(runs: SavedBenchRun[]): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(runs.slice(0, 30)));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export async function saveBenchRun(
  run: Omit<SavedBenchRun, 'storageBackend'>,
  user: BenchUser | null
): Promise<SavedBenchRun> {
  const runtime = getRuntime();

  // Always compact recentFrames so Firestore doc size stays well under 1 MiB
  const compactRunBase = {
    ...run,
    recentFrames: run.recentFrames.slice(-60),
  };

  if (runtime && user && user.provider === 'firebase') {
    try {
      const savedCloud: SavedBenchRun = {
        ...compactRunBase,
        storageBackend: 'firebase',
      };
      const ref = doc(
        runtime.db,
        'users',
        user.uid,
        'sensorbench_runs',
        savedCloud.id
      );
      await setDoc(ref, sanitizeForFirestore(savedCloud));

      // Mirror locally too for instant offline resilience
      const existing = readLocalRuns().filter((r) => r.id !== savedCloud.id);
      writeLocalRuns([savedCloud, ...existing]);
      return savedCloud;
    } catch {
      // Graceful fallback to localStorage if Firestore rules/network fail
    }
  }

  const savedLocal: SavedBenchRun = {
    ...compactRunBase,
    storageBackend: 'local',
  };
  const existing = readLocalRuns().filter((r) => r.id !== savedLocal.id);
  writeLocalRuns([savedLocal, ...existing]);
  return savedLocal;
}

export async function loadBenchRuns(
  user: BenchUser | null
): Promise<SavedBenchRun[]> {
  const localRuns = readLocalRuns();
  const runtime = getRuntime();

  if (runtime && user && user.provider === 'firebase') {
    try {
      const colRef = collection(
        runtime.db,
        'users',
        user.uid,
        'sensorbench_runs'
      );
      const q = query(colRef, orderBy('createdAt', 'desc'), limit(25));
      const snap = await getDocs(q);
      const cloudRuns = snap.docs.map(
        (d: QueryDocumentSnapshot) => d.data() as unknown as SavedBenchRun
      );

      // Merge cloud runs + any unsynced local runs
      const map = new Map<string, SavedBenchRun>();
      for (const r of localRuns) map.set(r.id, r);
      for (const r of cloudRuns) map.set(r.id, { ...r, storageBackend: 'firebase' });

      return Array.from(map.values()).sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      );
    } catch {
      return localRuns;
    }
  }

  return localRuns;
}

export async function deleteBenchRun(
  runId: string,
  user: BenchUser | null
): Promise<void> {
  const remaining = readLocalRuns().filter((r) => r.id !== runId);
  writeLocalRuns(remaining);

  const runtime = getRuntime();
  if (runtime && user && user.provider === 'firebase') {
    try {
      const ref = doc(runtime.db, 'users', user.uid, 'sensorbench_runs', runId);
      await deleteDoc(ref);
    } catch {
      // Local deletion already succeeded
    }
  }
}

function sanitizeForFirestore<T>(obj: T): T {
  // Strip undefined properties recursively (Firestore rejects undefined values)
  return JSON.parse(JSON.stringify(obj)) as T;
}
