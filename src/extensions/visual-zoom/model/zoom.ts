// The zoom steps, in percent. Pure. See visualZoom in ../visual-zoom.ts.

/** The next step above (`direction` 1) or below (-1) `percent`; the last one stays. */
export function stepZoom(percent: number, direction: 1 | -1): number {
  if (direction > 0) return STEPS.find((step) => step > percent) ?? STEPS.at(-1)!;
  return [...STEPS].reverse().find((step) => step < percent) ?? STEPS[0];
}

/** `value` (kept from an earlier visit) if it is a zoom, else 100. */
export function toZoom(value: unknown): number {
  return typeof value === 'number' && value >= STEPS[0] && value <= STEPS.at(-1)! ? value : 100;
}

const STEPS = [50, 75, 90, 100, 110, 125, 150, 175, 200, 250, 300];
