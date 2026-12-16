/// <reference lib="webworker" />
// Runs the page recognition off the main thread so the screen stays responsive while a batch is processed.
import { readPage, type GrayImage } from './engine';
import type { PaperTemplate } from './template';

let templates = new Map<number, PaperTemplate>();
type In = { type: 'templates'; list: PaperTemplate[] } | { type: 'read'; id: number; image: { width: number; height: number; buffer: ArrayBuffer }; forced?: { formId: string; page: number } };

self.onmessage = (event: MessageEvent<In>) => {
  const message = event.data;
  if (message.type === 'templates') { templates = new Map(message.list.map(template => [template.code, template])); return; }
  try {
    const img: GrayImage = { width: message.image.width, height: message.image.height, data: new Uint8Array(message.image.buffer) };
    const forcedTemplate = message.forced ? [...templates.values()].find(template => template.formId === message.forced!.formId) : undefined;
    const reading = readPage(img, code => templates.get(code) ?? null, forcedTemplate ? { template: forcedTemplate, page: message.forced!.page } : undefined);
    const { template, ...rest } = reading;
    (self as unknown as Worker).postMessage({ id: message.id, reading: { ...rest, formId: template?.formId } });
  } catch (error) {
    (self as unknown as Worker).postMessage({ id: message.id, error: error instanceof Error ? error.message : String(error) });
  }
};
