import { vi } from 'vitest';

/** jsdom has no layout: report a desktop-sized canvas. */
export function stubLayout() {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly report: ResizeObserverCallback) {}
      observe(target: Element) {
        if (target.classList?.contains('jg-stage')) {
          const entry = { target, contentRect: { width: 1440, height: 900 } };
          this.report([entry as ResizeObserverEntry], this);
        }
      }
      unobserve() {}
      disconnect() {}
    },
  );
}

/** Pretend WebGL exists, so the living map renders its buttons. Pair with a mock of Scene3D. */
export function stubWebGL() {
  return vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as never);
}
