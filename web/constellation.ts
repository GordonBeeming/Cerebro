type Item = { id: string; parent?: string };
type ObjectPosition = {
  id: string;
  x: number;
  y: number;
  r: number;
  slot?: number;
};

const goldenAngle = Math.PI * (3 - Math.sqrt(5));
const clearance = 1.27;
export const childRatio = 0.46;

function seedFor(id: string) {
  let seed = 2166136261;
  for (let index = 0; index < id.length; index++) {
    seed = Math.imul(seed ^ id.charCodeAt(index), 16777619);
  }
  return seed >>> 0;
}

function fraction(value: number) {
  return value - Math.floor(value);
}

export function layout(
  items: Item[],
  width: number,
  height: number,
  previous: ObjectPosition[] = [],
): ObjectPosition[] {
  if (
    items.length === 0 ||
    !Number.isFinite(width + height) ||
    width <= 0 ||
    height <= 0
  )
    return [];

  // Place established bodies first. A new ID must never re-seed its neighbours.
  const present = new Set(items.map((i) => i.id));
  const anchors = new Map(
    previous
      .filter((p) => present.has(p.id) && p.slot === undefined)
      .map((p) => [p.id, p]),
  );
  const ordered = [...items].sort(
    (a, b) =>
      Number(anchors.has(b.id)) - Number(anchors.has(a.id)) ||
      (a.id < b.id ? -1 : Number(a.id > b.id)),
  );
  const byId = new Map(ordered.map((item) => [item.id, item]));
  const children = new Map<string, Item[]>();
  const queue: Item[] = [];
  for (const item of ordered) {
    if (item.parent && item.parent !== item.id && byId.has(item.parent)) {
      const siblings = children.get(item.parent) ?? [];
      siblings.push(item);
      children.set(item.parent, siblings);
    } else {
      queue.push(item);
    }
  }

  // Place parents first. The second pass also gives cyclic or orphaned data a position.
  const pending: Item[] = [];
  const visited = new Set<string>();
  function visit(initial: Item[]) {
    for (let index = 0; index < initial.length; index++) {
      const item = initial[index];
      if (visited.has(item.id)) continue;
      visited.add(item.id);
      pending.push(item);
      for (const child of children.get(item.id) ?? []) initial.push(child);
    }
  }
  visit(queue);
  visit(ordered);

  const count = pending.length;
  const shortSide = Math.min(width, height);
  if (count === 1)
    return [
      { id: pending[0].id, x: width / 2, y: height / 2, r: shortSide * 0.34 },
    ];

  const fieldWidth = Math.min(width, height * 2.5);
  const fieldHeight = Math.min(height, width * 2.5);
  const insetX = (width - fieldWidth) / 2;
  const insetY = (height - fieldHeight) / 2;
  const radius =
    count <= 6
      ? shortSide * (0.24 - (count - 2) * 0.02)
      : Math.min(
          shortSide * 0.15,
          Math.sqrt((fieldWidth * fieldHeight) / count) * 0.33,
        );

  // Keep more than a fifth of each radius free for the rendered rings and motion.
  // A spatial hash bounds the collision work to nearby objects, even in a busy field.
  function pack(scale: number, attempt: number) {
    const placed = new Map<string, ObjectPosition>();
    const cells = new Map<string, ObjectPosition[]>();
    const cellSize = scale * 3.4;
    for (const item of pending) {
      const parent = item.parent ? placed.get(item.parent) : undefined;
      const r = parent ? Math.max(scale * 0.23, parent.r * childRatio) : scale;
      const margin = r * clearance;
      const phase = fraction(seedFor(item.id) / 4294967296 + attempt * 0.3473);
      const anchor = anchors.get(item.id);
      let best: ObjectPosition | undefined;
      let bestScore = -Infinity;
      const samples = count > 100 ? 64 : 128;
      // A larger radius on departure must not send a survivor across the field.
      // Prefer smaller bodies first, allowing nearby alternatives on dense resizes.
      const attempts = anchor && scale >= radius * 0.6 ? 1 : samples;
      for (let index = 0; index < attempts; index++) {
        let x =
          margin +
          fraction(phase + index * 0.754877666) * (fieldWidth - 2 * margin);
        let y =
          margin +
          fraction(phase * 1.47 + index * 0.569840291) *
            (fieldHeight - 2 * margin);
        if (anchor && index === 0) {
          x = Math.max(
            margin,
            Math.min(fieldWidth - margin, anchor.x - insetX),
          );
          y = Math.max(
            margin,
            Math.min(fieldHeight - margin, anchor.y - insetY),
          );
        } else if (parent && index < samples / 2) {
          const angle = phase * Math.PI * 2 + index * goldenAngle;
          const distance =
            (parent.r + r) * (clearance + 0.05 + index / samples);
          x = parent.x + Math.cos(angle) * distance;
          y = parent.y + Math.sin(angle) * distance;
        }

        const edge = Math.min(x, y, fieldWidth - x, fieldHeight - y);
        if (edge + 1e-8 < margin) continue;
        let separation = scale * (parent ? 0.3 : 0.55);
        const column = Math.floor(x / cellSize);
        const row = Math.floor(y / cellSize);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dy = -1; dy <= 1; dy++) {
            for (const other of cells.get(`${column + dx},${row + dy}`) ?? []) {
              separation = Math.min(
                separation,
                Math.hypot(x - other.x, y - other.y) -
                  clearance * (r + other.r),
              );
            }
          }
        }
        if (separation < 0) continue;

        const breathingRoom = Math.min(edge - margin, scale * 0.16);
        // Prefer the same spot over a slightly better packed field. Where an
        // expanding neighbour blocks it, choose the closest free location.
        const score = anchor
          ? -Math.hypot(x + insetX - anchor.x, y + insetY - anchor.y)
          : separation +
            breathingRoom -
            (parent ? Math.hypot(x - parent.x, y - parent.y) * 0.55 : 0);
        if (score <= bestScore) continue;
        best = { id: item.id, x, y, r };
        bestScore = score;
        if (anchor && index === 0) break;
      }
      if (!best) return undefined;
      placed.set(item.id, best);
      const cell = `${Math.floor(best.x / cellSize)},${Math.floor(best.y / cellSize)}`;
      const occupants = cells.get(cell) ?? [];
      occupants.push(best);
      cells.set(cell, occupants);
    }
    return [...placed.values()];
  }

  for (let scale = radius; scale > 0; scale *= 0.9) {
    for (let attempt = 0; attempt < (count <= 6 ? 5 : 1); attempt++) {
      const positions = pack(scale, attempt);
      if (!positions) continue;
      if (anchors.size)
        return positions.map((p) => ({
          ...p,
          x: p.x + insetX,
          y: p.y + insetY,
        }));
      let left = width;
      let right = 0;
      let top = height;
      let bottom = 0;
      for (const { x, y, r } of positions) {
        left = Math.min(left, x - r * clearance);
        right = Math.max(right, x + r * clearance);
        top = Math.min(top, y - r * clearance);
        bottom = Math.max(bottom, y + r * clearance);
      }
      return positions.map((position) => ({
        ...position,
        x: position.x + (width - left - right) / 2,
        y: position.y + (height - top - bottom) / 2,
      }));
    }
  }
  return [];
}

