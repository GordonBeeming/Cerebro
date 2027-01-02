export const maturity = 60;
export const fadeIn = 3;
export const fadeOut = 4;
export const idleFade = 15;
export const emerge = 7;
export function smooth(value: number) {
  const x = Math.max(0, Math.min(1, value));
  return x * x * (3 - 2 * x);
}
export type Lifetime = {
  born: number;
  departed?: number;
  exitDuration?: number;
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
  return (
    atExit *
    (1 - smooth((time - life.departed) / (life.exitDuration ?? fadeOut)))
  );
}
export function updateLife(
  old: Lifetime | undefined,
  time: number,
  present: boolean,
  parent: boolean,
  started: number,
  quietSince?: number,
): Lifetime | undefined {
  if (!present) {
    if (!old) return;
    if (
      old.exitDuration === idleFade &&
      old.departed !== undefined &&
      quietSince === undefined &&
      old.departed + idleFade > time + fadeOut
    ) {
      return {
        ...old,
        born: time,
        initial: opacity(old, time),
        departed: time,
        exitDuration: fadeOut,
      };
    }
    const departing =
      old.departed !== undefined
        ? old
        : {
            ...old,
            departed: quietSince ?? time,
            exitDuration: quietSince === undefined ? fadeOut : idleFade,
          };
    return time - departing.departed! < (departing.exitDuration ?? fadeOut)
      ? departing
      : undefined;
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
const waitingForInputLimit = 5 * 60;
type AttentionState = {
  updated: number;
  attention: string | null;
  attentionSince?: number | null;
};

export function currentAttention(session: AttentionState, now: number) {
  if (
    session.attention === "Waiting on you" &&
    now - (session.attentionSince ?? session.updated) >= waitingForInputLimit
  )
    return null;
  return session.attention;
}

export function isQuiet(session: AttentionState, now: number) {
  return !currentAttention(session, now) && now - session.updated >= idleAfter;
}

// Follow a small arc relative to the knot's own position. Session identity
// sets the bearing, while the fade controls distance and reverses on wake.
export function exitDrift(seed: number, radius: number, fraction: number) {
  const angle = ((seed % 360) * Math.PI) / 180 + fraction * (seed % 2 ? 1 : -1);
  return {
    x: Math.cos(angle) * radius * fraction,
    y: Math.sin(angle) * radius * fraction,
  };
}

// A young child is drawn on its parent's surface. Keep that surface until
// the last active descendant falls quiet, even across multiple generations.
export function visibleFamily<
  T extends {
    id: string;
    parent?: string;
    s: AttentionState;
  },
>(all: T[], now: number) {
  const lookup = new Map(all.map((item) => [item.id, item]));
  const keep = new Set<string>();
  for (const item of all) {
    if (isQuiet(item.s, now)) continue;
    let current: T | undefined = item;
    while (current && !keep.has(current.id)) {
      keep.add(current.id);
      current = current.parent ? lookup.get(current.parent) : undefined;
    }
  }
  return all.filter((item) => keep.has(item.id));
}
