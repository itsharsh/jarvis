import { useEffect, useLayoutEffect, useRef, type MouseEvent, type PointerEvent } from 'react';
import './bar.css';
import { Icon, type IconName } from './Icon';
import type { Tip } from './useTip';

interface Props {
  id: string;
  icon: IconName;
  /** The full words, a line each: the tooltip, and the name for a screen reader. */
  lines: string[];
  count?: number;
  /** Shown beside the icon when something is wrong, so colour is never the only sign. */
  mark?: string | false;
  live?: boolean;
  tip: Tip;
  /** Without it the icon only informs, and a press opens the tooltip. */
  onPress?(): void;
  disabled?: boolean;
  pressed?: boolean;
  popup?: 'dialog';
}

const EDGE = 8;
const HOLD_MS = 400; // before the browser's own long press

function Bubble({ lines }: { lines: string[] }) {
  const ref = useRef<HTMLSpanElement>(null);
  const text = lines.join('\n');
  // Centred on its icon, but never past the edge of the page.
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.marginLeft = '0px';
    const { left, right } = element.getBoundingClientRect();
    const over = Math.max(0, right + EDGE - document.documentElement.clientWidth);
    element.style.marginLeft = `${left < EDGE ? EDGE - left : -over}px`;
  }, [text]);
  return (
    <span ref={ref} role="tooltip" className="bar-tip">
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </span>
  );
}

/** A finger has no hover, so holding a button gives its words. The click that ends a hold does nothing. */
function useHold(show: () => void) {
  const timer = useRef<number>(undefined);
  const held = useRef(false);
  const stop = () => window.clearTimeout(timer.current);
  useEffect(() => stop, []);
  return {
    /** True once, for the click that ends a hold. */
    ended: () => {
      const was = held.current;
      held.current = false;
      return was;
    },
    on: {
      onPointerDown: (event: PointerEvent) => {
        stop();
        held.current = false;
        if (event.pointerType !== 'touch') return;
        timer.current = window.setTimeout(() => {
          held.current = true;
          show();
        }, HOLD_MS);
      },
      onPointerUp: stop,
      onPointerCancel: stop,
      onContextMenu: (event: MouseEvent) => held.current && event.preventDefault(),
    },
  };
}

export function BarIcon({ id, icon, lines, count, mark, live, tip, onPress, disabled, pressed, popup }: Props) {
  const show = () => tip.show(id);
  const { hide: hideTip } = tip;
  const hide = () => hideTip(id);
  // Gone while its tooltip is open, it would keep Escape to itself and open again on its return.
  useEffect(() => () => hideTip(id), [hideTip, id]);
  const { ended, on } = useHold(show);
  const press = () => {
    if (ended()) return;
    if (!onPress) return show();
    hide();
    if (!disabled) onPress();
  };
  return (
    <span
      className="bar-icon"
      data-tip={id}
      data-acts={Boolean(onPress) || undefined}
      onPointerEnter={(event) => event.pointerType !== 'touch' && show()}
      onPointerLeave={(event) => event.pointerType !== 'touch' && hide()}
    >
      <button
        type="button"
        className="bar-icon__button"
        aria-label={lines.join('. ')}
        aria-disabled={disabled || undefined} // still hovered and focused, so it can say what it is
        aria-pressed={pressed}
        aria-haspopup={popup}
        data-tone={mark ? 'failed' : live ? 'live' : undefined}
        {...on}
        onClick={press}
        onFocus={(event) => event.target.matches(':focus-visible') && show()}
        onBlur={hide}
      >
        <Icon name={icon} />
        {count !== undefined && <span className="bar-icon__count">{count}</span>}
        {mark && <span className="bar-icon__mark">{mark}</span>}
      </button>
      {tip.open === id && <Bubble lines={lines} />}
    </span>
  );
}
