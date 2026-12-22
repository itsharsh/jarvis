// The WebGL half of the living map: the core, the points of light and the threads between them.
// Positions come from the World; this only draws them.
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import * as THREE from 'three';
import type { Status } from '../../../shared/types';
import type { Info } from './scene';
import {
  coreFragment,
  coreVertex,
  pointFragment,
  pointVertex,
  shellFragment,
  shellVertex,
  threadFragment,
  threadVertex,
} from './shaders';
import type { World } from './world';

export type Mood = 'quiet' | 'idle' | 'working' | 'listening' | 'speaking';

export interface SceneProps {
  world: RefObject<World>;
  info: ReadonlyMap<string, Info>;
  /** Changes when the view does. */
  targets: ReadonlyMap<string, unknown>;
  lit: ReadonlySet<string>;
  mood: Mood;
  still: boolean;
  hidden: boolean;
  /** Advances the world and moves the labels; called once before each frame is drawn. */
  onFrame(dt: number): void;
}

const ENERGY: Record<Mood, number> = { quiet: 0, idle: 0.08, working: 0.35, listening: 0.6, speaking: 1 };
const SEGMENTS = 24;
const SPARKS = 2;
const DUST = 420;
/** Frames a second when nothing is happening beyond the ambient motion. */
const QUIET_FPS = 30;
/** A main filament is made of several strands, like a nerve. */
const STRANDS = 3;
const SHELL = 520;
/** The important and the due, as in graph.css. */
const HOT: [number, number, number] = [0.77, 0.55, 1];
const DUE: [number, number, number] = [1, 0.42, 0.62];

