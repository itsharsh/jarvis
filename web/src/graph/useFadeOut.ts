// What leaves the map while it is on screen fades where it was, instead of blinking out.
import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { TreeNode } from '../../../shared/types';
import type { World } from './world';

/** Call before the world is aimed at the new nodes: it still knows where the old ones are. */
export function useFadeOut(
  layer: RefObject<HTMLElement | null>,
  tree: readonly TreeNode[],
  world: RefObject<World>,
  { width, height, still }: { width: number; height: number; still: boolean },
) {
  const before = useRef(tree);
  useLayoutEffect(() => {
    const stay = new Set(tree.map((node) => node.id));
    const left = before.current.filter((node) => !stay.has(node.id));
    before.current = tree;
    if (still) return;
    for (const node of left) {
      const body = world.current.bodies.get(node.id);
      if (!body?.target.near) continue;
      const ghost = document.createElement('span');
      ghost.className = 'jg-gone';
      ghost.setAttribute('aria-hidden', 'true');
      ghost.textContent = body.target.label ? node.label : '';
      ghost.style.left = `${width / 2 + body.sx}px`;
      ghost.style.top = `${height / 2 + body.sy}px`;
      ghost.addEventListener('animationend', () => ghost.remove());
      layer.current?.append(ghost);
    }
  }, [layer, tree, world, width, height, still]);
}
