import { describe, expect, it } from "bun:test";
import {
  areNumberArraysClose,
  buildMorphCurvedPath,
  buildMorphLinearPath,
  CHART_MORPH_SAMPLE_COUNT,
  interpolateNumberArray,
  resampleChartYs,
} from "./stock-line-chart-math";

describe("stock-line-chart-math", () => {
  it("resamples prices to exact sample count preserving endpoints and bounds", () => {
    const ys = resampleChartYs([100, 150, 125, 200], 100, 200, 170, 8);
    expect(ys).toHaveLength(CHART_MORPH_SAMPLE_COUNT);
    // Max price (200) maps to top padding (8); min price (100) maps to height - padding (162)
    expect(ys[0]).toBeCloseTo(162, 4);
    expect(ys[ys.length - 1]).toBeCloseTo(8, 4);

    for (const y of ys) {
      expect(y).toBeGreaterThanOrEqual(8);
      expect(y).toBeLessThanOrEqual(162);
    }
  });

  it("centers flat price series within vertical bounds", () => {
    const ys = resampleChartYs([150, 150, 150], 150, 150, 170, 8, 16);
    expect(ys).toHaveLength(16);
    for (const y of ys) {
      expect(y).toBeCloseTo(85, 4);
    }
  });

  it("interpolates arrays and handles mismatched lengths safely", () => {
    expect(interpolateNumberArray([10, 20, 30], [20, 40, 60], 0.5)).toEqual([
      15, 30, 45,
    ]);
    expect(interpolateNumberArray([10], [20, 40, 60], 0.5)).toEqual([
      20, 40, 60,
    ]);
    expect(interpolateNumberArray([], [], 0.5)).toEqual([]);
  });

  it("builds valid linear morph SVG paths at 0, 0.5, and 1", () => {
    const fromYs = [100, 100, 100];
    const toYs = [100, 50, 20];

    expect(buildMorphLinearPath(fromYs, toYs, 0, 200)).toBe(
      "M 0.00 100.00 L 100.00 100.00 L 200.00 100.00"
    );
    expect(buildMorphLinearPath(fromYs, toYs, 0.5, 200)).toBe(
      "M 0.00 100.00 L 100.00 75.00 L 200.00 60.00"
    );
    expect(buildMorphLinearPath(fromYs, toYs, 1, 200)).toBe(
      "M 0.00 100.00 L 100.00 50.00 L 200.00 20.00"
    );
    expect(buildMorphLinearPath([], [], 1, 200)).toBe("");
    expect(buildMorphLinearPath(fromYs, toYs, 1, 0)).toBe("");
  });

  it("builds valid curved morph SVG paths", () => {
    const fromYs = [100, 80, 60, 40];
    const toYs = [40, 70, 30, 90];

    const path = buildMorphCurvedPath(fromYs, toYs, 0.5, 300);
    expect(path.startsWith("M 0.00 70.00 C ")).toBe(true);
    expect(path.endsWith("300.00 65.00")).toBe(true);
    expect(buildMorphCurvedPath([], [], 1, 300)).toBe("");
  });

  it("compares numeric Y arrays within tolerance to avoid redundant morph restarts", () => {
    expect(areNumberArraysClose([10, 20, 30], [10.01, 20.02, 29.99])).toBe(true);
    expect(areNumberArraysClose([10, 20, 30], [10, 20.5, 30])).toBe(false);
    expect(areNumberArraysClose([10, 20], [10, 20, 30])).toBe(false);
  });
});
