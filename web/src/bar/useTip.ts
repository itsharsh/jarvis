import { useCallback, useEffect, useState } from 'react';

export interface Tip {
  /** The one icon of the bar whose tooltip is open. */
  open: string | null;
  show(id: string): void;
  /** Closes this icon's tooltip, and leaves another's alone. */
  hide(id: string): void;
}

/** One tooltip at a time for a bar of icons. Escape or a press elsewhere closes it. */
export function useTip(): Tip {
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); // the panel behind it stays open
      setOpen(null);
    };
    const onPress = (event: Event) => {
      const on = event.target instanceof Element && event.target.closest<HTMLElement>('[data-tip]');
      if (!on || on.dataset.tip !== open) setOpen(null);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPress, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPress, true);
    };
  }, [open]);
  const hide = useCallback((id: string) => setOpen((now) => (now === id ? null : now)), []);
  return { open, show: setOpen, hide };
}
