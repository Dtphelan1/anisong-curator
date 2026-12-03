/**
 * The linking step's "needs your call" list and summary. Pure: reads items,
 * proposes an action per item; the step applies it with lib.setLink.
 */
import { isManual, LINK_TRUSTED, type LinkHit, type PlaylistItem } from './playlistLibrary';

/**
 * guess: unlinked, with a nearest guess the linker didn't accept.
 * weak: linked by name below LINK_TRUSTED (doesn't count for duplicate checks yet).
 */
export type AttentionKind = 'guess' | 'weak';

export interface AttentionItem {
  item: PlaylistItem;
  kind: AttentionKind;
  /** What "Accept" links it to. */
  hit: LinkHit;
  confidence: number;
}

/** Items that need a decision, in playlist order. `only` limits it (e.g. a re-sync's new songs). Manual decisions are never asked again. */
export function attentionItems(items: PlaylistItem[], only: ReadonlySet<string> | null = null): AttentionItem[] {
  const out: AttentionItem[] = [];
  for (const it of items) {
    if (only && !only.has(it.id)) continue;
    const l = it.link;
    if (!l || isManual(l)) continue;
    if (l.state === 'unlinked' && l.nearest) {
      const { confidence, ...hit } = l.nearest;
      out.push({ item: it, kind: 'guess', hit, confidence });
    } else if (l.state === 'linked' && (l.via === 'fuzzy' || l.via === 'catalog') && l.confidence < LINK_TRUSTED && l.hits[0]) {
      out.push({ item: it, kind: 'weak', hit: l.hits[0], confidence: l.confidence });
    }
  }
  return out.sort((a, b) => a.item.position - b.item.position);
}

export interface LinkSummary {
  total: number;
  linked: number;
  /** Linked at or above LINK_TRUSTED (or by the add log, a review, or you). */
  trusted: number;
  unlinked: number;
  /** Not linked yet: the linker hasn't reached them. */
  pending: number;
  shows: number;
}

export function linkSummary(items: PlaylistItem[], only: ReadonlySet<string> | null = null): LinkSummary {
  const list = only ? items.filter((i) => only.has(i.id)) : items;
  const linked = list.filter((i) => i.link?.state === 'linked');
  return {
    total: list.length,
    linked: linked.length,
    trusted: linked.filter((i) => i.link?.state === 'linked' && ((i.link.via !== 'fuzzy' && i.link.via !== 'catalog') || i.link.confidence >= LINK_TRUSTED)).length,
    unlinked: list.filter((i) => i.link?.state === 'unlinked').length,
    pending: list.filter((i) => !i.link).length,
    shows: new Set(linked.flatMap((i) => i.anilistIds)).size,
  };
}
