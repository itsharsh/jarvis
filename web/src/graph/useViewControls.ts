// Wheel, trackpad pinch, two fingers and drag over the map. The page around it keeps its own zoom.
import { useEffect, type RefObject } from 'react';
import { panBy, zoomAt, type View } from './view';

type Change = (next: (view: View, screen: { width: number; height: number }) => View) => void;

export function useViewControls(stage: RefObject<HTMLElement | null>, change: Change, enabled: boolean) {
  useEffect(() => {
    const element = stage.current;
    if (!element || !enabled) return undefined;
    const pointers = new Map<number, { x: number; y: number }>();
    let travelled = 0;
    let dragged = false;
    /** From the middle of the map, which is where the view is measured from. */
    const from = (x: number, y: number) => {
      const box = element.getBoundingClientRect();
      return { x: x - box.left - box.width / 2, y: y - box.top - box.height / 2 };
    };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      // A pinch arrives as a wheel with Ctrl held, in much smaller steps.
      const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0022));
      change((view, screen) => zoomAt(view, from(event.clientX, event.clientY), factor, screen));
    };
    const down = (event: PointerEvent) => {
      if (event.button !== 0) return;
      if (!pointers.size) [travelled, dragged] = [0, false];
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    };
    const moved = (event: PointerEvent) => {
      const last = pointers.get(event.pointerId);
      if (!last) return;
      const next = { x: event.clientX, y: event.clientY };
      const [dx, dy] = [next.x - last.x, next.y - last.y];
      const other = [...pointers].find(([id]) => id !== event.pointerId)?.[1];
      pointers.set(event.pointerId, next);
      travelled += Math.hypot(dx, dy);
      // A click may wobble; only a real drag moves the map.
      if (!dragged && !other && travelled < 6) return;
      if (!dragged) element.setPointerCapture?.(event.pointerId);
      dragged = true;
      if (!other) {
        change((view, screen) => panBy(view, dx, dy, screen));
        return;
      }
      const before = Math.hypot(last.x - other.x, last.y - other.y);
      const factor = before ? Math.hypot(next.x - other.x, next.y - other.y) / before : 1;
      const middle = from((next.x + other.x) / 2, (next.y + other.y) / 2);
      change((view, screen) => panBy(zoomAt(view, middle, factor, screen), dx / 2, dy / 2, screen));
    };
    const up = (event: PointerEvent) => pointers.delete(event.pointerId);
    // The click that ends a drag is not a click on whatever is under it.
    const click = (event: MouseEvent) => {
      if (!dragged) return;
      dragged = false;
      event.stopPropagation();
    };
    element.addEventListener('wheel', wheel, { passive: false });
    element.addEventListener('pointerdown', down);
    element.addEventListener('pointermove', moved);
    element.addEventListener('pointerup', up);
    element.addEventListener('pointercancel', up);
    element.addEventListener('click', click, true);
    return () => {
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('pointerdown', down);
      element.removeEventListener('pointermove', moved);
      element.removeEventListener('pointerup', up);
      element.removeEventListener('pointercancel', up);
      element.removeEventListener('click', click, true);
    };
  }, [stage, change, enabled]);
}
