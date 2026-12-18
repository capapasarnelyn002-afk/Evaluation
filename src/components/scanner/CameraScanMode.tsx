import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Camera, Check, CheckCircle2, Loader2, RotateCcw, X, XCircle } from 'lucide-react';
import type { Point } from '../../omr/engine';
import { detectSheet, hasMovedOn, isSteady, warpToPage } from '../../omr/liveScan';
import type { WorkerReading } from '../../omr/pipeline';

interface Props {
  onClose: () => void;
  /** Called with the pages taken, in order, when the person presses Done. */
  onDone: (files: File[]) => void;
  /** Optional quick read of each page right after it is taken, to show ✓ / ⚠ on its thumbnail. */
  check?: (blob: Blob) => Promise<WorkerReading>;
}

type ShotStatus = 'checking' | 'ok' | 'warn' | 'bad' | 'taken';
interface Shot { id: string; file: File; url: string; flattened: boolean; status: ShotStatus; note: string }

/** Width of the small frame checked while aiming (fast enough for phones, several times a second). */
const LIVE_WIDTH = 480;
/** Width used to locate the corners precisely at the moment a page is taken. */
const CAPTURE_DETECT_WIDTH = 960;
const LOOK_EVERY_MS = 250;
/** How long the sheet must stay still, with all four corners found, before it is taken by itself. */
const STEADY_MS = 1200;

const REASONS: Record<string, string> = {
  marks_not_found: 'Corner squares not found. Retake with the whole sheet in view.',
  orientation_unknown: 'The code strip at the top could not be read. Retake in better light.',
  layout_unreadable: 'The code strip at the top could not be read. Retake in better light.',
  unknown_form: 'This sheet was not printed from one of your current forms.'
};

const grayOf = (context: CanvasRenderingContext2D, width: number, height: number) => {
  const rgba = context.getImageData(0, 0, width, height).data;
  const data = new Uint8Array(width * height);
  for (let i = 0, j = 0; j < data.length; i += 4, j++) data[j] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29) >> 8;
  return { width, height, data };
};

const toBlob = (canvas: HTMLCanvasElement) => new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));

/**
 * Scan mode, like a phone scanner app but made for the printed answer sheets: while the camera is aimed, the four
 * black corner squares are looked for and outlined in green. When all four are found and the paper is still, the
 * page is taken by itself, straightened and cropped to a flat A4 page, and shown as a thumbnail with a quick check
 * (✓ readable, ⚠ unclear marks, ✗ not readable). A page can be retaken from its thumbnail.
 */
