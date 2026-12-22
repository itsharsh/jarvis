import type { ReactNode } from 'react';
import type { Snapshot, TreeNode } from '../../../shared/types';
import { Composer } from './Composer';
import { ClickHint, SendNote, Thread } from './SendNote';
import { dispatch, useLatest } from './store';
import type { Send } from './types';

interface Props {
  node: TreeNode;
  snapshot: Snapshot;
  send: Send;
  mic?: ReactNode;
}

/** The text box under a node: to its agent when it can be messaged, otherwise (or as well) to Jarvis. */
export function TellBox({ node, snapshot, send, mic }: Props) {
  const key = `node:${node.id}`;
  const entry = useLatest(key);
  const { agentId, ticketKey, label } = node;

  function post(to: 'agent' | 'jarvis', text: string) {
    void dispatch({
      key,
      message:
        to === 'agent' && agentId
          ? { type: 'message', agentId, text }
          : // Jarvis gets no agent id, so the text itself says what it is about.
            { type: 'message', text: `About ${label}: ${text}`, ...(ticketKey && { ticketKey }) },
      send,
      draftKeys: [key],
    });
  }

  return (
    <>
      <Thread snapshot={snapshot} about={{ agentId }} />
      <Composer
        draftKey={key}
        label={agentId ? 'Message' : 'Note to Jarvis'}
        submitLabel={agentId ? 'Message this agent' : 'Tell Jarvis'}
        onSubmit={(text) => post(agentId ? 'agent' : 'jarvis', text)}
        secondary={agentId ? { label: 'Tell Jarvis', onSubmit: (text) => post('jarvis', text) } : undefined}
        busy={entry?.status === 'sending'}
        mic={mic}
      />
      <SendNote entry={entry} />
      {agentId && <p className="dim small">Messages to an agent go through Jarvis.</p>}
      <ClickHint />
    </>
  );
}
