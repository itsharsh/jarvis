import { describe, expect, it } from 'vitest';
import { clampView, frame, HOME, MAX_ZOOM, panBy, zoomAt } from './view';

const screen = { width: 1000, height: 600 };

describe('view', () => {
  it('keeps the point under the pointer still while zooming', () => {
    const view = zoomAt(HOME, { x: 100, y: -50 }, 2, screen);
    expect(view).toEqual({ k: 2, x: -100, y: 50 });
    expect(view.x + view.k * 100).toBe(100);
  });

  it('stays between the whole map and the closest zoom', () => {
    expect(zoomAt(HOME, { x: 100, y: 100 }, 0.2, screen)).toEqual(HOME);
    expect(zoomAt(HOME, { x: 0, y: 0 }, 100, screen).k).toBe(MAX_ZOOM);
  });

  it('pans only as far as the edge of the map', () => {
    expect(panBy(HOME, 300, 300, screen)).toEqual(HOME);
    expect(panBy({ k: 2, x: 0, y: 0 }, 9000, -9000, screen)).toEqual({ k: 2, x: 500, y: -300 });
    expect(clampView({ k: 1, x: 40, y: 40 }, screen)).toEqual(HOME);
  });
});

describe('framing a branch', () => {
  const spot = (x: number, words: number) => ({ x, y: 0, left: words, right: words, top: 20, bottom: 20 });

  it('moves in until the branch fills the free space, within a limit', () => {
    expect(frame([spot(0, 50), spot(200, 50)], screen).k).toBeCloseTo(2.2, 2);
    // The gap grows with the zoom and the words do not: 400k + 200 fits in 968 at k = 1.92.
    const view = frame([spot(-200, 100), spot(200, 100)], screen);
    expect(view.k).toBeCloseTo(1.92, 2);
    expect(view.x).toBeCloseTo(0);
  });

  it('stays home when there is nothing to move in on', () => {
    expect(frame([spot(-450, 40), spot(450, 40)], screen)).toEqual(HOME);
    expect(frame([], screen)).toEqual(HOME);
  });
});

describe('framing under the pinned core', () => {
  it('leaves the strip at the top free', () => {
    const spots = [-60, 60].map((y) => ({ x: 0, y, left: 20, right: 20, top: 20, bottom: 20 }));
    const view = frame(spots, screen, 100);
    expect(view.y + view.k * -60 - 20).toBeGreaterThanOrEqual(-screen.height / 2 + 100);
  });
});
