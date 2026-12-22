// The levels above the node in the middle, as a small flow of orbs under the nav bar.
import type { Info } from './scene';
import { shortTitle, STATUS_LOOK } from './model';
import { VOICE_WORDS, type Voice } from './NodeButton';

interface Props {
  /** Root first; the last one is in the middle of the map. */
  path: Info[];
  /** On a phone the middle levels fold into one "…". */
  narrow: boolean;
  voice: Voice | 'listening';
  onBack(id: string): void;
}

const tone = ({ node, waiting, working }: Info) =>
  node.status === 'waiting' || waiting ? 'waiting' : node.status === 'live' || working ? 'live' : node.status;

export function Trail({ path, narrow, voice, onBack }: Props) {
  const folded = narrow && path.length > 2;
  const steps = folded ? [path[0], path.at(-2), path.at(-1)] : path;
  return (
    <nav className="jg-trail" aria-label="Trail">
      <ol>
        {(steps as Info[]).map((info, i) => {
          const { node } = info;
          const hub = info.parent === null;
          const last = node.id === path.at(-1)?.node.id;
          const fold = folded && i === 1;
          const words = (
            <>
              <span className="jg-orb" aria-hidden="true" />
              <span className="jg-step-name">{fold ? '…' : shortTitle(node)}</span>
              {hub && <span className="jg-voice">{VOICE_WORDS[voice]}</span>}
            </>
          );
          const kind = [hub && 'jg-step-hub', `jg-tone-${tone(info)}`].filter(Boolean).join(' ');
          return (
            <li key={node.id} className={kind}>
              {last ? (
                <span className="jg-step" aria-current="location" title={node.label}>
                  {words}
                </span>
              ) : (
                <button
                  type="button"
                  className="jg-step"
                  data-node={node.id}
                  title={node.label}
                  aria-label={[
                    fold ? `${node.label}, levels above` : node.label,
                    STATUS_LOOK[node.status].word,
                    hub && VOICE_WORDS[voice],
                  ]
                    .filter(Boolean)
                    .join(', ')}
                  onClick={() => onBack(node.id)}
                >
                  {words}
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
