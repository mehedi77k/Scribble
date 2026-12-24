import { describe, expect, it } from "vitest";
import {
  distanceToSegment,
  screenToWorld,
  worldToScreen,
  zoomAtPoint,
  type Viewport,
} from "./coordinates";

describe("world-coordinate viewport", () => {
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

