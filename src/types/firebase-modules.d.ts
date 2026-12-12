/**
 * Ambient module declarations for Firebase v11 modular subpaths.
 * Ensures strict TypeScript compilation even when local node_modules
 * installations omit wrapper .d.ts files under firebase subpackage dist folders.
 */

declare module 'firebase/app' {
  export interface FirebaseOptions {
    apiKey?: string;
    authDomain?: string;
    databaseURL?: string;
    projectId?: string;
    storageBucket?: string;
    messagingSenderId?: string;
    appId?: string;
    measurementId?: string;
  }

  export interface FirebaseApp {
    readonly name: string;
    readonly options: FirebaseOptions;
    automaticDataCollectionEnabled: boolean;
  }

  export function initializeApp(
    options: FirebaseOptions,
    name?: string
  ): FirebaseApp;
  export function getApps(): FirebaseApp[];
}

declare module 'firebase/auth' {
  import type { FirebaseApp } from 'firebase/app';

  export interface User {
    readonly uid: string;
    readonly displayName: string | null;
    readonly email: string | null;
    readonly isAnonymous: boolean;
  }

  export interface Auth {
    readonly app: FirebaseApp;
    readonly currentUser: User | null;
  }

  export interface UserCredential {
    user: User;
  }

  export interface AuthProvider {
    readonly providerId: string;
  }

  export class GoogleAuthProvider implements AuthProvider {
    readonly providerId: string;
  }

  export type Unsubscribe = () => void;

  export function getAuth(app?: FirebaseApp): Auth;
  export function onAuthStateChanged(
    auth: Auth,
    nextOrObserver: (user: User | null) => void,
    error?: (err: Error) => void,
    completed?: () => void
  ): Unsubscribe;
  export function signInWithPopup(
    auth: Auth,
    provider: AuthProvider
  ): Promise<UserCredential>;
  export function signInAnonymously(auth: Auth): Promise<UserCredential>;
  export function signOut(auth: Auth): Promise<void>;
}

declare module 'firebase/firestore' {
  import type { FirebaseApp } from 'firebase/app';

  export interface Firestore {
    readonly app: FirebaseApp;
    readonly type: 'firestore';
  }

  export type DocumentData = Record<string, unknown>;

  export interface DocumentReference<T = DocumentData> {
    readonly id: string;
    readonly path: string;
    readonly _brand?: T;
  }

  export interface CollectionReference<T = DocumentData> {
    readonly id: string;
    readonly path: string;
    readonly _brand?: T;
  }

  export interface Query<T = DocumentData> {
    readonly _brand?: T;
  }

  export interface QueryConstraint {
    readonly type: string;
  }

  export interface QueryDocumentSnapshot<T = DocumentData> {
    readonly id: string;
    data(): T;
  }

  export interface QuerySnapshot<T = DocumentData> {
    readonly docs: Array<QueryDocumentSnapshot<T>>;
    readonly empty: boolean;
    readonly size: number;
  }

  export function getFirestore(app?: FirebaseApp): Firestore;
  export function collection(
    firestore: Firestore,
    path: string,
    ...pathSegments: string[]
  ): CollectionReference;
  export function doc(
    firestore: Firestore,
    path: string,
    ...pathSegments: string[]
  ): DocumentReference;
  export function query<T = DocumentData>(
    q: Query<T> | CollectionReference<T>,
    ...queryConstraints: QueryConstraint[]
  ): Query<T>;
  export function orderBy(
    fieldPath: string,
    directionStr?: 'asc' | 'desc'
  ): QueryConstraint;
  export function limit(maxResults: number): QueryConstraint;
  export function setDoc<T extends object>(
    reference: DocumentReference,
    data: T
  ): Promise<void>;
  export function getDocs<T = DocumentData>(
    q: Query<T> | CollectionReference<T>
  ): Promise<QuerySnapshot<T>>;
  export function deleteDoc(reference: DocumentReference): Promise<void>;
}
