import { motion } from 'motion/react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import '../theme/tokens.css';
import '../theme/panels.css';

export interface SidePanelProps {
  title: string;
  /** Small label above the title, for example "Ticket". */
  kind?: string;
  /** Change it when the panel shows something else; focus then moves to the title. */
  focusKey?: string;
  onClose(): void;
  /** Dock and slide in from the side the selected node is on. */
  side?: 'left' | 'right';
  children: ReactNode;
}

/** Off screen: below on a phone, otherwise past the edge it is docked on. */
function offscreen(side: 'left' | 'right') {
  if (window.matchMedia?.('(max-width: 699px)').matches) return { x: 0, y: '100%' };
  return { x: side === 'left' ? '-100%' : '100%', y: 0 };
}

/** A panel beside the map (a bottom sheet on narrow screens). It does not trap focus. */
export function SidePanel({ title, kind, focusKey, onClose, side = 'right', children }: SidePanelProps) {
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const close = useRef(onClose);
  // Read while rendering: once mounted, the panel itself has the focus.
  const [opener] = useState(() => document.activeElement);

  useEffect(() => {
    close.current = onClose;
  }, [onClose]);

  // Give focus back to whatever opened the panel, unless another panel has taken it since.
  useEffect(() => {
    return () => {
      const now = document.activeElement;
      if (now && now !== document.body) return;
      if (opener instanceof HTMLElement || opener instanceof SVGElement) {
        if (opener.isConnected) opener.focus();
      }
    };
  }, [opener]);

  useEffect(() => {
    heading.current?.focus();
  }, [focusKey]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented) close.current();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <motion.aside
      className={`side-panel side-panel--${side}`}
      aria-labelledby={titleId}
      initial={offscreen(side)}
      animate={{ x: 0, y: 0 }}
      exit={offscreen(side)}
    >
      <header className="side-panel__head">
        <div className="side-panel__titles">
          {kind && <p className="side-panel__kind">{kind}</p>}
          <h2 className="side-panel__title" id={titleId} ref={heading} tabIndex={-1}>
            {title}
          </h2>
        </div>
        <button type="button" className="button side-panel__close" aria-label="Close panel" onClick={onClose}>
          ✕
        </button>
      </header>
      <div className="side-panel__body">{children}</div>
    </motion.aside>
  );
}
