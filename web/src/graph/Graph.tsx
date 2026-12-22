// The living map: a WebGL scene with one real HTML button over every node.
// Opening a branch is a change of focus; everything then glides to its new place.
import './graph.css';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ComponentType,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import type { TreeNode } from '../../../shared/types';
import { BarIcon } from '../bar/BarIcon';
import { useTip } from '../bar/useTip';
import { unfinished } from './finished';
import { highlighted, isMoveKey, lineage, move, toTree } from './model';
import { marks, today } from './importance';
import { NodeButton, type Voice } from './NodeButton';
import { NodeTree } from './NodeTree';
import { Trail } from './Trail';
import { useBackButton } from './useBackButton';
import { arrange, branchSpots, describe, isBranch } from './scene';
import type { Mood } from './Scene3D';
import { scene3dChunk } from './scene3dChunk';
import { useFadeOut } from './useFadeOut';
import { useViewControls } from './useViewControls';
import { frame, HOME, zoomAt, ZOOM_STEP, type View } from './view';
import { usePanelRoom } from './usePanelRoom';
import { place, World } from './world';

/** Stands in when the 3D view cannot be fetched, and says so to the map. */
function NoScene({ onFail }: { onFail(): void }) {
  useEffect(onFail, [onFail]);
  return null;
}

type SceneProps = ComponentProps<typeof import('./Scene3D').default> & { onFail(): void };

// One more try, then the list: a failed fetch must never leave the page empty.
const Scene3D = lazy<ComponentType<SceneProps>>(() =>
  scene3dChunk()
    .catch(scene3dChunk)
    .catch(() => ({ default: NoScene })),
);

export interface GraphProps {
  nodes: TreeNode[];
  selectedId: string | null;
  onSelect(id: string | null): void;
  /** `onToggle` runs inside the click or key press, as browser speech requires. */
  hub: { voice: Voice; listening?: boolean; onToggle: () => void };
}

const hasWebGL = () => {
  try {
    return Boolean(document.createElement('canvas').getContext('webgl2'));
  } catch {
    return false;
  }
};

function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

function useMedia(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const list = window.matchMedia?.(query);
    const update = () => setMatches(list?.matches ?? false);
    list?.addEventListener?.('change', update);
    return () => list?.removeEventListener?.('change', update);
  }, [query]);
  return matches;
}

