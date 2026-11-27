import { describe, expect, it } from "bun:test";
import { resolveSafeAreaPadding } from "./app-safe-area-padding";

describe("resolveSafeAreaPadding", () => {
  it("applies only requested edges and omits unrequested edges", () => {
    const padding = resolveSafeAreaPadding(
      { top: 38, right: 4, bottom: 24, left: 4 },
      ["top", "left", "right"],
    );

    expect(padding).toEqual({
      paddingTop: 38,
      paddingLeft: 4,
      paddingRight: 4,
    });
    expect("paddingBottom" in padding).toBe(false);
  });

  it("preserves non-zero insets.top even when androidFallbackTopInset differs", () => {
    const padding = resolveSafeAreaPadding(
      { top: 44, right: 0, bottom: 20, left: 0 },
      ["top"],
      28,
    );

    expect(padding).toEqual({ paddingTop: 44 });
  });

  it("falls back to androidFallbackTopInset when insets.top is 0 and top edge is requested", () => {
    const padding = resolveSafeAreaPadding(
      { top: 0, right: 0, bottom: 16, left: 0 },
      ["top", "bottom"],
      32,
    );

    expect(padding).toEqual({ paddingTop: 32, paddingBottom: 16 });
  });

  it("applies all four edges when top, right, bottom, and left are requested", () => {
    const padding = resolveSafeAreaPadding(
      { top: 36, right: 8, bottom: 24, left: 10 },
      ["top", "right", "bottom", "left"],
    );

    expect(padding).toEqual({
      paddingTop: 36,
      paddingRight: 8,
      paddingBottom: 24,
      paddingLeft: 10,
    });
  });
});