// The rail is separate from the active packing. Multiple columns keep
// long-lived sessions reachable without displacing the field on every report.
export function sessionLayout(
  items: Item[],
  quiet: Set<string>,
  width: number,
  height: number,
  previous: ObjectPosition[] = [],
) {
  const parked = items
    .filter((item) => quiet.has(item.id))
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!parked.length) return layout(items, width, height, previous);
  const maxRail = Math.min(width * 0.24, 240);
  if (width <= 0 || height <= 0) return [];
  // Quantized pitch keeps the grid fixed until it actually runs out of slots.
  let cell = Math.min(52, maxRail, height);
  while (Math.floor(height / cell) * Math.floor(maxRail / cell) < parked.length)
    cell *= 0.88;
  const rows = Math.floor(height / cell);
  const cols = Math.ceil(parked.length / rows);
  const rail = Math.min(maxRail, cell * cols + 16);
  const slots = new Map<string, number>();
  const used = new Set<number>();
  for (const { id, slot } of previous) {
    if (slot === undefined || slot >= rows * cols || !quiet.has(id)) continue;
    slots.set(id, slot);
    used.add(slot);
  }
  let next = 0;
  const active = layout(
    items.filter((item) => !quiet.has(item.id)),
    width - rail,
    height,
    previous,
  );
  return [
    ...active,
    ...parked.map(({ id }) => {
      while (used.has(next)) next++;
      const slot = slots.get(id) ?? next++;
      const row = slot % rows;
      // Fill from the centre outward, reserving holes for later arrivals.
      const offset =
        (row % 2 === 0 ? 1 : -1) * Math.ceil(row / 2) +
        (rows % 2 === 0 ? 0.5 : 0);
      return {
        id,
        slot,
        x:
          width -
          (Math.floor(slot / rows) + 0.5) * cell -
          (rail - cols * cell) / 2,
        y: height / 2 + offset * cell,
        r: cell * 0.35,
      };
    }),
  ];
}

export function hitDiameter(radius: number, parked: boolean) {
  return parked ? radius * 2.3 : Math.max(36, radius * 2.3);
}

export function resizePositions<T extends { x: number; y: number; r: number }>(
  points: Iterable<T>,
  sx: number,
  sy: number,
) {
  for (const p of points) {
    p.x *= sx;
    p.y *= sy;
    p.r *= Math.min(sx, sy);
  }
}