type Rgb = [number, number, number];
/** A design token as plain 0 to 1 channels, which is what the shaders write out. */
function token(name: string, fallback: string): Rgb {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const hex = /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  return [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
}

function usePalette() {
  return useMemo(() => {
    const accent = token('--accent', '#8ab0ff');
    return {
      accent,
      live: token('--live', '#4fd69c'),
      waiting: token('--waiting', '#f2bd55'),
      failed: token('--failed', '#ff8f86'),
      dim: token('--text-dim', '#9ba7c0'),
      products: [accent, ...[1, 2, 3, 4, 5, 6, 7, 8].map((i) => token(`--product-${i}`, '#8ab0ff'))],
    };
  }, []);
}
type Palette = ReturnType<typeof usePalette>;

function tintOf(palette: Palette, info: Info): Rgb {
  const status: Status = info.node.status;
  if (status === 'waiting') return palette.waiting;
  if (status === 'failed') return palette.failed;
  if (status === 'live') return palette.live;
  return palette.products[info.colour] as Rgb;
}
const shapeOf = (info: Info) =>
  info.node.status === 'waiting' || (info.depth === 1 && info.waiting > 0)
    ? 1
    : info.node.status === 'failed'
      ? 2
      : info.node.status === 'live'
        ? 3
        : 0;
/** How bright its turning ring is: branches always show one, other nodes only with work in them. */
const ringOf = (info: Info) => (info.load ? Math.min(1, 0.6 + info.load * 0.1) : info.depth === 1 ? 0.35 : 0);
const glowOf = (info: Info) =>
  info.node.dimmed || info.node.status === 'finished' ? 0.4 : info.node.status === 'idle' ? 0.7 : 1;

const material = (vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
  new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

function buffers(sizes: Record<string, number>, count: number) {
  const geometry = new THREE.BufferGeometry();
  for (const [name, size] of Object.entries(sizes)) {
    const attribute = new THREE.BufferAttribute(new Float32Array(count * size), size);
    geometry.setAttribute(name, attribute.setUsage(THREE.DynamicDrawUsage));
  }
  return geometry;
}
/** Frame updates go through the mounted object, so that React's memoised values stay untouched. */
function set(object: THREE.Points | THREE.LineSegments | THREE.Mesh, name: string, value: number) {
  const uniform = (object.material as THREE.ShaderMaterial).uniforms[name];
  if (uniform) uniform.value = value;
}
const attr = (geometry: THREE.BufferGeometry, name: string) => geometry.getAttribute(name) as THREE.BufferAttribute;
const touch = (geometry: THREE.BufferGeometry) => {
  for (const a of Object.values(geometry.attributes)) (a as THREE.BufferAttribute).needsUpdate = true;
};

const near = (z: number) => 1 + z * 0.22;

/** Draws the nodes and threads, after moving the world on. */
function Field({ world, info, lit, onFrame, still }: Omit<SceneProps, 'mood' | 'hidden' | 'targets'>) {
  const palette = usePalette();
  const dpr = useThree((s) => s.viewport.dpr);
  const nodes = useMemo(() => [...info.values()].filter((i) => i.parent !== null), [info]);
  const points = useMemo(() => {
    const geometry = buffers(
      { position: 3, tint: 3, radius: 1, fade: 1, shape: 1, phase: 1, turn: 1, ring: 1 },
      nodes.length,
    );
    const object = new THREE.Points(
      geometry,
      material(pointVertex, pointFragment, { time: { value: 0 }, dpr: { value: 1 } }),
    );
    object.frustumCulled = false;
    return object;
  }, [nodes.length]);
  const threads = useMemo(() => {
    const geometry = buffers(
      { position: 3, tint: 3, along: 1, fade: 1, flow: 1, phase: 1 },
      nodes.length * STRANDS * SEGMENTS * 2,
    );
    const object = new THREE.LineSegments(geometry, material(threadVertex, threadFragment, { time: { value: 0 } }));
    object.frustumCulled = false;
    return object;
  }, [nodes.length]);
  const sparks = useMemo(() => {
    const geometry = buffers({ position: 3, tint: 3, radius: 1, fade: 1, shape: 1, phase: 1 }, nodes.length * SPARKS);
    const object = new THREE.Points(
      geometry,
      material(pointVertex, pointFragment, { time: { value: 0 }, dpr: { value: 1 } }),
    );
    object.frustumCulled = false;
    return object;
  }, [nodes.length]);
  useEffect(
    () => () => {
      for (const o of [points, threads, sparks]) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    },
    [points, threads, sparks],
  );

  const dots = useRef<THREE.Points>(null);
  const lines = useRef<THREE.LineSegments>(null);
  const glints = useRef<THREE.Points>(null);

  useFrame((_, delta) => {
    onFrame(Math.min(delta, 0.05));
    const { bodies, time } = world.current;
    if (!dots.current || !lines.current || !glints.current) return;
    const dot = dots.current.geometry;
    const line = lines.current.geometry;
    set(dots.current, 'time', time);
    set(dots.current, 'dpr', dpr);
    set(lines.current, 'time', time);
    set(glints.current, 'time', time);
    set(glints.current, 'dpr', dpr);
    const spark = glints.current.geometry;
    let n = 0;
    let v = 0;
    nodes.forEach((entry, i) => {
      const body = bodies.get(entry.node.id);
      const from = bodies.get(body?.target.anchor ?? (entry.parent as string));
      if (!body || !from) return;
      const bright = lit.has(entry.node.id);
      const fade = Math.min(1, body.alpha * glowOf(entry) * (bright ? 1.6 : lit.size ? 0.55 : 1));
      // What is written out as important has its own colour.
      const tint = body.target.card && entry.mark ? (entry.mark.due ? DUE : HOT) : tintOf(palette, entry);
      attr(dot, 'position').setXYZ(i, body.sx, -body.sy, 0);
      attr(dot, 'tint').setXYZ(i, ...tint);
      attr(dot, 'radius').setX(i, body.size * body.grow * near(body.z) * (bright ? 1.3 : 1));
      attr(dot, 'fade').setX(i, fade);
      attr(dot, 'shape').setX(i, shapeOf(entry));
      attr(dot, 'phase').setX(i, body.phase);
      attr(dot, 'turn').setX(i, body.turn);
      attr(dot, 'ring').setX(i, ringOf(entry));

      // A gentle curve from the parent, swaying as it goes.
      const main = body.target.feed;
      const urgent = entry.node.status === 'waiting';
      const colour = urgent && main ? palette.waiting : (palette.products[entry.colour] as Rgb);
      const thread = entry.working ? palette.live : colour;
      const dx = body.sx - from.sx;
      const dy = body.sy - from.sy;
      const sway = (main ? 0.16 : 0.22) * Math.sin(body.phase) + (still ? 0 : 0.04 * Math.sin(time * 0.6 + body.phase));
      const flow = body.target.loose ? 0 : entry.working ? 1 : main ? (urgent || entry.waiting ? 0.6 : 0.25) : 0;
      // A thread waits with its item, so an opened branch grows one filament at a time.
      const strength = body.target.loose
        ? 0
        : body.alpha * (main ? 1 : 0.4) * (body.hold ? 0.25 : 1) * (bright ? 2 : lit.size ? 0.5 : 1);
      const bendOf = (k: number) => sway + k * 0.045 * (still ? 1 : 1 + 0.6 * Math.sin(time * 0.5 + body.phase + k));
      const curve = (bend: number, t: number): [number, number, number] => {
        const u = 1 - t;
        const mx = (from.sx + body.sx) / 2 - dy * bend;
        const my = (from.sy + body.sy) / 2 + dx * bend;
        return [
          u * u * from.sx + 2 * u * t * mx + t * t * body.sx,
          -(u * u * from.sy + 2 * u * t * my + t * t * body.sy),
          0,
        ];
      };
      for (let k = 0; k < (main ? STRANDS : 1); k += 1) {
        const bend = bendOf(k);
        for (let s = 0; s < SEGMENTS; s += 1) {
          for (const t of [s / SEGMENTS, (s + 1) / SEGMENTS]) {
            attr(line, 'position').setXYZ(v, ...curve(bend, t));
            attr(line, 'tint').setXYZ(v, ...thread);
            attr(line, 'along').setX(v, t);
            attr(line, 'fade').setX(v, strength * (k ? 0.55 : 1));
            attr(line, 'flow').setX(v, flow);
            attr(line, 'phase').setX(v, ((body.phase + k * 0.37) % 1) + 0.001);
            v += 1;
          }
        }
      }
      // Sparks of light running out along the main and the working filaments.
      if (flow && !still) {
        for (let k = 0; k < SPARKS; k += 1) {
          const t = (time * (0.1 + flow * 0.22) + body.phase * 0.31 + k / SPARKS) % 1;
          attr(spark, 'position').setXYZ(n, ...curve(bendOf(k), t));
          attr(spark, 'tint').setXYZ(n, ...thread);
          attr(spark, 'radius').setX(n, 1.4 + flow * 1.3);
          attr(spark, 'fade').setX(n, Math.min(1, strength) * Math.sin(t * Math.PI));
          attr(spark, 'phase').setX(n, body.phase);
          n += 1;
        }
      }
    });
    line.setDrawRange(0, v);
    spark.setDrawRange(0, n);
    touch(spark);
    touch(dot);
    touch(line);
  });

  return (
    <>
      <primitive object={threads} ref={lines} />
      <primitive object={points} ref={dots} />
      <primitive object={sparks} ref={glints} />
    </>
  );
}

/** The living core. */
function Core({ world, info, mood }: Pick<SceneProps, 'world' | 'info' | 'mood'>) {
  const palette = usePalette();
  const dpr = useThree((s) => s.viewport.dpr);
  const hub = useMemo(() => [...info.values()].find((i) => i.parent === null)?.node.id ?? '', [info]);
  const parts = useMemo(() => {
    const shared = {
      time: { value: 0 },
      energy: { value: 0 },
      inward: { value: 0 },
      speak: { value: 0 },
      work: { value: 0 },
      turn: { value: 0 },
      radius: { value: 1 },
      dpr: { value: 1 },
      tint: { value: new THREE.Vector3() },
      hot: { value: new THREE.Vector3(0.82, 0.9, 1) },
    };
    const orb = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material(coreVertex, coreFragment, shared));
    // Specks spread evenly over a sphere.
    const at = new Float32Array(SHELL * 3);
    for (let i = 0; i < SHELL; i += 1) {
      const y = 1 - ((i + 0.5) / SHELL) * 2;
      const r = Math.sqrt(1 - y * y);
      at.set([Math.cos(i * 2.399963) * r, y, Math.sin(i * 2.399963) * r], i * 3);
    }
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(at, 3));
    const shell = new THREE.Points(geometry, material(shellVertex, shellFragment, shared));
    shell.frustumCulled = false;
    orb.frustumCulled = false;
    return { orb, shell };
  }, []);

  const orb = useRef<THREE.Mesh>(null);
  const shell = useRef<THREE.Points>(null);
  const energy = useRef(0);

  useFrame((_, delta) => {
    const body = world.current.bodies.get(hub);
    if (!body || !orb.current || !shell.current) return;
    energy.current += (ENERGY[mood] - energy.current) * Math.min(1, delta * 4);
    // Both meshes share one set of uniforms.
    set(orb.current, 'time', world.current.time);
    set(orb.current, 'dpr', dpr);
    set(orb.current, 'turn', body.turn);
    set(orb.current, 'energy', energy.current);
    set(orb.current, 'inward', mood === 'listening' ? 1 : 0);
    set(orb.current, 'speak', mood === 'speaking' ? 1 : 0);
    set(orb.current, 'work', mood === 'working' ? 1 : 0);
    set(orb.current, 'radius', body.size * body.grow * 1.08);
    const tint = (orb.current.material as THREE.ShaderMaterial).uniforms.tint;
    (tint?.value as THREE.Vector3 | undefined)?.set(
      ...(mood === 'quiet' ? palette.dim : mood === 'listening' ? palette.live : palette.accent),
    );
    orb.current.position.set(body.sx, -body.sy, 0);
    orb.current.scale.setScalar(body.size * body.grow * 2.4);
    shell.current.position.set(body.sx, -body.sy, 0);
  });

  return (
    <>
      <primitive object={parts.orb} ref={orb} />
      <primitive object={parts.shell} ref={shell} />
    </>
  );
}

