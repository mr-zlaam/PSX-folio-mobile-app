import { useFocusEffect } from "expo-router";
import React from "react";

const DEFAULT_FOCUS_DELAY_MS = 350;
const DEFAULT_MIN_INTERVAL_MS = 15_000;

export function shouldRunDeferredFocus(
  lastRunAt: number,
  now: number,
  minIntervalMs: number
): boolean {
  if (lastRunAt <= 0) {
    return true;
  }

  return now - lastRunAt >= minIntervalMs;
}

export function useDeferredFocusEffect(
  callback: () => void,
  options?: {
    delayMs?: number;
    minIntervalMs?: number;
  }
): void {
  const delayMs = options?.delayMs ?? DEFAULT_FOCUS_DELAY_MS;
  const minIntervalMs = options?.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
  const callbackRef = React.useRef(callback);
  callbackRef.current = callback;
  const lastRunAtRef = React.useRef(0);

  useFocusEffect(
    React.useCallback(() => {
      if (!shouldRunDeferredFocus(lastRunAtRef.current, Date.now(), minIntervalMs)) {
        return undefined;
      }

      let rafId: number | null = null;
      let timerId: ReturnType<typeof setTimeout> | null = null;
      let isCancelled = false;

      rafId = requestAnimationFrame(() => {
        if (isCancelled) {
          return;
        }
        timerId = setTimeout(() => {
          if (isCancelled) {
            return;
          }
          lastRunAtRef.current = Date.now();
          callbackRef.current();
        }, delayMs);
      });

      return () => {
        isCancelled = true;
        if (rafId !== null) {
          cancelAnimationFrame(rafId);
        }
        if (timerId !== null) {
          clearTimeout(timerId);
        }
      };
    }, [delayMs, minIntervalMs])
  );
}
