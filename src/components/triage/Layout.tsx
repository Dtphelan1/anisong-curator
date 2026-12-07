/**
 * The triage layout: the queue on the left, the item on the right, each
 * scrolling on its own on desktop and stacked on narrow screens; and the
 * decision bar, which becomes a bar fixed to the bottom on phones.
 */
import type { ReactNode, RefObject } from 'react';

export function TriageSplit({ queue, mainRef, mainLabel, children }: {
  queue: ReactNode; mainRef: RefObject<HTMLElement>; mainLabel: string; children: ReactNode;
}) {
  return (
    <div className="rv-split">
      {queue}
      <main className="rv-main" ref={mainRef} aria-label={mainLabel}>{children}</main>
    </div>
  );
}

/** The row of decision buttons (big ones first, quiet ones after a separator). */
export function DecisionBar({ children }: { children: ReactNode }) {
  return <div className="decide" role="group" aria-label="Decide">{children}</div>;
}

/** A decision button with its key hint: <kbd> is hidden in the phone bar. */
export function DecideButton({ className, pressed, disabled, onClick, title, keyHint, children }: {
  className: string; pressed?: boolean; disabled?: boolean; onClick: () => void; title?: string; keyHint?: string; children: ReactNode;
}) {
  return (
    <button className={className} aria-pressed={pressed} disabled={disabled} onClick={onClick} title={title}>
      {children}{keyHint && <> <kbd>{keyHint}</kbd></>}
    </button>
  );
}
