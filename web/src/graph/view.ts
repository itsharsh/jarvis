// The user's zoom and pan over the laid-out map. Screen = offset + k * world, both from the middle.

export interface View {
  k: number;
  x: number;
  y: number;
}

export const HOME: View = { k: 1, x: 0, y: 0 };
export const MAX_ZOOM = 4;
/** One press of + or −. */
export const ZOOM_STEP = 1.4;

const between = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Never further out than the whole map, and never panned past its edge. */
export function clampView({ k, x, y }: View, screen: { width: number; height: number }): View {
  const zoom = between(k, 1, MAX_ZOOM);
  const [across, down] = [((zoom - 1) * screen.width) / 2, ((zoom - 1) * screen.height) / 2];
  return { k: zoom, x: between(x, -across, across) + 0, y: between(y, -down, down) + 0 };
}

/** Zooms so that what is under `at` stays there. */
export function zoomAt(
  view: View,
  at: { x: number; y: number },
  factor: number,
  screen: { width: number; height: number },
): View {
  const k = between(view.k * factor, 1, MAX_ZOOM);
  const by = k / view.k;
  return clampView({ k, x: at.x - (at.x - view.x) * by, y: at.y - (at.y - view.y) * by }, screen);
}

export const panBy = (view: View, dx: number, dy: number, screen: { width: number; height: number }) =>
  clampView({ k: view.k, x: view.x + dx, y: view.y + dy }, screen);

/** How close the camera goes by itself; further in is left to the user. */
const FRAME_ZOOM = 2.2;

/** A spot in map units with the room its light and words need, which stays the same at any zoom. */
export interface Spot {
  x: number;
  y: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * The view in which these fill the free space, which starts `head` below the top: the core sits
 * pinned up there. Never further out than home.
 */
export function frame(spots: Spot[], screen: { width: number; height: number }, head = 0, margin = 16): View {
  if (!spots.length) return HOME;
  const edges = (k: number) => ({
    left: Math.min(...spots.map((s) => s.x * k - s.left)),
    right: Math.max(...spots.map((s) => s.x * k + s.right)),
    top: Math.min(...spots.map((s) => s.y * k - s.top)),
    bottom: Math.max(...spots.map((s) => s.y * k + s.bottom)),
  });
  const fits = (k: number) => {
    const e = edges(k);
    return e.right - e.left <= screen.width - margin * 2 && e.bottom - e.top <= screen.height - head - margin * 2;
  };
  // The closest zoom that still fits, found by halving: the gaps grow with it, the words do not.
  let [k, high] = [1, FRAME_ZOOM];
  for (let i = 0; i < 12; i += 1) {
    const middle = (k + high) / 2;
    if (fits(middle)) k = middle;
    else high = middle;
  }
  // At home nothing moves; closer in, the middle of the branch comes to the middle of the map.
  if (k < 1.02) return HOME;
  const e = edges(k);
  return clampView({ k, x: -(e.left + e.right) / 2, y: (head - e.top - e.bottom) / 2 }, screen);
}
