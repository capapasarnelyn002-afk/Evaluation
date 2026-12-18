import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, Check, X } from 'lucide-react';

interface Props {
  onClose: () => void;
  /** Called with the pages taken, in order, when the person presses Done. */
  onDone: (files: File[]) => void;
}

const SAMPLE = 48;
/** How long the paper must stay still before a page is taken by itself. */
const STEADY_MS = 1400;
const MOVEMENT_LIMIT = 6;

/**
 * Scan mode: the camera stays open with a frame to line the paper up in. A page is taken when the person
 * presses the button, or by itself once the paper has been still for a moment. The pages are plain photos;
 * the answer sheet's corner marks are used later to straighten them when they are read.
 */
export const CameraScanMode: React.FC<Props> = ({ onClose, onDone }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [pages, setPages] = useState<File[]>([]);
  const [error, setError] = useState('');
  const [auto, setAuto] = useState(true);
  const [steady, setSteady] = useState(0);
  const [flash, setFlash] = useState(false);
  const lastTaken = useRef(0);
  const pagesRef = useRef<File[]>([]);

  const capture = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext('2d')?.drawImage(video, 0, 0);
    canvas.toBlob(blob => {
      if (!blob) return;
      const file = new File([blob], `scan-page-${pagesRef.current.length + 1}.jpg`, { type: 'image/jpeg' });
      pagesRef.current = [...pagesRef.current, file];
      setPages(pagesRef.current);
      lastTaken.current = Date.now();
      setFlash(true); window.setTimeout(() => setFlash(false), 180);
    }, 'image/jpeg', 0.92);
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!navigator.mediaDevices?.getUserMedia) { setError('This browser cannot open the camera here. Use a PDF file from the scanner instead.'); return; }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 2560 } }, audio: false })
      .then(stream => {
        if (cancelled) { stream.getTracks().forEach(track => track.stop()); return; }
        streamRef.current = stream;
        if (videoRef.current) { videoRef.current.srcObject = stream; void videoRef.current.play().catch(() => undefined); }
      })
      .catch(() => setError('The camera could not be opened. Allow camera access for this site, or use a PDF file from the scanner instead.'));
    return () => { cancelled = true; streamRef.current?.getTracks().forEach(track => track.stop()); };
  }, []);

  // Watch how much the picture moves; when it is still and bright, take the page.
  useEffect(() => {
    if (!auto || error) return;
    const canvas = document.createElement('canvas'); canvas.width = SAMPLE; canvas.height = SAMPLE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    let previous: Uint8ClampedArray | null = null;
    let stillSince = 0;
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || !video.videoWidth || !context) return;
      context.drawImage(video, 0, 0, SAMPLE, SAMPLE);
      const data = context.getImageData(0, 0, SAMPLE, SAMPLE).data;
      let movement = 0; let brightness = 0;
      for (let i = 0; i < data.length; i += 4) {
        const value = (data[i] + data[i + 1] + data[i + 2]) / 3;
        brightness += value;
        if (previous) movement += Math.abs(value - (previous[i] + previous[i + 1] + previous[i + 2]) / 3);
      }
      const pixels = data.length / 4;
      movement /= pixels; brightness /= pixels;
      previous = new Uint8ClampedArray(data);
      const ready = movement < MOVEMENT_LIMIT && brightness > 110 && Date.now() - lastTaken.current > 3000;
      if (!ready) { stillSince = 0; setSteady(0); return; }
      if (!stillSince) stillSince = Date.now();
      const held = Date.now() - stillSince;
      setSteady(Math.min(1, held / STEADY_MS));
      if (held >= STEADY_MS) { stillSince = 0; setSteady(0); capture(); }
    }, 200);
    return () => window.clearInterval(timer);
  }, [auto, error, capture]);

  const done = () => { streamRef.current?.getTracks().forEach(track => track.stop()); onDone(pagesRef.current); };

  return createPortal(
    <div className="fixed inset-0 z-[70] bg-black flex flex-col" role="dialog" aria-modal="true" aria-label="Scan mode">
      <div className="flex items-center justify-between px-4 py-3 text-white text-sm">
        <span className="font-semibold">Scan mode · {pages.length} page{pages.length === 1 ? '' : 's'}</span>
        <button type="button" onClick={onClose} className="p-1.5 rounded-lg bg-white/10 cursor-pointer" aria-label="Close"><X className="w-5 h-5" /></button>
      </div>
      <div className="relative flex-1 min-h-0 flex items-center justify-center overflow-hidden">
        {error ? <p className="px-6 text-center text-sm text-white">{error}</p> : (
          <>
            <video ref={videoRef} playsInline muted className="max-h-full max-w-full object-contain" />
            <div className="pointer-events-none absolute inset-6 rounded-xl border-2 border-dashed border-white/80" />
            <div className="pointer-events-none absolute left-6 right-6 bottom-8 h-1.5 rounded-full bg-white/25">
              <div className="h-full rounded-full bg-emerald-400" style={{ width: `${steady * 100}%` }} />
            </div>
            {flash && <div className="absolute inset-0 bg-white/70" />}
          </>
        )}
      </div>
      <div className="px-4 py-3 text-white space-y-2">
        <p className="text-xs text-center text-white/80">Lay the paper flat in good light and fit the whole page inside the frame. {auto ? 'Hold still and the page is taken by itself.' : 'Press the round button to take each page.'}</p>
        <div className="flex items-center justify-between gap-3">
          <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={auto} onChange={event => setAuto(event.target.checked)} />Auto-capture</label>
          <button type="button" onClick={capture} disabled={Boolean(error)} aria-label="Take page" className="w-14 h-14 rounded-full bg-white text-slate-900 flex items-center justify-center cursor-pointer disabled:opacity-40"><Camera className="w-6 h-6" /></button>
          <button type="button" onClick={done} disabled={!pages.length} className="px-4 py-2 rounded-lg bg-emerald-600 text-sm font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"><Check className="w-4 h-4" />Done</button>
        </div>
      </div>
    </div>,
    document.body
  );
};
