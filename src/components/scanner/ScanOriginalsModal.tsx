import { useEffect, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import { apiFetch } from '../../utils/api';

/** The original page images kept for a scanned paper (private bucket, short-lived signed links). */
export function ScanOriginalsModal({ evaluationId, onClose }: { evaluationId: string; onClose: () => void }) {
  const [images, setImages] = useState<Array<{ page: number; url: string }> | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const response = await apiFetch(`/api/admin/scanned-evaluations/${encodeURIComponent(evaluationId)}/images`);
        const body = await response.json() as { images?: Array<{ page: number; url: string }>; error?: string };
        if (!live) return;
        if (!response.ok) setError(body.error || 'The images could not be loaded.'); else setImages(body.images || []);
      } catch { if (live) setError('The images could not be loaded.'); }
    })();
    return () => { live = false; };
  }, [evaluationId]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4" role="dialog" aria-modal="true" aria-label="Original scan">
      <div className="max-h-[90vh] w-full max-w-3xl overflow-auto rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">Original scan</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1 text-slate-600 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>
        {!images && !error && <p className="inline-flex items-center gap-2 text-sm text-slate-600"><Loader2 className="h-4 w-4 animate-spin" />Loading…</p>}
        {error && <p className="text-sm text-red-700">{error}</p>}
        {images && !images.length && <p className="text-sm text-slate-600">No original image was stored for this record (older records and Word imports have none).</p>}
        {images?.map(image => <img key={image.page} src={image.url} alt={`Original scan, page ${image.page}`} className="mb-3 w-full rounded border border-slate-200" />)}
      </div>
    </div>
  );
}
