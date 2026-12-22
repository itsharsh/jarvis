import { AnimatePresence, MotionConfig } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import type { TreeNode } from '../../shared/types';
import './app.css';
import { Credit } from './Credit';
import { deckCards } from './deckCards';
import { Graph } from './graph/Graph';
import { Header } from './Header';
import { useConsoleStream } from './hooks/useConsoleStream';
import { useMic } from './hooks/useMic';
import { useTalk } from './hooks/useTalk';
import { MicButton } from './MicButton';
import { motionConfig } from './motion';
import { needsYou, startHere } from './needs';
import { BackgroundDialog } from './panels/BackgroundDialog';
import { Conversation } from './panels/Conversation';
import { closedSessionNode } from './panels/ClosePanel';
import { DetailPanel } from './panels/DetailPanel';
import { HiddenPanel } from './panels/HiddenPanel';
import { NeedsPanel } from './panels/NeedsPanel';
import { PageState } from './panels/PageState';
import { useEntries } from './panels/store';
import { QuickDecisions } from './QuickDecisions';
import { TalkBar } from './TalkBar';

const TALK = '#conversation';
const HIDDEN = '#hidden';
const NEEDS = '#needs';
const KEY = 'jarvis.open';

/** What the side panel shows: a node id, the conversation, the hidden tickets, what needs the user, or nothing. Survives a reload. */
function useOpen() {
  const [open, setOpen] = useState<string | null>(() => sessionStorage.getItem(KEY));
  const show = useCallback((id: string | null) => {
    if (id) sessionStorage.setItem(KEY, id);
    else sessionStorage.removeItem(KEY);
    setOpen(id);
  }, []);
  return [open, show] as const;
}

/** The panel opens on the half the clicked card is not on, so it never covers it. */
function freeSide(id: string): 'left' | 'right' {
  const card = document.querySelector(`[data-node="${CSS.escape(id)}"]`)?.getBoundingClientRect();
  return card && card.left + card.width / 2 > window.innerWidth / 2 ? 'left' : 'right';
}

export function App() {
  const { snapshot, connected, token, send, refresh } = useConsoleStream();
  const mic = useMic(token);
  const [open, show] = useOpen();
  const [background, setBackground] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const entries = useEntries();
  const cards = snapshot ? deckCards(snapshot, entries) : [];
  const [side, setSide] = useState<'left' | 'right'>('right');

  const talking = open === TALK;
  const listing = open === HIDDEN;
  const needing = open === NEEDS;
  // A session just closed has left the map, but its panel stays to say so.
  const here = snapshot?.nodes.find((n) => n.id === open) ?? closedSessionNode(snapshot, open);
  // So does an item that closed while it was being read.
  const [held, setHeld] = useState<TreeNode | null>(null);
  if ((here?.kind === 'item' || here?.kind === 'followup') && here !== held) setHeld(here);
  const gone = Boolean(snapshot && !here && open && held?.id === open);
  const node = here ?? (gone && held ? held : undefined);
  // Opening something from the board checks it for changes; the server decides whether a check is due.
  const checked = snapshot?.refresh && token && here?.fromBoard ? here.id : null;
  useEffect(() => {
    if (checked) refresh().catch(() => {}); // the panel keeps saying how old its copy is
  }, [checked, token, refresh]);
  // "this" in a spoken message is whatever panel is open.
  const talk = useTalk(token, snapshot, send, { itemId: node?.itemId, ticketKey: node?.ticketKey });
  const voice = { state: talk.state === 'listening' ? ('idle' as const) : talk.state };
  // One thing at a time gets the microphone.
  const dictate = () => {
    talk.stop();
    mic.toggle();
  };
  const toggleTalk = () => {
    if (mic.state === 'recording') mic.toggle();
    talk.toggle();
  };
  const micButton = <MicButton {...mic} toggle={dictate} />;
  const close = () => show(null);
  const pick = (id: string | null) => {
    if (id) setSide(freeSide(id));
    show(id);
  };

  return (
    <MotionConfig {...motionConfig}>
      <div className="app">
        <Header
          snapshot={snapshot}
          connected={connected}
          voice={voice}
          open={talking ? 'conversation' : listing ? 'hidden' : needing ? 'needs' : null}
          onHidden={() => show(listing ? null : HIDDEN)}
          onNeeds={() => show(needing ? null : NEEDS)}
          onBackground={() => setBackground(true)}
          decisions={cards.length}
          onDecisions={() => setDeciding(true)}
          refresh={refresh}
          onConversation={() => show(talking ? null : TALK)}
        />
        <main className="app__main">
          <div className="app__map">
            {snapshot ? (
              <Graph
                nodes={snapshot.nodes}
                selectedId={node?.id ?? null}
                onSelect={pick}
                hub={{ voice: voice.state, listening: mic.state === 'recording', onToggle: toggleTalk }}
              />
            ) : (
              <PageState
                kind={connected ? 'loading' : 'error'}
                title={connected ? 'Reading your sessions' : 'Not connected'}
                detail={connected ? undefined : 'Start the console with npm run dev. This page reconnects by itself.'}
              />
            )}
            <TalkBar {...talk} />
          </div>
          <AnimatePresence>
            {snapshot && talking && (
              <Conversation key="talk" snapshot={snapshot} send={send} onClose={close} mic={micButton} />
            )}
            {snapshot && listing && <HiddenPanel key="hidden" tickets={snapshot.hidden} onClose={close} />}
            {snapshot && needing && (
              <NeedsPanel
                key="needs"
                total={needsYou(snapshot)}
                groups={startHere(snapshot)}
                onSelect={pick}
                onClose={close}
              />
            )}
            {snapshot && node && (
              <DetailPanel
                key="detail"
                node={node}
                side={side}
                snapshot={snapshot}
                send={send}
                refresh={refresh}
                gone={gone}
                onSelect={show}
                onClose={close}
                mic={micButton}
              />
            )}
          </AnimatePresence>
        </main>
        {snapshot && deciding && (
          <QuickDecisions cards={cards} snapshot={snapshot} send={send} onClose={() => setDeciding(false)} />
        )}
        {snapshot && background && <BackgroundDialog work={snapshot.background} onClose={() => setBackground(false)} />}
        <Credit />
      </div>
    </MotionConfig>
  );
}
