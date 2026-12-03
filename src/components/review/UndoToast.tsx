import type { UndoEntry } from '../../lib/session';

export interface ToastState {
  entry: UndoEntry;
  /** The entry was just undone: the toast confirms it, with no Undo button. */
  undone?: boolean;
}

/**
 * "Kept *Hologram* (held back) · Undo". Fixed to the bottom edge, so it never
 * moves the song card (banners that came and went between songs were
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
