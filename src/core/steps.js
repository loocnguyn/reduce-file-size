// From gentle to strong. quality is for JPEG and WebP, colors for PNG, maxSide is the longest side in pixels.
export const STEPS = [
  { quality: 0.82, maxSide: 2800, colors: 256 },
  { quality: 0.74, maxSide: 2200, colors: 256 },
  { quality: 0.66, maxSide: 1800, colors: 128 },
  { quality: 0.56, maxSide: 1500, colors: 96 },
  { quality: 0.46, maxSide: 1250, colors: 64 },
  { quality: 0.36, maxSide: 1000, colors: 48 },
  { quality: 0.28, maxSide: 800, colors: 32 },
  { quality: 0.2, maxSide: 640, colors: 16 },
];

export const LEVELS = { light: 0, balanced: 2, smallest: 5 };

export function fitInside(width, height, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// The gentlest step whose result fits in target bytes, or the smallest result when none does.
export async function searchSteps(target, run) {
  let low = 0;
  let high = STEPS.length - 1;
  let best = null;
  let smallest = null;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const bytes = await run(STEPS[middle]);
    if (!smallest || bytes.length < smallest.length) smallest = bytes;
    if (bytes.length <= target) {
      best = bytes;
      high = middle - 1;
    } else {
      low = middle + 1;
    }
  }
  return best ?? smallest;
}
