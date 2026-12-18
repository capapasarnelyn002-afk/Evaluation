/** Browser side of the QF-EX13 scanner: runs the reader in a Web Worker (or on the main thread when workers are unavailable). */
import { blobToGray } from '../pipeline';
import { readQfPage, type PageReading } from './read';

export class QfClient {
  private worker: Worker | null = null;
  private pending = new Map<number, { resolve: (reading: PageReading) => void; reject: (error: Error) => void }>();
  private nextId = 1;

  constructor() {
    try {
      this.worker = new Worker(new URL('./qf13.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = event => {
        const waiting = this.pending.get(event.data.id);
        if (!waiting) return;
        this.pending.delete(event.data.id);
        if (event.data.error) waiting.reject(new Error(event.data.error)); else waiting.resolve(event.data.reading as PageReading);
      };
      this.worker.onerror = () => { this.worker?.terminate(); this.worker = null; for (const waiting of this.pending.values()) waiting.reject(new Error('The reader stopped. Try again.')); this.pending.clear(); };
    } catch { this.worker = null; }
  }

  async read(blob: Blob): Promise<PageReading> {
    const gray = await blobToGray(blob);
    if (!this.worker) return readQfPage(gray);
    const id = this.nextId++;
    const copy = new Uint8Array(gray.data).buffer;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker!.postMessage({ id, image: { width: gray.width, height: gray.height, buffer: copy } }, [copy]);
    });
  }

  dispose() { this.worker?.terminate(); this.worker = null; }
}

const hex = (digest: ArrayBuffer) => [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');

/** SHA-256 of an uploaded file, as hex. */
export const hashFile = async (file: Blob): Promise<string> => hex(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));

/**
 * 32 hex characters that identify a set of uploaded files: the same files in any order give the same value. It is only used to notice
 * that the very same files were saved before (the original form has no printed sheet number).
 */
export async function combineHashes(hashes: string[]): Promise<string> {
  const unique = [...new Set(hashes)].sort();
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(unique.join('|')))).slice(0, 32);
}
