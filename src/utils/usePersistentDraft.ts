import { useCallback, useEffect, useRef, useState } from 'react';
import { draftStore } from './draftStore';

/**
 * Restores an unfinished form once when it opens and then saves every change on this device.
 * `key` is null while the form is not ready (or must not be saved, such as a preview).
 */
export function usePersistentDraft<T>(key: string | null, value: T, onRestore: (draft: T) => void, hasContent: (value: T) => boolean) {
  const [restored, setRestored] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const active = useRef(false);
  const restoreRef = useRef(onRestore); restoreRef.current = onRestore;
  const contentRef = useRef(hasContent); contentRef.current = hasContent;

  useEffect(() => {
    active.current = false; setRestored(false); setSavedAt(null);
    if (!key) return;
    let cancelled = false;
    void draftStore.load<T>(key).then(draft => {
      if (cancelled) return;
      if (draft && contentRef.current(draft)) { restoreRef.current(draft); setRestored(true); }
      active.current = true;
    });
    return () => { cancelled = true; active.current = false; };
  }, [key]);

  const serialized = JSON.stringify(value);
  useEffect(() => {
    if (!key || !active.current) return;
    const timer = window.setTimeout(() => {
      if (!active.current) return;
      if (!contentRef.current(value)) { void draftStore.clear(key); return; }
      void draftStore.save(key, value).then(at => { if (at && active.current) setSavedAt(at); });
    }, 400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, serialized]);

  /** Removes the saved draft for good (after a submit, a queued save or "start over"). */
  const clear = useCallback(() => {
    active.current = false; setRestored(false); setSavedAt(null);
    if (key) void draftStore.clear(key);
  }, [key]);

  return { restored, savedAt, clear };
}
