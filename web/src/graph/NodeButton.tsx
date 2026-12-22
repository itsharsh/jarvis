// One node as real HTML: a button over its point of light, with a written label when in view.
import { memo, type CSSProperties } from 'react';
import { lines } from './importance';
import { shortTitle, STATUS_LOOK } from './model';
import { reach, type Info, type Target } from './scene';

export type Voice = 'off' | 'idle' | 'hearing' | 'thinking' | 'speaking' | 'unavailable';

export const VOICE_WORDS: Record<Voice | 'listening', string> = {
  listening: 'listening',
  off: 'voice off',
  idle: 'listening',
  hearing: 'hearing you',
  thinking: 'thinking',
  speaking: 'speaking',
  unavailable: 'no voice',
};

/** "29 open · 1 needs you" cut down to its two numbers. */
function tally(note: string | undefined) {
  const found = note?.match(/^(\d+) open(?: · (?:(\d+) needs? you|.*))?$/);
  return found ? { open: found[1], needs: found[2] } : undefined;
}

/** The count beside a branch, and how many things under it need the user. */
export function counts({ node, waiting, children }: Info) {
  const short = tally(node.meta?.note);
  const section = node.kind !== 'ticket' && node.kind !== 'repo' && children.length > 0;
  const count = short?.open ?? (section ? (node.meta?.note ?? node.meta?.count ?? children.length) : undefined);
  const needs = short ? short.needs : node.status !== 'waiting' && waiting ? String(waiting) : undefined;
  return { count: node.kind === 'group' ? undefined : count, needs };
}

interface Props {
  info: Info;
  target: Target;
  tabbable: boolean;
  selected: boolean;
  lit: boolean;
  /** Set on the hub only. */
  voice?: Voice | 'listening';
  register(id: string, element: HTMLButtonElement | null): void;
}

function NodeButtonView({ info, target, tabbable, selected, lit, voice, register }: Props) {
  const { node } = info;
  const look = STATUS_LOOK[node.status];
  const hub = info.parent === null;
  const { count, needs } = hub ? { count: undefined, needs: undefined } : counts(info);
  const mins = node.kind === 'item' && typeof node.meta?.mins === 'number' ? `${node.meta.mins}m` : undefined;
  const mr = node.meta?.mrStatus;
  // A ticket's own id is its key: write it once.
  const itemId = node.itemId === node.ticketKey ? undefined : node.itemId;
  const related = node.meta?.related?.length;
  const mark = info.mark && !info.mark.repeat ? info.mark : undefined;
  const [reason, relates] = mark ? lines(mark) : [];
  // Written out under the node, or on hover where there is no room for it.
  const card = mark && (target.card || !target.label);
  // How much of what matters is in here.
  const hot = info.depth === 1 && info.hot ? info.hot : undefined;
  const description = [
    node.label,
    node.kind,
    look.word,
    node.ticketKey,
    node.meta?.ticketStatus,
    itemId,
    mr && `pull request ${mr}`,
    node.meta?.note ?? (node.meta?.count === undefined ? undefined : `${node.meta.count} in it`),
    needs && `${needs} ${needs === '1' ? 'needs' : 'need'} you`,
    related && `${related} on board`,
    mins,
    hot && `${hot} important`,
    voice && VOICE_WORDS[voice],
    reason,
    relates,
  ]
    .filter(Boolean)
    .join(', ');
  const marked = look.glyph && node.status !== 'idle';
  // The big core's button stays clear of its rings; every other one is as wide as its light.
  const half = hub ? (target.size > 40 ? 60 : target.size > 28 ? 34 : 36) : reach(target.size);
  return (
    <button
      ref={(element) => register(node.id, element)}
      type="button"
      className={[
        'jg-node',
        `jg-${node.kind}`,
        `jg-is-${node.status}`,
        target.label ? `jg-labelled jg-${target.label}` : 'jg-point',
        target.card && mark && (mark.due ? 'jg-hot jg-due' : 'jg-hot'),
        card && 'jg-carded',
        info.depth > 1 && target.z < 0.2 && 'jg-deep',
        hub && 'jg-core',
        !target.near && 'jg-away',
        selected && 'jg-selected',
        lit && 'jg-lit',
      ]
        .filter(Boolean)
        .join(' ')}
      data-node={node.id}
      style={{ '--r': `${half}px` } as CSSProperties}
      title={mark ? [node.label, reason, relates].join('\n') : (node.meta?.note ?? node.label)}
      tabIndex={tabbable ? 0 : -1}
      aria-current={selected || undefined}
      aria-expanded={!hub && info.children.length ? false : undefined}
      aria-label={description}
    >
      {card ? (
        <span className="jg-text jg-card" style={{ maxWidth: target.room }}>
          <span className="jg-label">{shortTitle(node)}</span>
          <span className="jg-why">{reason}</span>
          <span className="jg-rel">{relates}</span>
        </span>
      ) : (
        <span className="jg-text" style={{ maxWidth: target.room }}>
          {itemId && <span className="jg-key">{itemId}</span>}
          {node.ticketKey && <span className="jg-key">{node.ticketKey}</span>}
          <span className="jg-label">{shortTitle(node)}</span>
          {marked && !hub && (
            <span className="jg-mark" aria-hidden="true">
              {look.glyph}
              {node.status === 'closing' ? ` ${look.word}` : ''}
            </span>
          )}
          {count !== undefined && <span className="jg-count">{count}</span>}
          {needs && (
            <span className="jg-needs" aria-hidden="true">
              {STATUS_LOOK.waiting.glyph} {needs}
            </span>
          )}
          {hot !== undefined && (
            <span className="jg-hotcount" aria-hidden="true">
              ◆ {hot}
            </span>
          )}
          {node.kind === 'session' && <span className="jg-count">{node.meta?.note}</span>}
          {node.kind === 'followup' && <span className="jg-count jg-who">{node.meta?.note}</span>}
          {mins && <span className="jg-count">{mins}</span>}
          {mr && <span className="jg-count">PR {mr}</span>}
          {voice && <span className="jg-voice">{VOICE_WORDS[voice]}</span>}
        </span>
      )}
    </button>
  );
}

export const NodeButton = memo(NodeButtonView);
