import { displayTitle } from '../../lib/anilist';
import type { Decision, DecisionValue } from '../../lib/db';
import type { DupHit } from '../../lib/dedupe';
import type { ItunesTrack } from '../../lib/itunes';
import type { MatchPrefs } from '../../lib/matcher';
import type { Candidate, MatchResult } from '../../lib/matching';
import type { MatchState } from '../../lib/queueView';
import { matchReasons } from '../../lib/reasons';
import { themeLabel } from '../../lib/themeLabel';
import type { MatchStatus, ReviewItem } from '../../lib/useMatching';
import { Comparison } from './Comparison';
import { CardHead } from '../triage/common';
import { DecideButton, DecisionBar } from '../triage/Layout';
import { Player } from '../triage/Player';
import { ConfidencePill, ShowCover, STATE_TONE } from './common';
import { NotItPanel } from './NotItPanel';

/** Cover, show, "Opening 3", and a pill on the right. */
export function SongHead({ item, pill }: { item: ReviewItem; pill: React.ReactNode }) {
  return <CardHead cover={<ShowCover show={item.show} size="lg" />} over={displayTitle(item.show)} heading={themeLabel(item.theme)} pill={pill} />;
}

const DECISION_TEXT: Record<DecisionValue, string> = { keep: 'Kept', skip: 'Skipped', later: 'Later' };

export interface CardShared {
  item: ReviewItem;
  match?: MatchResult;
  chosen?: Candidate;
  status?: MatchStatus;
  error?: string;
  decision?: Decision;
  /** In-playlist hit for the chosen track. */
  hit?: DupHit;
  canCheck: boolean;
  prefs: MatchPrefs;
  country: string;
  autoplay: boolean;
  onAutoplay: (on: boolean) => void;
  audioRef: React.RefObject<HTMLAudioElement>;
  searchRef: React.RefObject<HTMLInputElement>;
  notItOpen: boolean;
  onNotIt: () => void;
  onChoose: (t: ItunesTrack) => void;
  onRetry: () => void;
  onUndo: () => void;
}

interface Props extends CardShared {
  state: MatchState;
  onDecide: (d: DecisionValue) => void;
  onAddAnyway: () => void;
  onLaterShow: () => void;
  /** Undecided songs of this show in the review, the current one included. */
  showUndecided: number;
}

/** The song under review (phase 1): comparison, player, decisions, and "Not it?". */
export function SongCard(p: Props) {
  const { item, match, chosen, status, error, decision, hit, state } = p;
  const reasons = chosen ? matchReasons(item.theme, chosen, { userPicked: match?.userPicked, linked: match?.method === 'animethemes-link', preferTvSize: p.prefs.preferTvSize }) : [];
  const others = match?.candidates.filter((c) => c.track.trackId !== match.chosenId) ?? [];
  const keptPlain = decision?.decision === 'keep' && !decision.addAnyway;
  const canOverride = hit && !(hit.sameTrack && hit.source === 'added');

  return (
    <>
      <SongHead item={item} pill={<ConfidencePill state={state} score={match?.score} />} />
      <Comparison item={item} track={chosen?.track} status={status} error={error} onRetry={p.onRetry} reasons={reasons} tone={STATE_TONE[state]} />
      <Player audioRef={p.audioRef} url={chosen?.track.previewUrl} autoplay={p.autoplay} onAutoplay={p.onAutoplay} />

      <DecisionBar>
        <DecideButton className={`btn-big btn-primary ${hit ? 'btn-have-primary' : ''}`} pressed={keptPlain} disabled={!chosen} onClick={() => p.onDecide('keep')} keyHint="1"
          title={hit ? "You already have it: hold it back from the export" : 'Keep it: it goes to the playlist'}>
          {hit ? 'Hold back' : 'Keep'}
        </DecideButton>
        <DecideButton className="btn-big btn-line" pressed={decision?.decision === 'skip'} onClick={() => p.onDecide('skip')} keyHint="2">Skip</DecideButton>
        {canOverride && (
          <DecideButton className="btn-big btn-have" pressed={decision?.decision === 'keep' && !!decision.addAnyway} disabled={!chosen} onClick={p.onAddAnyway} keyHint="⇧1"
            title="Add it even though it looks like it's already in your playlist">
            Add anyway
          </DecideButton>
        )}
        <span className="decide-sep narrow-hide" aria-hidden="true" />
        <DecideButton className="btn-quiet" pressed={decision?.decision === 'later'} onClick={() => p.onDecide('later')} keyHint="3">Later</DecideButton>
        <DecideButton className="btn-quiet narrow-hide" onClick={p.onLaterShow} keyHint="⇧3"
          title={`Mark the ${p.showUndecided} undecided song${p.showUndecided === 1 ? '' : 's'} of ${displayTitle(item.show)} as later`}>
          Later: whole show
        </DecideButton>
        {decision && (
          <span className="decided muted narrow-hide">
            {DECISION_TEXT[decision.decision]}{decision.addAnyway ? ' · add anyway' : keptPlain && hit ? ' · held back' : ''} · <button className="link" onClick={p.onUndo}>Undo</button>
          </span>
        )}
      </DecisionBar>

      <NotItPanel item={item} candidates={others} hit={hit} hasTrack={!!chosen} canCheck={p.canCheck} open={p.notItOpen} onToggle={p.onNotIt}
        country={p.country} prefs={p.prefs} inputRef={p.searchRef} onUse={p.onChoose} />
    </>
  );
}
