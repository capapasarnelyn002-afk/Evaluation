/// <reference lib="webworker" />
// Reads QF-EX13 pages off the main thread so the screen stays responsive.
import { readQfPage } from './read';

self.onmessage = (event: MessageEvent<{ id: number; image: { width: number; height: number; buffer: ArrayBuffer } }>) => {
  const { id, image } = event.data;
  try {
    const reading = readQfPage({ width: image.width, height: image.height, data: new Uint8Array(image.buffer) });
    const transfer: ArrayBuffer[] = [];
    const wire = reading.corrected ? { ...reading, corrected: { width: reading.corrected.width, height: reading.corrected.height, data: new Uint8ClampedArray(reading.corrected.data) } } : reading;
    if (wire.corrected) transfer.push(wire.corrected.data.buffer as ArrayBuffer);
    (self as unknown as Worker).postMessage({ id, reading: wire }, transfer);
  } catch (error) {
    (self as unknown as Worker).postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
