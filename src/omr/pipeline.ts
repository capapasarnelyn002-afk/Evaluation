/**
 * Browser side of the scanner: turns PDF and image files into page pictures, and runs recognition in a Web Worker.
 * TIFF files cannot be opened by browsers; the page tells the user to export them as PDF, JPG or PNG.
 */
import type { EvaluationForm } from '../types';
import { readPage, type GrayImage, type PageReading } from './engine';
import { LATEST_LAYOUT, LAYOUT_V1, buildTemplate, type PaperTemplate } from './template';

export const TARGET_WIDTH = 1600;
export const ACCEPTED = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

export class UnsupportedFileError extends Error {}

const canvasToBlob = (canvas: HTMLCanvasElement) => new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Could not save the page picture.'))), 'image/jpeg', 0.88));

async function bitmapToBlob(bitmap: ImageBitmap): Promise<Blob> {
  const scale = bitmap.width > TARGET_WIDTH ? TARGET_WIDTH / bitmap.width : 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvasToBlob(canvas);
}

/** Splits one uploaded file into page pictures (JPEG blobs, about 1600 px wide). */
export async function fileToPages(file: File, onProgress?: (done: number, total: number) => void): Promise<Blob[]> {
  const name = file.name.toLowerCase();
  if (/\.tiff?$/.test(name) || file.type === 'image/tiff') throw new UnsupportedFileError('TIFF files cannot be opened in a browser. Export the scan as PDF, JPG or PNG from the scanner software and import that file.');
  if (file.type === 'application/pdf' || name.endsWith('.pdf')) {
    const pdfjs = await import('pdfjs-dist');
    const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    const document_ = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages: Blob[] = [];
    for (let number = 1; number <= document_.numPages; number++) {
      const page = await document_.getPage(number);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: TARGET_WIDTH / base.width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: context, viewport }).promise;
      pages.push(await canvasToBlob(canvas));
      page.cleanup();
      onProgress?.(number, document_.numPages);
    }
    await document_.destroy();
    return pages;
  }
  if (/^image\/(jpeg|png)$/.test(file.type) || /\.(jpe?g|png)$/.test(name)) {
    const bitmap = await createImageBitmap(file);
    try { onProgress?.(1, 1); return [await bitmapToBlob(bitmap)]; } finally { bitmap.close(); }
  }
  throw new UnsupportedFileError(`"${file.name}" is not a PDF, JPG or PNG file.`);
}

export async function blobToGray(blob: Blob): Promise<GrayImage> {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width; canvas.height = bitmap.height;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(bitmap, 0, 0); bitmap.close();
  const rgba = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const data = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0, j = 0; j < data.length; i += 4, j++) data[j] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
  return { width: canvas.width, height: canvas.height, data };
}

export async function rotateBlob(blob: Blob, degrees: 90 | 180 | 270): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  const turned = degrees !== 180;
  const canvas = document.createElement('canvas');
  canvas.width = turned ? bitmap.height : bitmap.width; canvas.height = turned ? bitmap.width : bitmap.height;
  const context = canvas.getContext('2d')!;
  context.translate(canvas.width / 2, canvas.height / 2); context.rotate((degrees * Math.PI) / 180);
  context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2); bitmap.close();
  return canvasToBlob(canvas);
}

export type WorkerReading = Omit<PageReading, 'template'> & { formId?: string };

/** Recognition client: uses a Web Worker, and falls back to the main thread if workers are unavailable. */
export class OmrClient {
  private worker: Worker | null = null;
  private pending = new Map<number, { resolve: (reading: WorkerReading) => void; reject: (error: Error) => void }>();
  private nextId = 1;
  private templates: PaperTemplate[] = [];

  constructor() {
    try {
      this.worker = new Worker(new URL('./omr.worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = event => {
        const waiting = this.pending.get(event.data.id);
        if (!waiting) return;
        this.pending.delete(event.data.id);
        if (event.data.error) waiting.reject(new Error(event.data.error)); else waiting.resolve(event.data.reading);
      };
      this.worker.onerror = () => { this.worker?.terminate(); this.worker = null; for (const waiting of this.pending.values()) waiting.reject(new Error('The recognition worker stopped.')); this.pending.clear(); };
    } catch { this.worker = null; }
  }

  setForms(forms: EvaluationForm[]) {
    // Both layouts are kept: new sheets use the latest, sheets printed earlier are read with their own.
    this.templates = forms.flatMap(form => [buildTemplate(form, LAYOUT_V1), buildTemplate(form, LATEST_LAYOUT)]);
    this.worker?.postMessage({ type: 'templates', list: this.templates });
  }

  template(formId: string, layout: number = LATEST_LAYOUT) { return this.templates.find(template => template.formId === formId && template.layout === layout) ?? null; }
  templateByCode(code: number, layout: number) { return this.templates.find(template => template.code === code && template.layout === layout) ?? null; }

  async read(blob: Blob, forced?: { formId: string; page: number }): Promise<WorkerReading> {
    const gray = await blobToGray(blob);
    if (!this.worker) {
      const forcedTemplate = forced ? this.template(forced.formId) : null;
      const { template, ...rest } = readPage(gray, (code, layout) => this.templateByCode(code, layout), forcedTemplate ? { template: forcedTemplate, page: forced!.page } : undefined);
      return { ...rest, formId: template?.formId };
    }
    const id = this.nextId++;
    const copy = new Uint8Array(gray.data).buffer;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker!.postMessage({ type: 'read', id, image: { width: gray.width, height: gray.height, buffer: copy }, forced }, [copy]);
    });
  }

  dispose() { this.worker?.terminate(); this.worker = null; }
}
