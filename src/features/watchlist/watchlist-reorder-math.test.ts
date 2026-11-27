import { describe, expect, it } from "bun:test";
import {
  computeDragBounds,
  computePassiveShiftY,
  computeRowTops,
  computeTargetIndex,
  reorderArray,
} from "./watchlist-reorder-math";

describe("watchlist-reorder-math", () => {
  it("computes cumulative row tops with gaps", () => {
    expect(computeRowTops([180, 200, 160], 12)).toEqual([0, 192, 404]);
  });

  it("computes target index symmetrically for equal-height rows", () => {
    const heights = [180, 180, 180, 180];
    const gap = 12; // stride = 192

    // Dragging row 0 down slightly does not swap
    expect(computeTargetIndex(0, 50, heights, gap)).toBe(0);
    // Dragged bottom (180 + deltaY) > row 1 midpoint (192 + 90 = 282) => deltaY > 102
    expect(computeTargetIndex(0, 105, heights, gap)).toBe(1);
    // Dragging past row 2 midpoint (384 + 90 = 474) => deltaY > 294
    expect(computeTargetIndex(0, 300, heights, gap)).toBe(2);
    // Clamps to last index when dragged far down
    expect(computeTargetIndex(0, 1000, heights, gap)).toBe(3);

    // Dragging row 3 (top = 576) up past row 2 midpoint (384 + 90 = 474) => deltaY < -102
    expect(computeTargetIndex(3, -50, heights, gap)).toBe(3);
    expect(computeTargetIndex(3, -105, heights, gap)).toBe(2);
    expect(computeTargetIndex(3, -1000, heights, gap)).toBe(0);
  });

  it("handles variable row heights accurately", () => {
    const heights = [200, 160, 200];
    const gap = 12;
    // Tops: [0, 212, 384]
    // Midpoints: row 0 = 100, row 1 = 292, row 2 = 484

    // Row 0 (bottom = 200 + deltaY) crosses row 1 midpoint (292) at deltaY > 92
    expect(computeTargetIndex(0, 90, heights, gap)).toBe(0);
    expect(computeTargetIndex(0, 95, heights, gap)).toBe(1);
    // Crosses row 2 midpoint (484) at deltaY > 284
    expect(computeTargetIndex(0, 280, heights, gap)).toBe(1);
    expect(computeTargetIndex(0, 290, heights, gap)).toBe(2);

    // Row 2 (top = 384 + deltaY) crosses row 1 midpoint (292) at deltaY < -92
    expect(computeTargetIndex(2, -90, heights, gap)).toBe(2);
    expect(computeTargetIndex(2, -95, heights, gap)).toBe(1);
    // Crosses row 0 midpoint (100) at deltaY < -284
    expect(computeTargetIndex(2, -290, heights, gap)).toBe(0);
  });

  it("computes clamped drag bounds", () => {
    const heights = [200, 160, 200];
    const gap = 12;
    // Tops: [0, 212, 384], totalHeight = 384 + 200 = 584

    expect(computeDragBounds(0, heights, gap)).toEqual({
      minY: 0,
      maxY: 384,
    });
    expect(computeDragBounds(1, heights, gap)).toEqual({
      minY: -212,
      maxY: 212,
    });
    expect(computeDragBounds(2, heights, gap)).toEqual({
      minY: -384,
      maxY: 0,
    });
    expect(computeDragBounds(0, [200], gap)).toEqual({
      minY: 0,
      maxY: 0,
    });
  });

  it("computes passive row shifts", () => {
    const stride = 196;
    // Dragging index 0 -> target 2
    expect(computePassiveShiftY(0, 0, 2, stride)).toBe(0);
    expect(computePassiveShiftY(1, 0, 2, stride)).toBe(-stride);
    expect(computePassiveShiftY(2, 0, 2, stride)).toBe(-stride);
    expect(computePassiveShiftY(3, 0, 2, stride)).toBe(0);

    // Dragging index 3 -> target 1
    expect(computePassiveShiftY(0, 3, 1, stride)).toBe(0);
    expect(computePassiveShiftY(1, 3, 1, stride)).toBe(stride);
    expect(computePassiveShiftY(2, 3, 1, stride)).toBe(stride);
    expect(computePassiveShiftY(3, 3, 1, stride)).toBe(0);

    // Inactive drag
    expect(computePassiveShiftY(1, -1, -1, stride)).toBe(0);
  });

  it("reorders arrays immutably", () => {
    const input = ["OGDC", "MARI", "MEBL", "UBL"];
    expect(reorderArray(input, 0, 2)).toEqual(["MARI", "MEBL", "OGDC", "UBL"]);
    expect(reorderArray(input, 3, 1)).toEqual(["OGDC", "UBL", "MARI", "MEBL"]);
    expect(reorderArray(input, 1, 1)).toEqual(input);
    expect(reorderArray(input, -1, 2)).toEqual(input);
    expect(input).toEqual(["OGDC", "MARI", "MEBL", "UBL"]);
  });
});
