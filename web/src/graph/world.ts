import { HOME, type View } from './view';
// The moving state of the map: each node eases towards its target and never quite stops drifting.
// The 3D scene and the written labels both read it, so they cannot disagree.
import { spinOf, type Info, type Target } from './scene';

export interface Body {
  x: number;
  y: number;
  z: number;
  size: number;
  alpha: number;
  /** Where it is drawn: its eased position plus its drift. */
  px: number;
  py: number;
  /** Where it is on screen once zoomed, and how much larger it is drawn. */
  sx: number;
  sy: number;
  grow: number;
  pin: number;
  target: Target;
  phase: number;
  /** How far it has turned, in radians, and how fast it turns now. */
  turn: number;
  spin: number;
  /** Seconds left before it starts towards its target. */
  hold: number;
}

const DRIFT = 5;
/** Turns start again after 100, so that angles stay small enough for the graphics card. */
const WRAP = Math.PI * 200;

export class World {
  readonly bodies = new Map<string, Body>();
  time = 0;
  /** Where the user's zoom is now, and where it is gliding to. */
  view: View = HOME;
  goal: View = HOME;

  get moving() {
    const { view, goal } = this;
    return Math.abs(view.k - goal.k) + (Math.abs(view.x - goal.x) + Math.abs(view.y - goal.y)) / 500 > 0.002;
  }

  /** New nodes start at their parent, so they unfold out of it. */
  aim(targets: ReadonlyMap<string, Target>, parents: ReadonlyMap<string, string | null>) {
    for (const id of this.bodies.keys()) if (!targets.has(id)) this.bodies.delete(id);
    let n = 0;
    for (const [id, target] of targets) {
      const body = this.bodies.get(id);
      n += 1;
      if (body) {
        // Only a real journey is staggered; a poll that nudges things is not.
        const moved = Math.hypot(target.x - body.target.x, target.y - body.target.y) > 30;
        if (moved) body.hold = target.delay;
        body.target = target;
        continue;
      }
      const from = this.bodies.get(parents.get(id) ?? '');
      const x = from?.x ?? 0;
      const y = from?.y ?? 0;
      this.bodies.set(id, {
        sx: x,
        sy: y,
        grow: 1,
        pin: target.pinned ? 1 : 0,
        x,
        y,
        z: 0,
        size: 0,
        alpha: 0,
        px: x,
        py: y,
        target,
        phase: n * 2.399963,
        hold: target.delay,
        turn: 0,
        spin: spinOf(0),
      });
    }
  }

  /** `still` is reduced motion: everything is already where it belongs and nothing drifts. */
  step(dt: number, still: boolean, info?: ReadonlyMap<string, Pick<Info, 'load'>>) {
    this.time += still ? 0 : dt;
    const k = still ? 1 : 1 - Math.exp(-dt * 4.2);
    const to = this.goal;
    const glide = still ? 1 : 1 - Math.exp(-dt * 7);
    this.view = {
      k: this.view.k + (to.k - this.view.k) * glide,
      x: this.view.x + (to.x - this.view.x) * glide,
      y: this.view.y + (to.y - this.view.y) * glide,
    };
    for (const [id, b] of this.bodies) {
      const t = b.target;
      if (!still) {
        // Speeds up and slows down smoothly, without the angle ever jumping.
        b.spin += (spinOf(info?.get(id)?.load ?? 0) - b.spin) * (1 - Math.exp(-dt * 1.5));
        b.turn = (b.turn + b.spin * dt) % WRAP;
      }
      b.hold = still ? 0 : Math.max(0, b.hold - dt);
      if (!b.hold) {
        b.x += (t.x - b.x) * k;
        b.y += (t.y - b.y) * k;
        b.z += (t.z - b.z) * k;
        b.size += (t.size - b.size) * k;
        b.alpha += (t.alpha - b.alpha) * k;
      }
      // The core holds still; written rows drift less than loose points.
      const amp = still || id === 'hub' ? 0 : t.label || t.orbit ? DRIFT * 0.4 : DRIFT * 0.8;
      b.px = b.x + amp * Math.sin(this.time * 0.35 + b.phase);
      b.py = b.y + amp * Math.cos(this.time * 0.27 + b.phase * 1.7);
      if (t.orbit && !still) {
        // A slow swing round the core.
        const swing = 0.14 * Math.sin(this.time * 0.22 + b.phase);
        const [cos, sin] = [Math.cos(swing), Math.sin(swing)];
        const [x, y] = [b.px, b.py];
        b.px = x * cos - y * sin;
        b.py = x * sin + y * cos;
      }
      // What is pinned (the core in its corner) stays put, however far the rest is zoomed.
      b.pin += ((t.pinned ? 1 : 0) - b.pin) * k;
      const free = 1 - b.pin;
      const zoom = 1 + (this.view.k - 1) * free;
      b.sx = this.view.x * free + b.px * zoom;
      b.sy = this.view.y * free + b.py * zoom;
      // Lights grow more slowly than the gaps between them, so zooming spreads them apart.
      b.grow = Math.sqrt(zoom);
    }
  }
}

/** Moves each node's HTML button to where its light is drawn. */
export function place(
  world: World,
  elements: ReadonlyMap<string, HTMLElement>,
  screen: { width: number; height: number },
) {
  for (const [id, element] of elements) {
    const body = world.bodies.get(id);
    if (!body) continue;
    const x = (screen.width / 2 + body.sx).toFixed(1);
    const y = (screen.height / 2 + body.sy).toFixed(1);
    const grow = body.grow.toFixed(2);
    if (element.style.getPropertyValue('--z') !== grow) element.style.setProperty('--z', grow);
    element.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    // A written name fades in as its point arrives, so that names never pile up on the way.
    const gap = body.target.label ? Math.hypot(body.target.x - body.x, body.target.y - body.y) : 0;
    const shown = body.target.near ? Math.min(1, body.alpha * 1.15) * Math.max(0, 1 - gap / 90) : 0;
    element.style.opacity = shown.toFixed(2);
  }
}
