/**
 * Draw one frame now.
 *
 * The 3D world (ThatOpen components + three.js) draws on demand: a change to
 * clipping planes or to a material's shader does not by itself put a new frame
 * on the canvas, so the viewport keeps showing the previous one until something
 * else - a camera move, a gizmo drag - asks for a redraw. For the section box
 * that reads as "toggling it did nothing", and for the cut caps as "the caps
 * make no difference". Both call this after they change the scene so the result
 * is on screen the moment it is made.
 */
import { ctx } from "./context";

export function forceFrame(): void {
  try {
    const w = (ctx as any).world;
    const renderer = w?.renderer?.three;
    const scene = w?.scene?.three;
    const camera = w?.camera?.three;
    if (renderer && scene && camera) renderer.render(scene, camera);
  } catch { /* renderer not ready yet */ }
}
