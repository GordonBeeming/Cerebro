export const maturity = 60;
export const fadeIn = 3;
export const fadeOut = 4;
export const emerge = 7;
export function smooth(value: number) {
  const x = Math.max(0, Math.min(1, value));
  return x * x * (3 - 2 * x);
}
export type Lifetime = {
  born: number;
  departed?: number;
  initial: number;
  separateAt: number;
};
export function opacity(life: Lifetime, time: number) {
  const entrance =
    life.initial + (1 - life.initial) * smooth((time - life.born) / fadeIn);
  if (life.departed === undefined) return entrance;
  const atExit =
    life.initial +
    (1 - life.initial) * smooth((life.departed - life.born) / fadeIn);
  return atExit * (1 - smooth((time - life.departed) / fadeOut));
}
export function updateLife(
  old: Lifetime | undefined,
  time: number,
  present: boolean,
  parent: boolean,
  started: number,
): Lifetime | undefined {
  if (!present) {
    if (!old) return;
    if (old.departed === undefined) return { ...old, departed: time };
    return time - old.departed < fadeOut ? old : undefined;
  }
  const separateAt = parent ? started + maturity : started;
  if (old && old.departed === undefined) return { ...old, separateAt };
  return { born: time, initial: old ? opacity(old, time) : 0, separateAt };
}
export function progress(life: Lifetime, time: number) {
  // A ring that ended just before the threshold must never spawn a ghost.
  const now = Math.min(time, life.departed ?? time);
  return smooth((now - life.separateAt) / emerge);
}

export const idleAfter = 60;
export function isQuiet(
  session: { updated: number; attention: string | null },
  now: number,
) {
  return !session.attention && now - session.updated >= idleAfter;
}
