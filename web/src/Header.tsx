import { useEffect } from 'react';
import type { Snapshot } from '../../shared/types';
import { ago, summarise, usd } from './summary';
import { backgroundTrouble } from './background';
import { BarIcon } from './bar/BarIcon';
import { Logo } from './bar/Logo';
import { useTip, type Tip } from './bar/useTip';
import { useTryAgain, type Refresh } from './panels/Freshness';
import type { Voice } from './graph/NodeButton';
import { useNow } from './hooks/useNow';

const voiceText: Record<Voice, string> = {
  off: 'Voice off',
  idle: 'Listening',
  hearing: 'Hearing you',
  thinking: 'Thinking',
  speaking: 'Talking',
  unavailable: 'Voice unavailable',
};

export interface HeaderProps {
  snapshot: Snapshot | null;
  connected: boolean;
  voice: { state: Voice; reason?: string };
  /** Which of the bar's own panels is open. */
  open: 'conversation' | 'hidden' | 'needs' | null;
  onConversation(): void;
  onHidden(): void;
  onNeeds(): void;
  onBackground(): void;
  /** Cards waiting in the deck. */
  decisions?: number;
  onDecisions?(): void;
  refresh: Refresh;
}

/** Asks for a check of the board. Its tooltip gives the answer. */
function TryAgainIcon({ running, refresh, tip }: { running: boolean; refresh: Refresh; tip: Tip }) {
  const { said, ask } = useTryAgain(refresh);
  const press = () => {
    tip.show('retry');
    void ask();
  };
  return (
    <>
      <BarIcon
        id="retry"
        icon="retry"
        lines={[running ? 'Checking…' : 'Try again', said].filter(Boolean)}
        disabled={running}
        tip={tip}
        onPress={press}
      />
      <span className="sr-only" role="status">
        {said}
      </span>
    </>
  );
}

/** How old the copy of the board is, and what is wrong with it. */
function boardWords({ boardAt, boardStale, refresh }: Snapshot, now: number): string {
  const copied = boardAt ? `Board copied ${ago(boardAt, now)}` : 'Board not copied yet';
  if (!boardStale) return copied;
  return copied + (refresh?.error ? `, last check failed: ${refresh.error}` : ', may be out of date');
}

export function Header(props: HeaderProps) {
  const { snapshot, connected, voice, open, onConversation, onHidden, onNeeds, onBackground, refresh } = props;
  const { decisions = 0, onDecisions } = props;
  const now = useNow(20_000);
  const tip = useTip();
  const name = snapshot?.nodes.find((n) => n.kind === 'hub')?.label ?? 'Jarvis';
  useEffect(() => {
    document.title = name;
  }, [name]);
  const summary = snapshot && summarise(snapshot);
  const trouble = snapshot ? backgroundTrouble(snapshot.background) : '';
  const troubled = snapshot?.background.filter((w) => w.status === 'failed' || w.status === 'stopped').length;
  const unread = snapshot?.problems.length ? `Could not read: ${snapshot.problems.join(', ')}` : '';
  // Read out when they appear. No times here, or it would speak every minute.
  const alerts = [
    unread || undefined,
    snapshot?.spend.blocked,
    snapshot?.boardStale && (snapshot.refresh?.error ? 'Board: last check failed' : 'Board may be out of date'),
    trouble ? `Background: ${trouble}` : undefined,
    voiceText[voice.state],
  ].filter((words) => typeof words === 'string');
  return (
    <header className="top" data-offline={!connected || undefined}>
      <div className="top__words">
        <h1 className="top__title">
          <Logo live={Boolean(summary?.working)} />
          <span className="top__name">{name}</span>
        </h1>
        {summary && (
          <>
            <button
              type="button"
              className="top__needs"
              data-tone={summary.needsYou ? 'waiting' : undefined}
              aria-pressed={open === 'needs'}
              onClick={onNeeds}
            >
              {summary.needsYou} need you
            </button>
            <span className="top__working" data-tone={summary.working ? 'live' : undefined}>
              {summary.working} working
            </span>
          </>
        )}
      </div>
      <div className="top__state" role="status" aria-atomic="false">
        {!connected && (
          <span data-tone="failed">
            Not connected<span className="top__more">, retrying</span>
          </span>
        )}
        {alerts.map((words) => (
          <span key={words} className="sr-only">
            {words}
          </span>
        ))}
      </div>
      <div className="top__icons">
        {unread && <BarIcon id="unread" icon="unread" lines={[unread]} mark="!" tip={tip} />}
        {decisions > 0 && (
          <BarIcon
            id="decisions"
            icon="deck"
            lines={[`Quick decisions ${decisions}`]}
            count={decisions}
            popup="dialog"
            tip={tip}
            onPress={onDecisions}
          />
        )}
        {snapshot && summary && (
          <>
            <BarIcon
              id="open"
              icon="open"
              // A phone's bar has no room to write out what is working.
              lines={[`${summary.open} open`, `${summary.working} working`]}
              count={summary.open}
              tip={tip}
            />
            {snapshot.hidden.length > 0 && (
              <BarIcon
                id="hidden"
                icon="later"
                lines={[`${snapshot.hidden.length} not in this sprint`]}
                count={snapshot.hidden.length}
                pressed={open === 'hidden'}
                tip={tip}
                onPress={onHidden}
              />
            )}
            <BarIcon
              id="cost"
              icon="cost"
              lines={[
                `Tickets today: about ${usd(snapshot.spend.today)} of $${snapshot.spend.dayLimit}, estimate`,
                ...(snapshot.spend.blocked ? [snapshot.spend.blocked] : []),
                `Not counted: about ${usd(snapshot.spend.notCounted)}`,
                'Estimated from token counts at list prices. Only work on tickets counts for the daily limit',
              ]}
              mark={snapshot.spend.blocked && '!'}
              tip={tip}
            />
            {(snapshot.boardAt ?? snapshot.boardStale) && (
              <BarIcon
                id="board"
                icon="board"
                lines={[boardWords(snapshot, now)]}
                mark={snapshot.boardStale && '!'}
                tip={tip}
              />
            )}
            {snapshot.boardStale && snapshot.refresh && (
              <TryAgainIcon running={snapshot.refresh.running} refresh={refresh} tip={tip} />
            )}
          </>
        )}
        <BarIcon
          id="voice"
          icon={voice.state === 'off' || voice.state === 'unavailable' ? 'micOff' : 'mic'}
          lines={[voiceText[voice.state], ...(voice.reason ? [voice.reason] : [])]}
          mark={voice.state === 'unavailable' && '!'}
          live={voice.state !== 'off'}
          tip={tip}
        />
        {snapshot && (
          <BarIcon
            id="background"
            icon="background"
            lines={[`Background ${snapshot.background.length}`, ...(trouble ? [trouble] : [])]}
            count={snapshot.background.length}
            mark={trouble && `!${troubled}`}
            popup="dialog"
            tip={tip}
            onPress={onBackground}
          />
        )}
        <BarIcon
          id="conversation"
          icon="conversation"
          lines={['Conversation']}
          pressed={open === 'conversation'}
          tip={tip}
          onPress={onConversation}
        />
      </div>
    </header>
  );
}