export const CameraScanMode: React.FC<Props> = ({ onClose, onDone, check }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const shotsRef = useRef<Shot[]>([]);
  shotsRef.current = shots;
  const [error, setError] = useState('');
  const [auto, setAuto] = useState(true);
  const [steady, setSteady] = useState(0);
  const [flash, setFlash] = useState(false);
  const [busy, setBusy] = useState(false);
  const [videoSize, setVideoSize] = useState({ width: 0, height: 0 });
  const [corners, setCorners] = useState<Point[] | null>(null);
  const [armed, setArmed] = useState(true);
  const [preview, setPreview] = useState<Shot | null>(null);

  // Live tracking state (refs, so the timer does not restart on every change).
  const armedRef = useRef(true);
  const takenAt = useRef<Point[] | null>(null);
  const previous = useRef<Point[] | null>(null);
  const stillSince = useRef(0);
  const misses = useRef(0);
  const capturing = useRef(false);

  const setArmedBoth = (value: boolean) => { armedRef.current = value; setArmed(value); };
  const updateShot = (id: string, change: Partial<Shot>) => setShots(current => current.map(shot => (shot.id === id ? { ...shot, ...change } : shot)));

  const runCheck = useCallback(async (shot: Shot) => {
    if (!check) return;
    try {
      const reading = await check(shot.file);
      if (!reading.ok) { updateShot(shot.id, { status: 'bad', note: REASONS[reading.reason || ''] || 'This page could not be read. Retake it.' }); return; }
      const unclear = Object.values(reading.items).filter(item => item.status === 'multiple' || item.status === 'uncertain').length;
      const where = reading.page && reading.total ? `Page ${reading.page} of ${reading.total}` : 'Readable';
      updateShot(shot.id, unclear
        ? { status: 'warn', note: `${where}: ${unclear} unclear or double mark${unclear === 1 ? '' : 's'}. Check the shading, then retake.` }
        : { status: 'ok', note: `${where}: all marks read clearly.` });
    } catch { updateShot(shot.id, { status: 'taken', note: 'Taken. It will be read when you press Done.' }); }
  }, [check]);

  /** Takes the current camera picture; straightens it when the four corner squares are found. */
  const capture = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || capturing.current) return;
    capturing.current = true; setBusy(true);
    try {
      const width = video.videoWidth, height = video.videoHeight;
      const full = document.createElement('canvas');
      full.width = width; full.height = height;
      const fullContext = full.getContext('2d', { willReadFrequently: true });
      if (!fullContext) return;
      fullContext.drawImage(video, 0, 0);
      setFlash(true); window.setTimeout(() => setFlash(false), 160);

      // Find the corners again on this exact picture, a little larger than while aiming, for a precise crop.
      const scale = Math.min(1, CAPTURE_DETECT_WIDTH / width);
      const small = document.createElement('canvas');
      small.width = Math.round(width * scale); small.height = Math.round(height * scale);
      const smallContext = small.getContext('2d', { willReadFrequently: true });
      let marks: Point[] | null = null;
      if (smallContext) {
        smallContext.drawImage(full, 0, 0, small.width, small.height);
        marks = detectSheet(grayOf(smallContext, small.width, small.height));
      }

      let output: HTMLCanvasElement = full;
      let flattened = false;
      if (marks) {
        const flat = warpToPage({ width, height, data: fullContext.getImageData(0, 0, width, height).data }, marks.map(p => ({ x: p.x / scale, y: p.y / scale })), 4);
        if (flat) {
          const canvas = document.createElement('canvas');
          canvas.width = flat.width; canvas.height = flat.height;
          const context = canvas.getContext('2d');
          if (context) {
            const pixels = context.createImageData(flat.width, flat.height);
            pixels.data.set(flat.data);
            context.putImageData(pixels, 0, 0);
            output = canvas; flattened = true;
          }
        }
      }
      const blob = await toBlob(output);
      if (!blob) return;
      const number = shotsRef.current.length + 1;
      const file = new File([blob], `scan-page-${number}.jpg`, { type: 'image/jpeg' });
      const shot: Shot = {
        id: crypto.randomUUID(), file, url: URL.createObjectURL(blob), flattened,
        status: check ? 'checking' : 'taken',
        note: flattened ? (check ? 'Checking…' : 'Straightened and cropped.') : 'The 4 black corner squares were not all visible. Hold the phone a little farther so the whole page fits, lay the paper flat, avoid shadow and glare, then retake.'
      };
      setShots(current => [...current, shot]);
      takenAt.current = previous.current;
      setArmedBoth(false);
      stillSince.current = 0; setSteady(0);
      void runCheck(shot);
    } finally { capturing.current = false; setBusy(false); }
  }, [check, runCheck]);

  const [attempt, setAttempt] = useState(0);

  // Scan in portrait, like the paper: lock the screen upright where the browser allows it (Android Chrome needs full screen for this).
  useEffect(() => {
    const orientation = screen.orientation as ScreenOrientation & { lock?: (mode: string) => Promise<void> };
    let locked = false;
    void (async () => {
      try { await document.documentElement.requestFullscreen?.(); } catch { /* not allowed here: the lock below may still work */ }
      try { await orientation.lock?.('portrait'); locked = true; } catch { /* iPhone and some browsers cannot lock: the page still works upright */ }
    })();
    return () => {
      if (locked) { try { orientation.unlock?.(); } catch { /* ignore */ } }
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    };
  }, []);
  const photoInput = useRef<HTMLInputElement>(null);

  // Open the rear camera. From the best picture to the most basic request, so every phone, tablet and laptop camera can open.
  useEffect(() => {
    let cancelled = false;
    setError('');
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setError('This browser cannot open the live camera here (it needs a secure https page and an up-to-date browser such as Chrome, Safari, Edge or Firefox). Use the phone camera button below instead.');
      return;
    }
    // A phone held upright must give an upright (tall) picture; asking for a wide size made some phones send a small wide picture.
    const upright = window.innerHeight > window.innerWidth;
    const ladder: MediaStreamConstraints[] = [
      { video: { facingMode: { ideal: 'environment' }, width: { ideal: upright ? 1440 : 1920 }, height: { ideal: upright ? 1920 : 1440 }, aspectRatio: { ideal: upright ? 3 / 4 : 4 / 3 } }, audio: false },
      { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 2560 }, aspectRatio: { ideal: 3 / 4 } }, audio: false },
      { video: { facingMode: { ideal: 'environment' }, aspectRatio: { ideal: 3 / 4 } }, audio: false },
      { video: { facingMode: { ideal: 'environment' } }, audio: false },
      { video: true, audio: false }
    ];
    (async () => {
      let lastError: unknown = null;
      for (const constraints of ladder) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia(constraints);
          if (cancelled) { stream.getTracks().forEach(track => track.stop()); return; }
          streamRef.current = stream;
          const video = videoRef.current;
          if (video) {
            video.srcObject = stream;
            video.onloadedmetadata = async () => {
              // Upright phone but a wide picture: ask the camera for the tall shape once, so the sheet fills the screen.
              if (upright && video.videoWidth > video.videoHeight) {
                const track = stream.getVideoTracks()[0];
                try { await track?.applyConstraints({ width: { ideal: video.videoHeight }, height: { ideal: video.videoWidth }, aspectRatio: { ideal: 3 / 4 } }); } catch { /* keep the picture the camera gives */ }
                await new Promise(resolve => setTimeout(resolve, 300));
              }
              setVideoSize({ width: video.videoWidth, height: video.videoHeight });
            };
            void video.play().catch(() => undefined);
          }
          return;
        } catch (failure) {
          lastError = failure;
          const name = failure instanceof DOMException ? failure.name : '';
          if (name === 'NotAllowedError' || name === 'SecurityError') break; // asking again with other settings will not help
        }
      }
      if (cancelled) return;
      const name = lastError instanceof DOMException ? lastError.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') setError('Camera access is blocked. Tap the lock or camera icon in the address bar, allow Camera for this site, then press Try again. You can also use the phone camera button below.');
      else if (name === 'NotFoundError' || name === 'OverconstrainedError') setError('No camera was found on this device. Use the phone camera button below, or upload a PDF from the scanner.');
      else if (name === 'NotReadableError' || name === 'AbortError') setError('The camera is being used by another app or tab. Close it, then press Try again.');
      else setError('The camera could not be opened. Press Try again, or use the phone camera button below.');
    })();
    return () => { cancelled = true; streamRef.current?.getTracks().forEach(track => track.stop()); streamRef.current = null; };
  }, [attempt]);

  // Free the thumbnail pictures when the screen closes.
  useEffect(() => () => { shotsRef.current.forEach(shot => URL.revokeObjectURL(shot.url)); }, []);

  // Look for the sheet several times a second; take it when all four corners are found and it is still.
  useEffect(() => {
    if (error) return;
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      if (!video || !video.videoWidth || !context || capturing.current) return;
      const width = video.videoWidth, height = video.videoHeight;
      const scale = Math.min(1, LIVE_WIDTH / width);
      canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const found = detectSheet(grayOf(context, canvas.width, canvas.height));
      const points = found ? found.map(p => ({ x: p.x / scale, y: p.y / scale })) : null;
      setCorners(points);

      // After a page is taken, wait for the next page: the sheet leaves the view, or a different/moved sheet appears.
      if (!armedRef.current) {
        if (!points) { misses.current++; if (misses.current >= 2) setArmedBoth(true); }
        else { misses.current = 0; if (takenAt.current && hasMovedOn(takenAt.current, points, width, height)) setArmedBoth(true); }
      } else misses.current = 0;

      const still = isSteady(previous.current, points, width, height);
      previous.current = points;
      if (!auto || !armedRef.current || !points || !still) { stillSince.current = 0; setSteady(0); return; }
      if (!stillSince.current) stillSince.current = Date.now();
      const held = Date.now() - stillSince.current;
      setSteady(Math.min(1, held / STEADY_MS));
      if (held >= STEADY_MS) { stillSince.current = 0; void capture(); }
    }, LOOK_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [auto, error, capture]);

  const removeShot = (id: string) => {
    setShots(current => {
      const gone = current.find(shot => shot.id === id);
      if (gone) URL.revokeObjectURL(gone.url);
      return current.filter(shot => shot.id !== id);
    });
    setPreview(null);
    setArmedBoth(true); takenAt.current = null;
  };

  const done = () => { streamRef.current?.getTracks().forEach(track => track.stop()); onDone(shotsRef.current.map(shot => shot.file)); };

  const found = Boolean(corners);
  const hint = error ? '' : !armed
    ? 'Page taken. Put down the next page (or turn the page over).'
    : found
      ? (auto ? 'All 4 corners found. Hold still…' : 'All 4 corners found. Press the round button.')
      : 'Fit the whole sheet in view so all 4 black corner squares show.';
  const guide = (x: number, y: number, dx: number, dy: number, key: string) => {
    const size = Math.min(videoSize.width, videoSize.height) * 0.08;
    return <path key={key} d={`M ${x} ${y + dy * size} L ${x} ${y} L ${x + dx * size} ${y}`} fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth={Math.max(3, size * 0.08)} strokeLinecap="round" />;
  };
  const inset = Math.min(videoSize.width, videoSize.height) * 0.06;
  const markSize = Math.min(videoSize.width, videoSize.height) * 0.045;
  const icon = (status: ShotStatus) => status === 'ok' ? <CheckCircle2 className="w-4 h-4 text-emerald-400" />
    : status === 'warn' ? <AlertTriangle className="w-4 h-4 text-amber-400" />
      : status === 'bad' ? <XCircle className="w-4 h-4 text-red-400" />
        : status === 'checking' ? <Loader2 className="w-4 h-4 text-white animate-spin" /> : <Check className="w-4 h-4 text-white" />;

  return createPortal(
    <div className="fixed inset-0 z-[70] bg-black flex flex-col" role="dialog" aria-modal="true" aria-label="Scan mode">
      <div className="flex items-center justify-between px-4 py-3 text-white text-sm">
        <span className="font-semibold">Scan mode · {shots.length} page{shots.length === 1 ? '' : 's'}</span>
        <button type="button" onClick={onClose} className="p-1.5 rounded-lg bg-white/10 cursor-pointer" aria-label="Close"><X className="w-5 h-5" /></button>
      </div>

      <div className="relative flex-1 min-h-0 overflow-hidden">
        {error ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center text-sm text-white">
            <p>{error}</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setAttempt(value => value + 1)} className="px-4 py-2 rounded-lg bg-white/15 cursor-pointer">Try again</button>
              <button type="button" onClick={() => photoInput.current?.click()} className="px-4 py-2 rounded-lg bg-emerald-600 cursor-pointer">Phone camera</button>
            </div>
            <input ref={photoInput} type="file" accept="image/*" capture="environment" multiple className="sr-only" aria-label="Take a photo with the phone camera app"
              onChange={event => { const files = Array.from(event.target.files || []); event.target.value = ''; if (files.length) onDone(files); }} />
          </div>
        ) : (
          <>
            <video ref={videoRef} playsInline muted className="absolute inset-0 w-full h-full object-contain" />
            {videoSize.width > 0 && (
              <svg className="pointer-events-none absolute inset-0 w-full h-full" viewBox={`0 0 ${videoSize.width} ${videoSize.height}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
                {corners ? (
                  <>
                    <polygon points={corners.map(p => `${p.x},${p.y}`).join(' ')} fill={armed ? 'rgba(16,185,129,0.18)' : 'rgba(255,255,255,0.12)'} stroke={armed ? '#10b981' : '#ffffff'} strokeWidth={Math.max(3, markSize * 0.12)} strokeLinejoin="round" />
                    {corners.map((p, index) => <rect key={index} x={p.x - markSize / 2} y={p.y - markSize / 2} width={markSize} height={markSize} rx={markSize * 0.15} fill="none" stroke={armed ? '#10b981' : '#ffffff'} strokeWidth={Math.max(3, markSize * 0.12)} />)}
                  </>
                ) : (
                  [guide(inset, inset, 1, 1, 'tl'), guide(videoSize.width - inset, inset, -1, 1, 'tr'), guide(videoSize.width - inset, videoSize.height - inset, -1, -1, 'br'), guide(inset, videoSize.height - inset, 1, -1, 'bl')]
                )}
              </svg>
            )}
            <div className="pointer-events-none absolute left-1/2 -translate-x-1/2 top-3 max-w-[90%] rounded-full bg-black/60 px-3 py-1.5 text-center text-xs text-white flex items-center gap-1.5">
              <span className={`inline-block w-2 h-2 rounded-full shrink-0 ${found && armed ? 'bg-emerald-400' : found ? 'bg-white' : 'bg-red-400'}`} />{hint}
            </div>
            <div className="pointer-events-none absolute left-6 right-6 bottom-4 h-1.5 rounded-full bg-white/25">
              <div className="h-full rounded-full bg-emerald-400 transition-[width] duration-200" style={{ width: `${steady * 100}%` }} />
            </div>
            {flash && <div className="absolute inset-0 bg-white/70" />}
          </>
        )}
      </div>

      {shots.length > 0 && (
        <div className="flex gap-2 overflow-x-auto px-4 pt-3" aria-label="Pages taken">
          {shots.map((shot, index) => (
            <button key={shot.id} type="button" onClick={() => setPreview(shot)} title={shot.note}
              className="relative shrink-0 w-14 h-[78px] rounded-md overflow-hidden border border-white/30 bg-white cursor-pointer" aria-label={`Page ${index + 1}: ${shot.note}`}>
              <img src={shot.url} alt="" className="w-full h-full object-cover" />
              <span className="absolute top-0.5 right-0.5 rounded-full bg-black/70 p-0.5">{icon(shot.status)}</span>
              <span className="absolute bottom-0 left-0 right-0 bg-black/60 text-[10px] text-white text-center">{index + 1}</span>
            </button>
          ))}
        </div>
      )}

      <div className="px-4 py-3 text-white space-y-2">
        <p className="text-xs text-center text-white/80">Lay the paper flat in good light. Each page is straightened and cropped automatically. Tap a thumbnail to check or retake it.</p>
        <div className="flex items-center justify-between gap-3">
          <label className="flex items-center gap-1.5 text-xs"><input type="checkbox" checked={auto} onChange={event => setAuto(event.target.checked)} />Auto-capture</label>
          <button type="button" onClick={() => void capture()} disabled={Boolean(error) || busy} aria-label="Take page"
            className="w-14 h-14 rounded-full bg-white text-slate-900 flex items-center justify-center cursor-pointer disabled:opacity-40">
            {busy ? <Loader2 className="w-6 h-6 animate-spin" /> : <Camera className="w-6 h-6" />}
          </button>
          <button type="button" onClick={done} disabled={!shots.length || busy} className="px-4 py-2 rounded-lg bg-emerald-600 text-sm font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-40"><Check className="w-4 h-4" />Done</button>
        </div>
      </div>

      {preview && (
        <div className="absolute inset-0 z-10 bg-black flex flex-col" role="dialog" aria-label="Page preview">
          <div className="flex items-center justify-between px-4 py-3 text-white text-sm">
            <span className="font-semibold">Page {shots.findIndex(shot => shot.id === preview.id) + 1}</span>
            <button type="button" onClick={() => setPreview(null)} className="p-1.5 rounded-lg bg-white/10 cursor-pointer" aria-label="Close preview"><X className="w-5 h-5" /></button>
          </div>
          <div className="flex-1 min-h-0 flex items-center justify-center p-3">
            <img src={preview.url} alt="Page taken" className="max-h-full max-w-full object-contain bg-white" />
          </div>
          <div className="px-4 py-3 space-y-3 text-white">
            <p className="text-sm flex items-start gap-2">{icon(shots.find(shot => shot.id === preview.id)?.status ?? preview.status)}<span>{shots.find(shot => shot.id === preview.id)?.note ?? preview.note}</span></p>
            <div className="flex gap-2 justify-end">
              <button type="button" onClick={() => setPreview(null)} className="px-4 py-2 rounded-lg bg-white/10 text-sm cursor-pointer">Keep</button>
              <button type="button" onClick={() => removeShot(preview.id)} className="px-4 py-2 rounded-lg bg-red-600 text-sm font-semibold flex items-center gap-1.5 cursor-pointer"><RotateCcw className="w-4 h-4" />Retake</button>
            </div>
          </div>
        </div>
      )}
    </div>,
    document.body
  );
};
