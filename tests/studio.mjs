import test from "node:test";
import assert from "node:assert/strict";
import { initialScene, loadScene, snapshot } from "../web/studioScene.ts";
import { sessionSummary } from "../web/data.ts";
test("studio reproduces the same frame, parent links and account-free preview", () => {
  const scene = initialScene();
  const a = snapshot(scene, 0);
  assert.equal(a.sessions.filter((s) => !s.parentId).length, 2);
  assert.equal(a.now - a.sessions[0].started, 54000);
  assert.equal(a.sessions[2].parentId, a.sessions[0].session);
  assert.equal(a.now - a.sessions[2].started, 7200);
  assert.deepEqual(snapshot(loadScene(JSON.stringify(scene)), 0), a);
  scene.bodies[0].manual = true;
  scene.bodies[0].x = 25;
  assert.equal(snapshot(scene, 10).sessions[0].studioPosition.x, 0.25);
  assert.equal(a.sessions[0].studioPosition, undefined);
});
test("session fallback names exclude redundant roles and locations", () => {
  const data = snapshot(initialScene(), 0);
  for (const s of data.sessions) {
    const label = sessionSummary(
      { ...data, links: [] },
      { ...s, ticket: null, summary: null },
    );
    assert.equal(label, "Cerebro · main");
  }
});