/** Faint specks on two depths that drift against each other. */
function Dust({ world, layer }: Pick<SceneProps, 'world'> & { layer: 0 | 1 }) {
  const size = useThree((s) => s.size);
  const object = useMemo(() => {
    const count = DUST / 2;
    const geometry = buffers({ position: 3, tint: 3, radius: 1, fade: 1, shape: 1, phase: 1 }, count);
    for (let i = 0; i < count; i += 1) {
      const angle = i * 2.399963 + layer * 1.3;
      const r = Math.sqrt((i + 0.5) / count);
      attr(geometry, 'position').setXYZ(i, Math.cos(angle) * r, Math.sin(angle) * r, 0);
      attr(geometry, 'tint').setXYZ(i, 0.45, 0.6, 1);
      attr(geometry, 'radius').setX(i, 0.4 + layer * 0.35 + ((i * 7) % 5) * 0.2);
      attr(geometry, 'fade').setX(i, 0.1 + ((i * 13) % 7) * 0.035);
      attr(geometry, 'phase').setX(i, i);
    }
    const dust = new THREE.Points(
      geometry,
      material(pointVertex, pointFragment, { time: { value: 0 }, dpr: { value: 1 } }),
    );
    dust.frustumCulled = false;
    return dust;
  }, [layer]);
  const dpr = useThree((s) => s.viewport.dpr);
  const ref = useRef<THREE.Points>(null);
  useFrame(() => {
    if (!ref.current) return;
    const { time } = world.current;
    set(ref.current, 'time', time);
    set(ref.current, 'dpr', dpr);
    ref.current.scale.setScalar(
      (Math.hypot(size.width, size.height) / 2) * (1 + 0.03 * Math.sin(time * 0.11 + layer * 3)),
    );
    ref.current.rotation.z = time * (layer ? -0.011 : 0.006);
  });
  return <primitive object={object} ref={ref} />;
}

