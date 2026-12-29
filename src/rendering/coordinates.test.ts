import { getEditableNodes, moveEditableNode } from "../features/editor/geometry.js";
import { CanvasElementSchema } from "../domain/models";
import { describe, expect, it } from "vitest";
import {
  distanceToSegment,
  screenToWorld,
  worldToScreen,
  zoomAtPoint,
  type Viewport,
} from "./coordinates";

describe("world-coordinate viewport", () => {
  it.each(["rect", "ellipse", "line"])("preserves a rotated %s while editing nodes", type => {
    const s = Math.SQRT1_2;
    const shape = CanvasElementSchema.parse({
      type, x1:0, y1:0, x2:100, y2:100, width:3, color:"#243747", transform:[s,s,-s,s],
    });
    const [start,end] = getEditableNodes(shape);
    moveEditableNode(shape, end.id, {x:end.point.x, y:end.point.y+1});
    const [anchor, dragged] = getEditableNodes(shape);
    expect(anchor.point.x).toBeCloseTo(start.point.x);
    expect(anchor.point.y).toBeCloseTo(start.point.y);
    expect(dragged.point.x).toBeCloseTo(end.point.x);
    expect(dragged.point.y).toBeCloseTo(end.point.y+1);
    expect(shape.transform).toEqual([s,s,-s,s]);
    expect(Number(shape.x2)-Number(shape.x1)).toBeGreaterThan(99);
  });

  it.each([.5, 1, 2])("round-trips coordinates at zoom %s", zoom => {
    const viewport: Viewport = { zoom, panX: 73, panY: -24 };
    const world = { x: 315, y: 82 };
    expect(screenToWorld(worldToScreen(world, viewport), viewport)).toEqual(world);
  });

  it("keeps the pointer's world position fixed while zooming", () => {
    const viewport: Viewport = { zoom: 1, panX: -40, panY: 22 };
    const pointer = { x: 180, y: 225 };
    const before = screenToWorld(pointer, viewport);
    const afterViewport = zoomAtPoint(viewport, 2, pointer);
    expect(screenToWorld(pointer, afterViewport)).toEqual(before);
  });

  it("clamps zoom and measures point-to-segment distance", () => {
    expect(zoomAtPoint({ zoom: 1, panX: 0, panY: 0 }, 10, { x: 0, y: 0 }).zoom).toBe(4);
    expect(distanceToSegment({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 5, y: 0 })).toBe(4);
  });
});

