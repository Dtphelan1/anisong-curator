import type { Phase } from '../../lib/session';
import { KeyOverlay, type KeyRow } from '../triage/Feedback';

type Row = KeyRow;

const MOVE: Row[] = [
  [['J', '→'], 'Next song'],
  [['K', '←'], 'Previous song'],
  [['Space'], 'Play / pause the preview'],
  [['C'], 'Not it? Other candidates'],
  [['/'], 'Search Apple Music or paste a link'],
  [['U'], 'Undo the last decision (again for the one before)'],
  [['?'], 'Show or hide this list'],
  [['Esc'], 'Close'],
];
const REVIEW: Row[] = [
  [['1'], 'Keep (Hold back, for a song you already have)'],
  [['⇧1'], 'Add anyway: a song you already have'],
  [['2'], 'Skip'],
  [['3'], 'Later'],
  [['⇧3'], 'Later: the whole show'],
];
const HAVE: Row[] = [
  [['1'], 'Add anyway'],
  [['2'], 'Skip (the default)'],
];

/** The review's keyboard shortcuts, on `?` (replacing the inline legend). */
export function KeyHelp({ phase, onClose }: { phase: Phase; onClose: () => void }) {
  return (
    <KeyOverlay onClose={onClose} sections={[
      { title: phase === 'have' ? 'Already have' : 'Decide', rows: phase === 'have' ? HAVE : REVIEW },
      { title: 'Move and check', rows: MOVE },
    ]} />
  );
}
