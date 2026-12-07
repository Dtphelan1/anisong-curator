/**
 * Feedback shared by the triage views: the undo toast (and its stack), the
 * screen-reader live region, and the `?` keyboard-shortcut overlay.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

/** How long the undo toast stays up. */
export const TOAST_MS = 5000;
/** How many decisions `U` can walk back. */
export const UNDO_LIMIT = 10;

export interface Undoable {
  id: number;
  /** "Kept", "Linked", "Later: 3 songs of". */
  verb: string;
  /** The item's name, in italics after the verb. */
  title: string;
}

export interface ToastState<T extends Undoable = Undoable> {
  entry: T;
  /** The entry was just undone: the toast confirms it, with no Undo button. */
  undone?: boolean;
}

/**
 * "Kept *Hologram* (held back) · Undo". Fixed to the bottom edge, so it never
 * moves the card (banners that came and went between items were
 * disorienting). `U` does the same as the button, a step at a time.
 */
export function UndoToast({ toast, canUndo, onUndo, onClose }: { toast: ToastState | null; canUndo: boolean; onUndo: () => void; onClose: () => void }) {
  if (!toast) return null;
  const { entry, undone } = toast;
  return (
    <div className="undo-toast" role="group" aria-label="Last decision">
      <span className="undo-text">
        {undone ? 'Undone: ' : ''}{entry.verb}{entry.title && <> <i>{entry.title}</i></>}
      </span>
      {!undone && canUndo && (
        <button className="undo-btn" onClick={onUndo} title="Undo (U)">Undo <kbd>U</kbd></button>
      )}
      <button className="undo-close" onClick={onClose} aria-label="Dismiss">✕</button>
    </div>
  );
}

/**
 * The undo stack and its toast: push an entry when deciding, pop it on `U`.
 * The caller restores the state; this only keeps the entries and the toast.
 */
export function useUndoStack<T extends Undoable>() {
  const [stack, setStack] = useState<T[]>([]);
  const [toast, setToast] = useState<ToastState<T> | null>(null);
  const seq = useRef(0);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(t);
  }, [toast]);
  const nextId = useCallback(() => ++seq.current, []);
  const push = useCallback((entry: T) => {
    setStack((s) => [...s, entry].slice(-UNDO_LIMIT));
    setToast({ entry });
  }, []);
  /** The entry `U` would undo, if any. */
  const top = stack[stack.length - 1];
  const pop = useCallback(() => setStack((s) => s.slice(0, -1)), []);
  const showUndone = useCallback((entry: T) => setToast({ entry, undone: true }), []);
  const close = useCallback(() => setToast(null), []);
  const canUndo = !!top && top.id === toast?.entry.id;
  return { stack, top, toast, canUndo, nextId, push, pop, showUndone, close };
}

/** One polite live region. Same text twice still announces (a trailing no-break space makes it a change). */
export function useAnnouncer() {
  const [text, setText] = useState('');
  const say = useCallback((t: string) => setText((prev) => (prev === t ? `${t}\u00a0` : t)), []);
  return { text, say };
}

export function LiveRegion({ text }: { text: string }) {
  return <p className="sr-only sr-live" role="status" aria-live="polite">{text}</p>;
}

export type KeyRow = [keys: string[], what: string];
export interface KeySection { title: string; rows: KeyRow[] }

/** The keyboard shortcuts, on `?` (replacing an inline legend). */
export function KeyOverlay({ sections, onClose }: { sections: KeySection[]; onClose: () => void }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => { before?.focus?.(); };
  }, []);
  return (
    <div className="keyhelp-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="keyhelp" role="dialog" aria-modal="true" aria-labelledby="keyhelp-title">
        <div className="keyhelp-top">
          <h2 id="keyhelp-title">Keyboard shortcuts</h2>
          <button ref={close} className="icon-btn" onClick={onClose} aria-label="Close shortcuts" title="Close (Esc)">✕</button>
        </div>
        <div className="keyhelp-cols">
          {sections.map((s) => <KeyTable key={s.title} title={s.title} rows={s.rows} />)}
        </div>
      </div>
    </div>
  );
}

function KeyTable({ title, rows }: KeySection) {
  return (
    <section>
      <h3 className="eyebrow">{title}</h3>
      <dl className="keyhelp-list">
        {rows.map(([ks, what]) => (
          <div key={what} className="keyhelp-row">
            <dt>{ks.map((k, i) => <span key={k}>{i > 0 && <span className="muted"> / </span>}<kbd>{k}</kbd></span>)}</dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** Where an inline legend would be: one quiet button for the `?` overlay. */
export function KeyLegendButton({ onOpen }: { onOpen: () => void }) {
  return (
    <p className="legend">
      <button className="link legend-btn" onClick={onOpen} title="Keyboard shortcuts (?)">Keyboard shortcuts <kbd>?</kbd></button>
    </p>
  );
}
