import test from "node:test";
import assert from "node:assert/strict";

import { createServer } from "../server.mjs";

test("control server exposes /api/health and guards /api/dispatch without token", async () => {
  const prevGarden = process.env.GARDEN_TOKEN;
  const prevGh = process.env.GH_TOKEN;
  delete process.env.GARDEN_TOKEN;
  delete process.env.GH_TOKEN;

  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, "ok");
    assert.equal(health.hasToken, false);

    const dispatchRes = await fetch(`${baseUrl}/api/dispatch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope: "all", mode: "direct" }),
    });
    assert.equal(dispatchRes.status, 400);
    const dispatchBody = await dispatchRes.json();
    assert.equal(dispatchBody.needsToken, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    if (prevGarden !== undefined) process.env.GARDEN_TOKEN = prevGarden;
    if (prevGh !== undefined) process.env.GH_TOKEN = prevGh;
  }
});
