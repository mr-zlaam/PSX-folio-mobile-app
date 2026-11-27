import { describe, expect, it, mock } from "bun:test";

mock.module("expo-router", () => ({
  useFocusEffect: () => {},
}));

const { shouldRunDeferredFocus } = await import("./use-deferred-focus-effect");

describe("use-deferred-focus-effect", () => {
  it("runs immediately on first focus when lastRunAt is 0", () => {
    expect(shouldRunDeferredFocus(0, 10_000, 15_000)).toBe(true);
  });

  it("throttles repeated focus triggers inside minIntervalMs", () => {
    const lastRunAt = 100_000;
    expect(shouldRunDeferredFocus(lastRunAt, 105_000, 15_000)).toBe(false);
    expect(shouldRunDeferredFocus(lastRunAt, 114_999, 15_000)).toBe(false);
  });

  it("allows focus refresh once minIntervalMs has elapsed", () => {
    const lastRunAt = 100_000;
    expect(shouldRunDeferredFocus(lastRunAt, 115_000, 15_000)).toBe(true);
    expect(shouldRunDeferredFocus(lastRunAt, 130_000, 15_000)).toBe(true);
  });
});
