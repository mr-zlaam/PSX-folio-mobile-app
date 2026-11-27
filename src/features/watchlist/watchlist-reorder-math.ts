const DEFAULT_ROW_HEIGHT = 184;

function resolveRowHeight(heights: readonly number[], index: number): number {
  "worklet";
  const value = heights[index];
  if (typeof value === "number" && value > 0) {
    return value;
  }
  return DEFAULT_ROW_HEIGHT;
}

export function computeRowTops(
  heights: readonly number[],
  gap: number
): number[] {
  "worklet";
  const tops: number[] = [];
  let cursor = 0;

  for (let index = 0; index < heights.length; index += 1) {
    tops.push(cursor);
    cursor += resolveRowHeight(heights, index) + gap;
  }

  return tops;
}

export function computeDragBounds(
  activeIndex: number,
  heights: readonly number[],
  gap: number
): { minY: number; maxY: number } {
  "worklet";
  if (activeIndex < 0 || activeIndex >= heights.length || heights.length <= 1) {
    return { minY: 0, maxY: 0 };
  }

  const tops = computeRowTops(heights, gap);
  const activeTop = tops[activeIndex] ?? 0;
  const activeHeight = resolveRowHeight(heights, activeIndex);
  const lastIndex = heights.length - 1;
  const totalHeight =
    (tops[lastIndex] ?? 0) + resolveRowHeight(heights, lastIndex);

  const minY = activeTop === 0 ? 0 : -activeTop;
  const maxY = totalHeight - activeHeight - activeTop;

  return {
    minY,
    maxY: maxY === 0 ? 0 : maxY,
  };
}

export function computeTargetIndex(
  activeIndex: number,
  deltaY: number,
  heights: readonly number[],
  gap: number
): number {
  "worklet";
  const count = heights.length;
  if (activeIndex < 0 || activeIndex >= count || count <= 1) {
    return Math.max(0, Math.min(count - 1, activeIndex));
  }

  const tops = computeRowTops(heights, gap);
  const activeTop = tops[activeIndex] ?? 0;
  const activeHeight = resolveRowHeight(heights, activeIndex);
  const draggedTop = activeTop + deltaY;
  const draggedBottom = draggedTop + activeHeight;

  let target = activeIndex;

  if (deltaY > 0) {
    for (let index = activeIndex + 1; index < count; index += 1) {
      const candidateMidpoint =
        (tops[index] ?? 0) + resolveRowHeight(heights, index) / 2;
      if (draggedBottom > candidateMidpoint) {
        target = index;
      } else {
        break;
      }
    }
  } else if (deltaY < 0) {
    for (let index = activeIndex - 1; index >= 0; index -= 1) {
      const candidateMidpoint =
        (tops[index] ?? 0) + resolveRowHeight(heights, index) / 2;
      if (draggedTop < candidateMidpoint) {
        target = index;
      } else {
        break;
      }
    }
  }

  return Math.max(0, Math.min(count - 1, target));
}

export function computePassiveShiftY(
  index: number,
  activeIndex: number,
  targetIndex: number,
  activeStride: number
): number {
  "worklet";
  if (activeIndex < 0 || targetIndex < 0 || index === activeIndex) {
    return 0;
  }

  if (activeIndex < targetIndex && index > activeIndex && index <= targetIndex) {
    return -activeStride;
  }

  if (activeIndex > targetIndex && index < activeIndex && index >= targetIndex) {
    return activeStride;
  }

  return 0;
}

export function reorderArray<T>(
  items: readonly T[],
  fromIndex: number,
  toIndex: number
): T[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return [...items];
  }

  const nextItems = [...items];
  const [moved] = nextItems.splice(fromIndex, 1);
  if (moved !== undefined) {
    nextItems.splice(toIndex, 0, moved);
  }
  return nextItems;
}
