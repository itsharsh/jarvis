import { useEffect, useId, useRef } from 'react';
import type { BackgroundWork } from '../../../shared/types';
import { useNow } from '../hooks/useNow';
import { ago } from '../summary';

const STATUS: Record<BackgroundWork['status'], { lamp: string; text: string }> = {
  running: { lamp: 'live', text: 'Running' },
  idle: { lamp: 'idle', text: 'Running, nothing to do right now' },
  silent: { lamp: 'waiting', text: 'Running, but no activity for a while' },
  restarting: { lamp: 'idle', text: 'Restarting' },
  stopped: { lamp: 'failed', text: 'Stopped: nothing is running' },
  failed: { lamp: 'failed', text: 'Failed' },
};
const KIND: Record<BackgroundWork['kind'], string> = {
  session: 'Session',
  shell: 'Command or server',
  watcher: 'Watcher',
};

const clock = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** What keeps running behind the map. The browser's own modal: it keeps focus inside and gives it back. */
export function BackgroundDialog({ work, onClose }: { work: BackgroundWork[]; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const now = useNow(20_000);
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  const close = () => dialog.current?.close();

  return (
    <dialog
      className="modal"
      ref={dialog}
      aria-labelledby={titleId}
      onClose={onClose}
      // The box fills the dialog, so a click on the dialog itself is outside.
      onClick={(event) => event.target === dialog.current && close()}
      // Escape closes this only, not a panel or a conversation behind it.
      onKeyDown={(event) => event.key === 'Escape' && event.stopPropagation()}
    >
      <div className="modal__box">
        <header className="side-panel__head">
          <h2 className="side-panel__title side-panel__titles" id={titleId}>
            Running in the background
          </h2>
          <button type="button" className="button side-panel__close" aria-label="Close" onClick={close}>
            ✕
          </button>
        </header>
        <div className="modal__body">
          {work.length ? (
            <ul className="list">
              {work.map((w) => (
                <li className="card" key={w.id}>
                  <strong>{w.label}</strong>
                  {w.about && <span className="dim">{w.about}</span>}
                  <span className={`lamp lamp--${STATUS[w.status].lamp}`}>{STATUS[w.status].text}</span>
                  <dl className="modal__facts small">
                    <dt>Type</dt>
                    <dd>{KIND[w.kind]}</dd>
                    <dt>{w.status === 'failed' ? 'Started' : 'Running since'}</dt>
                    <dd>{w.startedAt ? clock(w.startedAt) : 'Not running'}</dd>
                    <dt>Last activity</dt>
                    <dd>{w.lastActivity ? ago(w.lastActivity, now) : 'Not recorded'}</dd>
                    <dt>Started by</dt>
                    <dd>{w.startedBy ?? 'Not recorded'}</dd>
                  </dl>
                </li>
              ))}
            </ul>
          ) : (
            <p className="dim">Nothing is running in the background.</p>
          )}
        </div>
      </div>
    </dialog>
  );
}
