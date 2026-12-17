/** Scanned sheets live in their own IndexedDB database so they survive refreshes and a lost connection. */
import type { SheetAnswers } from './answers';
import type { WorkerReading } from './pipeline';

export type ScanStatus = 'UPLOADED' | 'PROCESSING' | 'REVIEW_REQUIRED' | 'VERIFIED' | 'PENDING_SYNC' | 'SYNCING' | 'SYNCED' | 'FAILED';
export const STATUS_LABEL: Record<ScanStatus, string> = {
  UPLOADED: 'Uploaded', PROCESSING: 'Processing', REVIEW_REQUIRED: 'Review required', VERIFIED: 'Verified',
  PENDING_SYNC: 'Pending sync', SYNCING: 'Syncing', SYNCED: 'Synced', FAILED: 'Failed'
};

export interface ScanPage { id: string; blob: Blob; reading?: WorkerReading }
export interface ScanSheet {
  /** Also the Idempotency-Key sent to the server, so a retry can never create a second record. */
  id: string;
  createdAt: string;
  fileName: string;
  formId: string | null;
  status: ScanStatus;
  pages: ScanPage[];
  answers: SheetAnswers;
  /** Items the reviewer has looked at (needed for flagged items). */
  reviewed: Record<string, boolean>;
  /** Items whose value the reviewer changed. */
  corrected: Record<string, boolean>;
  comments: string;
  /** The activity (training session) this paper belongs to, chosen by the reviewer; the form's own activity when empty. */
  activityId?: string | null;
  error?: string;
  verifiedAt?: string;
  syncedAt?: string;
}

const DB = 'eseda-scans';
const STORE = 'sheets';
let opened: Promise<IDBDatabase> | null = null;

const open = () => (opened ??= new Promise((resolve, reject) => {
  const request = indexedDB.open(DB, 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => { opened = null; reject(request.error); };
}));

const run = async <T,>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
  const db = await open();
  return new Promise((resolve, reject) => {
    const request = action(db.transaction(STORE, mode).objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
};

export const saveSheet = (sheet: ScanSheet) => run('readwrite', store => store.put(sheet));
export const loadSheets = async () => ((await run('readonly', store => store.getAll())) as ScanSheet[]).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
export const removeSheet = (id: string) => run('readwrite', store => store.delete(id));
