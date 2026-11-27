export const CHART_MORPH_SAMPLE_COUNT = 128;

function toFiniteOr(value: number, fallback: number): number {
  "worklet";
  return Number.isFinite(value) ? value : fallback;
}

export function resampleChartYs(
  prices: readonly number[],
  minPrice: number,
  maxPrice: number,
  height: number,
  verticalPadding: number,
  sampleCount = CHART_MORPH_SAMPLE_COUNT
): number[] {
  if (prices.length === 0 || height <= 0 || sampleCount < 2) {
    return [];
  }

  const range = maxPrice - minPrice;
  const safeRange = range === 0 ? 1 : range;
  const plotHeight = Math.max(height - verticalPadding * 2, 1);

  const rawYs = prices.map((price) => {
    const safePrice = Number.isFinite(price) ? price : minPrice;
    const normalized =
      range === 0 ? 0.5 : (safePrice - minPrice) / safeRange;
    return toFiniteOr(
      verticalPadding + (1 - normalized) * plotHeight,
      verticalPadding + plotHeight / 2
    );
  });

  if (rawYs.length === 1) {
    return Array.from({ length: sampleCount }, () => rawYs[0]!);
  }

  const resampled: number[] = [];
  const lastRawIndex = rawYs.length - 1;
  const lastSampleIndex = sampleCount - 1;

  for (let index = 0; index < sampleCount; index += 1) {
    if (index === 0) {
      resampled.push(rawYs[0]!);
      continue;
    }
    if (index === lastSampleIndex) {
      resampled.push(rawYs[lastRawIndex]!);
      continue;
    }

    const position = (index / lastSampleIndex) * lastRawIndex;
    const leftIndex = Math.floor(position);
    const rightIndex = Math.min(lastRawIndex, leftIndex + 1);
    const fraction = position - leftIndex;
    const leftY = rawYs[leftIndex]!;
    const rightY = rawYs[rightIndex]!;
    resampled.push(leftY + (rightY - leftY) * fraction);
  }

  return resampled;
}

export function interpolateNumberArray(
  from: readonly number[],
  to: readonly number[],
  progress: number
): number[] {
  "worklet";
  const count = to.length;
  if (count === 0) {
    return [];
  }

  const t = Math.max(0, Math.min(1, toFiniteOr(progress, 1)));
  if (from.length !== count) {
    return to.slice();
  }

  const result: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const startValue = from[index] ?? 0;
    const endValue = to[index] ?? 0;
    result.push(startValue + (endValue - startValue) * t);
  }
  return result;
}

export function areNumberArraysClose(
  first: readonly number[],
  second: readonly number[],
  epsilon = 0.05
): boolean {
  if (first.length !== second.length) {
    return false;
  }

  for (let index = 0; index < first.length; index += 1) {
    if (Math.abs((first[index] ?? 0) - (second[index] ?? 0)) > epsilon) {
      return false;
    }
  }

  return true;
}

export function buildMorphLinearPath(
  fromYs: readonly number[],
  toYs: readonly number[],
  progress: number,
  width: number
): string {
  "worklet";
  const count = toYs.length;
  if (count < 2 || width <= 0 || !Number.isFinite(width)) {
    return "";
  }

  const t = Math.max(0, Math.min(1, toFiniteOr(progress, 1)));
  const hasFrom = fromYs.length === count;
  const lastIndex = count - 1;

  const y0 = hasFrom
    ? (fromYs[0] ?? 0) + ((toYs[0] ?? 0) - (fromYs[0] ?? 0)) * t
    : (toYs[0] ?? 0);
  let path = `M 0.00 ${y0.toFixed(2)}`;

  for (let index = 1; index < count; index += 1) {
    const x = (index / lastIndex) * width;
    const targetY = toYs[index] ?? 0;
    const y = hasFrom
      ? (fromYs[index] ?? targetY) + (targetY - (fromYs[index] ?? targetY)) * t
      : targetY;
    path += ` L ${x.toFixed(2)} ${y.toFixed(2)}`;
  }

  return path;
}

export function buildMorphCurvedPath(
  fromYs: readonly number[],
  toYs: readonly number[],
  progress: number,
  width: number,
  tension = 0.85
): string {
  "worklet";
  const count = toYs.length;
  if (count < 2 || width <= 0 || !Number.isFinite(width)) {
    return "";
  }

  const ys = interpolateNumberArray(fromYs, toYs, progress);
  const lastIndex = count - 1;
  const stepX = width / lastIndex;

  if (count === 2) {
    return `M 0.00 ${(ys[0] ?? 0).toFixed(2)} L ${width.toFixed(2)} ${(
      ys[1] ?? 0
    ).toFixed(2)}`;
  }

  let path = `M 0.00 ${(ys[0] ?? 0).toFixed(2)}`;

  for (let index = 0; index < count - 1; index += 1) {
    const x0 = Math.max(0, index - 1) * stepX;
    const x1 = index * stepX;
    const x2 = (index + 1) * stepX;
    const x3 = Math.min(lastIndex, index + 2) * stepX;

    const y0 = ys[Math.max(0, index - 1)] ?? ys[index] ?? 0;
    const y1 = ys[index] ?? 0;
    const y2 = ys[index + 1] ?? 0;
    const y3 = ys[Math.min(lastIndex, index + 2)] ?? y2;

    const cp1x = x1 + ((x2 - x0) * tension) / 6;
    const cp1y = y1 + ((y2 - y0) * tension) / 6;
    const cp2x = x2 - ((x3 - x1) * tension) / 6;
    const cp2y = y2 - ((y3 - y1) * tension) / 6;

    path += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(
      2
    )} ${cp2y.toFixed(2)}, ${x2.toFixed(2)} ${y2.toFixed(2)}`;
  }

  return path;
}