/**
 * Asks for frames: every one while something is happening, half as many when the map is only
 * breathing. With motion off, one for each change.
 */
function Pacer({
  world,
  busy,
  still,
  hidden,
  change,
}: Pick<SceneProps, 'world' | 'still' | 'hidden'> & { busy: boolean; change: unknown }) {
  const invalidate = useThree((s) => s.invalidate);
  const changed = useRef(0);
  useEffect(() => {
    changed.current = performance.now();
    invalidate();
  }, [invalidate, change, hidden]);
  useEffect(() => {
    if (still || hidden) return undefined;
    let last = 0;
    let request = requestAnimationFrame(function tick(now) {
      const quiet = !busy && !world.current.moving && now - changed.current > 2500;
      if (!quiet || now - last >= 1000 / QUIET_FPS - 4) {
        last = now;
        invalidate();
      }
      request = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(request);
  }, [invalidate, world, busy, still, hidden]);
  return null;
}

export default function Scene3D(props: SceneProps) {
  const { still, hidden, mood, world, info, targets } = props;
  return (
    <Canvas
      className="jg-gl"
      orthographic
      flat
      dpr={[1, 1.5]}
      camera={{ position: [0, 0, 100] }}
      frameloop={hidden ? 'never' : 'demand'}
      gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }}
      aria-hidden="true"
    >
      <Dust world={world} layer={0} />
      <Dust world={world} layer={1} />
      <Field {...props} />
      <Core world={world} info={info} mood={mood} />
      <Pacer
        world={world}
        busy={mood === 'listening' || mood === 'speaking'}
        still={still}
        hidden={hidden}
        change={still ? props : targets}
      />
    </Canvas>
  );
}
