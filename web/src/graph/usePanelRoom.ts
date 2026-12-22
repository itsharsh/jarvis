// The side panel lies over the page, so the map gives up the width under it.
import { useEffect, useState, type RefObject } from 'react';

const NONE = { left: 0, right: 0 };

export function usePanelRoom(ref: RefObject<HTMLElement | null>) {
  const [room, setRoom] = useState(NONE);
  useEffect(() => {
    const page = ref.current?.closest('main');
    if (!page) return undefined;
    const measure = () => {
      const panel = page.querySelector<HTMLElement>('.side-panel');
      // A panel wider than half the page is a phone's bottom sheet, or leaves no map worth moving.
      const width = panel && panel.offsetWidth < page.clientWidth / 2 ? panel.offsetWidth : 0;
      const onLeft = Boolean(panel?.classList.contains('side-panel--left'));
      const next = { left: onLeft ? width : 0, right: onLeft ? 0 : width };
      setRoom((now) => (now.left === next.left && now.right === next.right ? now : next));
    };
    const observer = new MutationObserver(measure);
    observer.observe(page, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [ref]);
  return room;
}
