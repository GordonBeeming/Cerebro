import assert from "node:assert/strict";
import test from "node:test";
import { layout } from "../web/constellation.ts";

function sessions(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: `session-${index}`,
  }));
}

function assertClearance(positions, width, height) {
  for (const [index, position] of positions.entries()) {
    const { x, y, r } = position;
    assert.ok(r > 0);
    assert.ok(Math.min(x, y, width - x, height - y) >= r * 1.229);
    for (const other of positions.slice(0, index)) {
      assert.ok(Math.hypot(x - other.x, y - other.y) >= (r + other.r) * 1.229);
    }
  }
}

test("one session sits in the centre with room for its rings", () => {
  assert.deepEqual(layout([{ id: "one" }], 1000, 500), [
    { id: "one", x: 500, y: 250, r: 170 },
  ]);
  assert.deepEqual(layout([], 1000, 500), []);
  assert.deepEqual(layout([{ id: "one" }], 0, 500), []);
});

test("two to six sessions stay large and separated in landscape and portrait", () => {
  for (const [width, height] of [
    [1280, 640],
    [390, 750],
    [750, 390],
    [600, 600],
  ]) {
    for (let count = 2; count <= 6; count++) {
      const input = sessions(count);
      const positions = layout(input, width, height);
      assert.equal(positions.length, count);
      assertClearance(positions, width, height);
      assert.ok(
        positions.every(({ r }) => r >= Math.min(width, height) * 0.11),
      );
      assert.equal(
        new Set(positions.map(({ y }) => Math.round(y))).size,
        count,
      );
      assert.deepEqual(layout(input.reverse(), width, height), positions);
    }
  }
});

test("children have their own smaller position close to the parent", () => {
  const positions = layout(
    [{ id: "leaf", parent: "root" }, { id: "root" }, { id: "other" }],
    900,
    500,
  );
  const root = positions.find(({ id }) => id === "root");
  const leaf = positions.find(({ id }) => id === "leaf");
  assert.equal(leaf.r, root.r * 0.46);
  assert.ok(
    Math.hypot(root.x - leaf.x, root.y - leaf.y) < (root.r + leaf.r) * 1.6,
  );
  assertClearance(positions, 900, 500);
});

test("a busy field retains each session and its spacing", () => {
  const input = sessions(300);
  const positions = layout(input, 960, 540);
  assert.equal(new Set(positions.map(({ id }) => id)).size, input.length);
  assertClearance(positions, 960, 540);
});
test("adding a lexically earlier identity preserves established positions", () => {
  const roots = ["d", "h", "k", "m"].map((id) => ({
    id: JSON.stringify(["Codex", "Local", id]),
  }));
  const width = 1194,
    height = 542;
  const prior = layout(roots, width, height);
  const added = layout(
    [{ id: '["Codex","Local","a"]' }, ...roots],
    width,
    height,
    prior,
  );
  assertClearance(added, width, height);
  for (const { id, x, y } of prior) {
    const next = added.find((p) => p.id === id);
    assert.equal(x, next.x);
    assert.equal(y, next.y);
  }
  const removed = layout(roots, width, height, added);
  assertClearance(removed, width, height);
  for (const { id, x, y } of prior) {
    const next = removed.find((p) => p.id === id);
    assert.ok(Math.hypot(x - next.x, y - next.y) < 20);
  }
});

test("departures never dislodge survivors to make space for larger radii", () => {
  for (const count of [6, 10, 100]) {
    const input = sessions(count);
    const prior = layout(input, 1194, 542);
    const next = layout(input.slice(1), 1194, 542, prior);
    assertClearance(next, 1194, 542);
    const movement = next.map((p) => {
      const q = prior.find((x) => x.id === p.id);
      return Math.hypot(q.x - p.x, q.y - p.y);
    });
    assert.ok(Math.max(...movement) < 25, String(Math.max(...movement)));
  }
});

test("fresh groups centre independently and zero-to-one-to-two round trips stay bounded", () => {
  const initial = layout(sessions(5), 1194, 542);
  const fresh = [{ id: "x" }, { id: "y" }];
  assert.deepEqual(layout(fresh, 1194, 542, initial), layout(fresh, 1194, 542));
  const one = layout(fresh.slice(0, 1), 1194, 542, []);
  const pair = layout(fresh, 1194, 542, one);
  assertClearance(pair, 1194, 542);
  assert.deepEqual(layout(fresh.slice(0, 1), 1194, 542, pair), one);
  assert.deepEqual(layout([], 1194, 542, one), []);
  const child = layout(
    [{ id: "x" }, { id: "y", parent: "x" }],
    1194,
    542,
    pair,
  );
  assertClearance(child, 1194, 542);
  assert.ok(child[1].r < child[0].r);
  const promoted = layout(fresh, 1194, 542, child);
  assertClearance(promoted, 1194, 542);
  assert.equal(promoted[0].r, promoted[1].r);
});

test("resize preserves relative positions and animation state", async () => {
  const { resizePositions } = await import("../web/constellation.ts");
  const p = [{ x: 400, y: 300, r: 70, spin: 2 }];
  resizePositions(p, 0.5, 2);
  assert.deepEqual(p, [{ x: 200, y: 600, r: 35, spin: 2 }]);
});