function useHidden() {
  const [hidden, setHidden] = useState(() => document.hidden);
  useEffect(() => {
    const update = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return hidden;
}

export function Graph({ nodes, selectedId, onSelect, hub }: GraphProps) {
  const [stage, size] = useSize();
  const canvas = useRef<HTMLDivElement>(null);
  const room = usePanelRoom(canvas);
  const still = useMedia('(prefers-reduced-motion: reduce)');
  const hidden = useHidden();
  const [supported] = useState(hasWebGL);
  const [broken, setBroken] = useState(false);
  const fail = useCallback(() => setBroken(true), []);
  const webgl = supported && !broken;
  const [asList, setAsList] = useState(false);
  // The node in the middle, then the levels above it: when it closes, the map goes up to the next.
  const [way, setWay] = useState<string[]>([]);
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);

  // What needs the user comes first in an opened branch. The whole map keeps its order, so that a
  // change of status never moves a branch.
  const all = useMemo(() => toTree(unfinished(nodes)), [nodes]);
  const opened = way.find((id) => all.some((n) => n.id === id)) ?? null;
  const setOpened = useCallback(
    (id: string | null) => setWay(id ? lineage(new Map(all.map((n) => [n.id, n])), id) : []),
    [all],
  );
  const tree = useMemo(() => {
    if (!opened || all.find((n) => n.id === opened)?.parentId === null) return all;
    const kids = all.filter((n) => n.parentId === opened);
    const rated = marks(all, today());
    const order = (n: TreeNode) => {
      const mark = rated.get(n.id);
      return mark && !mark.repeat ? mark.order : Number.MAX_SAFE_INTEGER;
    };
    const urgent = (n: TreeNode) => Number(n.status === 'waiting' || n.status === 'failed');
    return toTree([
      ...all.filter((n) => n.parentId !== opened),
      ...kids.sort((a, b) => order(a) - order(b) || urgent(b) - urgent(a)),
    ]);
  }, [all, opened]);
  const info = useMemo(() => describe(tree), [tree]);
  const hubId = tree[0]?.id ?? '';
  const focus = opened ?? hubId;
  const targets = useMemo(() => arrange(info, focus, size), [info, focus, size]);
  const lit = useMemo(() => highlighted(tree, hovered ?? selectedId), [tree, hovered, selectedId]);
  const tabStop = [focused, selectedId, focus].find((id) => id && targets.get(id)?.near);

  // The levels from the core down to the node in the middle.
  const path = useMemo(() => {
    const steps = [];
    for (let at = info.get(focus); at && focus !== hubId; at = info.get(at.parent ?? '')) steps.unshift(at);
    return steps;
  }, [info, focus, hubId]);
  const above = useMemo(() => new Set(path.slice(0, -1).map((i) => i.node.id)), [path]);
  useBackButton(Math.max(path.length - 1, 0), () => {
    onSelect(null);
    setOpened(info.get(focus)?.parent ?? null);
  });

  // A selection made elsewhere (a panel link) comes to the middle as well.
  const [seen, setSeen] = useState(selectedId);
  if (selectedId !== seen) {
    setSeen(selectedId);
    const at = selectedId && info.get(selectedId);
    if (at && at.parent !== null && selectedId !== focus) setOpened(selectedId);
  }

  const world = useRef(new World());
  const elements = useRef(new Map<string, HTMLButtonElement>());
  const centre = useRef(size);
  // A node to give the keyboard once it is drawn again.
  const wanted = useRef<string | null>(null);
  useEffect(() => {
    const element = elements.current.get(wanted.current ?? '');
    if (!element) return;
    wanted.current = null;
    element.focus({ preventScroll: true });
  });
  const register = useCallback((id: string, element: HTMLButtonElement | null) => {
    if (element) elements.current.set(id, element);
    else elements.current.delete(id);
  }, []);

  const paint = useCallback(() => place(world.current, elements.current, centre.current), []);
  const onFrame = useCallback(
    (dt: number) => {
      world.current.step(dt, still, info);
      paint();
    },
    [still, paint, info],
  );
  const ghosts = useRef<HTMLDivElement>(null);
  useFadeOut(ghosts, tree, world, { ...size, still });
  // The camera moves in on an opened branch, again when the free space changes (a panel opening),
  // and home with the whole map. A poll alone never moves it, so the user's own zoom stands. This
  // runs before the effect below, which places everything when there is no frame loop.
  const latest = useRef({ info, targets });
  useLayoutEffect(() => {
    latest.current = { info, targets };
  });
  const framed = useCallback(
    () =>
      frame(
        branchSpots(latest.current.info, focus, latest.current.targets, size.width < 700),
        size,
        size.width < 700 ? 96 : 64,
      ),
    [focus, size],
  );
  useLayoutEffect(() => {
    world.current.goal = framed();
  }, [framed]);
  useLayoutEffect(() => {
    centre.current = size;
    world.current.aim(targets, new Map([...info].map(([id, i]) => [id, i.parent])));
    // Without a frame loop (motion off, tab hidden, no WebGL) place everything now.
    if (still || !webgl) world.current.step(1, true);
    paint();
  }, [targets, info, size, still, webgl, paint, asList]);

  const list = !webgl || asList;
  // Only needed to redraw when there is no frame loop to do it.
  const [, setRedraw] = useState(0);
  /** `glide` for a button or a key; a gesture moves the map with the fingers. */
  const show = useCallback(
    (next: View, glide: boolean) => {
      world.current.goal = next;
      if (!glide) world.current.view = next;
      if (still || !webgl) {
        world.current.step(1, true);
        paint();
        setRedraw((n) => n + 1);
      }
    },
    [still, webgl, paint],
  );
  const gesture = useCallback(
    (next: (view: View, screen: { width: number; height: number }) => View) =>
      show(next(world.current.goal, centre.current), false),
    [show],
  );
  useViewControls(stage, gesture, !list);
  const zoom = (factor: number) => show(zoomAt(world.current.goal, { x: 0, y: 0 }, factor, centre.current), true);
  // Reset goes back to what the camera chose.
  const unzoom = () => show(framed(), true);
  const { onToggle } = hub;
  /**
   * A click or Enter: the core goes back (or toggles voice), anything else comes to the middle. With
   * the same click a node shows its panel, and a branch does when it is in the middle already.
   */
  const activate = useCallback(
    (id: string) => {
      setFocused(id);
      const entry = info.get(id);
      if (!entry) return;
      if (entry.parent === null) {
        const away = focus !== hubId;
        if (away) {
          setOpened(null);
          onSelect(null);
        }
        // From an opened branch the same click also silences a voice that is on.
        if (!away || (hub.voice !== 'off' && hub.voice !== 'unavailable')) onToggle();
        return;
      }
      setOpened(id);
      setHovered(null);
      if (id === focus || !isBranch(entry.node)) onSelect(id);
      // The panel of something else would no longer belong to what is in the middle.
      else if (selectedId) onSelect(null);
    },
    [info, focus, hubId, selectedId, onSelect, onToggle, setOpened, hub.voice],
  );

  const nodeAt = (event: { target: EventTarget }) =>
    (event.target as HTMLElement).closest<HTMLElement>('[data-node]')?.dataset.node;
  const onClick = (event: MouseEvent) => {
    const id = nodeAt(event);
    if (id) activate(id);
    else onSelect(null);
  };

  const tip = useTip();
  const back = () => {
    if (selectedId) onSelect(null);
    else setOpened(info.get(focus)?.parent ?? null);
  };
  const home = () => {
    show(HOME, true);
    setOpened(null);
    onSelect(null);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      if (event.defaultPrevented) return; // it closed a tooltip
      // The first Escape on the whole map undoes the zoom.
      if (!selectedId && focus === hubId) unzoom();
      else back();
      return;
    }
    // With Ctrl or Cmd these zoom the page, which is the browser's to do.
    if (!list && !event.ctrlKey && !event.metaKey && !event.altKey && ['+', '=', '-', '0'].includes(event.key)) {
      event.preventDefault();
      if (event.key === '0') unzoom();
      else zoom(event.key === '-' ? 1 / ZOOM_STEP : ZOOM_STEP);
      return;
    }
    const from = nodeAt(event);
    if (!from || !isMoveKey(event.key)) return;
    event.preventDefault();
    if (event.key === 'Home') setOpened(null);
    const to = move(tree, from, event.key);
    setFocused(to);
    // Walking beyond what an opened branch names brings the destination's branch forward.
    if (event.key !== 'Home' && focus !== hubId && !targets.get(to)?.label) setOpened(info.get(to)?.parent ?? null);
    const element = elements.current.get(to);
    if (element) element.focus({ preventScroll: true });
    // A level above is only drawn as a node again once the map has gone up to it.
    else wanted.current = to;
  };

  const running = tree.some((n) => n.status === 'live' && (n.kind === 'agent' || n.kind === 'shell'));
  const voice = hub.listening ? 'listening' : hub.voice;
  const mood: Mood =
    voice === 'listening' || voice === 'hearing'
      ? 'listening'
      : voice === 'speaking'
        ? voice
        : running || voice === 'thinking'
          ? 'working'
          : voice === 'idle'
            ? 'idle'
            : 'quiet';

  return (
    <div
      className={['jg-canvas', still && 'jg-still', size.width < 700 && 'jg-narrow'].filter(Boolean).join(' ')}
      onKeyDown={onKeyDown}
      ref={canvas}
      style={{ paddingLeft: room.left, paddingRight: room.right }}
      role="region"
      aria-label="Work map. Arrow keys move through the tree, Enter opens, Escape goes back."
    >
      <div className={list ? 'jg-stage' : 'jg-stage jg-zoomable'} ref={stage} data-mood={mood}>
        {list ? (
          <ul className="jg-list">
            <NodeTree
              info={info}
              id={hubId}
              selectedId={selectedId}
              onPick={(id) => (id === hubId ? onToggle() : onSelect(id))}
            />
          </ul>
        ) : (
          <>
            <Suspense fallback={null}>
              <Scene3D
                world={world}
                info={info}
                targets={targets}
                lit={lit}
                mood={mood}
                still={still}
                hidden={hidden}
                onFrame={onFrame}
                onFail={fail}
              />
            </Suspense>
            <div ref={ghosts} />
            {/* Not the first child: that one is stretched over the stage. */}
            {path.length > 0 && (
              <Trail
                path={path}
                narrow={size.width < 700}
                voice={voice}
                onBack={(id) => {
                  wanted.current = id;
                  activate(id);
                }}
              />
            )}
            <div
              className="jg-nodes"
              onClick={onClick}
              onPointerOver={(event) => setHovered(nodeAt(event) ?? null)}
              onPointerLeave={() => setHovered(null)}
              onFocus={(event) => {
                const id = nodeAt(event);
                if (id) setFocused(id);
              }}
            >
              {tree.map((node) => {
                const target = targets.get(node.id);
                return (
                  target &&
                  !above.has(node.id) && (
                    <NodeButton
                      key={node.id}
                      info={info.get(node.id) as NonNullable<ReturnType<typeof info.get>>}
                      target={target}
                      tabbable={node.id === tabStop}
                      selected={node.id === selectedId}
                      lit={lit.has(node.id)}
                      {...(node.id === hubId && { voice })}
                      register={register}
                    />
                  )
                );
              })}
            </div>
          </>
        )}
      </div>
      <div className="jg-tools bar--bottom">
        <BarIcon
          id="back"
          icon="back"
          lines={['Back']}
          disabled={focus === hubId && !selectedId}
          tip={tip}
          onPress={back}
        />
        <BarIcon id="home" icon="home" lines={['Home']} tip={tip} onPress={home} />
        {!list && (
          <>
            <BarIcon id="in" icon="plus" lines={['Zoom in']} tip={tip} onPress={() => zoom(ZOOM_STEP)} />
            <BarIcon id="out" icon="minus" lines={['Zoom out']} tip={tip} onPress={() => zoom(1 / ZOOM_STEP)} />
            <BarIcon id="reset" icon="reset" lines={['Reset']} tip={tip} onPress={unzoom} />
          </>
        )}
        {webgl && (
          <BarIcon
            id="list"
            icon="tree"
            lines={['List']}
            pressed={asList}
            tip={tip}
            onPress={() => setAsList(!asList)}
          />
        )}
        {!webgl && <span className="jg-notice">3D view unavailable, showing the list</span>}
      </div>
    </div>
  );
}
