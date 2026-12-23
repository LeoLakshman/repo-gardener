import test from "node:test";
import assert from "node:assert/strict";

import {
  advanceRotationState,
  appendRunLog,
  selectNextRepo,
} from "../lib/rotation.mjs";

const sampleConfig = {
  owner: "LeoLakshman",
  maxLogEntries: 200,
  repos: [
    { name: "repo-a", enabled: true, mode: "pr", allowFormatting: true },
    { name: "repo-disabled", enabled: false, mode: "pr", allowFormatting: true },
    { name: "repo-b", enabled: true, mode: "branch", allowFormatting: true },
    { name: "repo-c", enabled: true, mode: "pr", allowFormatting: false },
  ],
};

test("selectNextRepo rotates round-robin through enabled repos only", () => {
  const r0 = selectNextRepo(sampleConfig, { lastIndex: -1 });
  assert.equal(r0.repoConfig.name, "repo-a");
  assert.equal(r0.nextIndex, 0);
  assert.equal(r0.isExplicit, false);

  const r1 = selectNextRepo(sampleConfig, { lastIndex: 0 });
  assert.equal(r1.repoConfig.name, "repo-b");
  assert.equal(r1.nextIndex, 1);

  const r2 = selectNextRepo(sampleConfig, { lastIndex: 1 });
  assert.equal(r2.repoConfig.name, "repo-c");
  assert.equal(r2.nextIndex, 2);

  // Wraps back to index 0
  const r3 = selectNextRepo(sampleConfig, { lastIndex: 2 });
  assert.equal(r3.repoConfig.name, "repo-a");
  assert.equal(r3.nextIndex, 0);
});

test("selectNextRepo supports explicit enabled repo override and rejects disabled/missing", () => {
  const explicit = selectNextRepo(sampleConfig, { lastIndex: 1 }, "repo-c");
  assert.equal(explicit.repoConfig.name, "repo-c");
  assert.equal(explicit.isExplicit, true);

  assert.throws(() => selectNextRepo(sampleConfig, { lastIndex: 0 }, "repo-disabled"), /disabled/);
  assert.throws(() => selectNextRepo(sampleConfig, { lastIndex: 0 }, "nonexistent"), /not found/);
});

test("advanceRotationState updates index only for scheduled rotation and bounds history", () => {
  const s1 = advanceRotationState(
    { lastIndex: -1, totalRuns: 0, history: [] },
    {
      nextIndex: 0,
      repoName: "repo-a",
      runId: "run-1",
      status: "updated",
      timestamp: "2026-12-23T09:00:00Z",
      isExplicit: false,
    }
  );
  assert.equal(s1.lastIndex, 0);
  assert.equal(s1.totalRuns, 1);
  assert.equal(s1.lastRepo, "repo-a");
  assert.equal(s1.history.length, 1);

  const s2 = advanceRotationState(s1, {
    nextIndex: 3,
    repoName: "repo-c",
    runId: "run-2",
    status: "no-op",
    timestamp: "2026-12-23T09:05:00Z",
    isExplicit: true,
  });
  assert.equal(s2.lastIndex, 0);
  assert.equal(s2.totalRuns, 2);
  assert.equal(s2.history.length, 2);
});

test("appendRunLog enforces schema and bounds logs to maxEntries (200)", () => {
  const baseRecord = (i) => ({
    runId: `run-${i}`,
    timestamp: "2026-12-23T09:00:00Z",
    repo: "repo-a",
    status: "no-op",
    mode: "pr",
    branchOrPrUrl: "https://github.com/LeoLakshman/repo-a",
    summary: "Clean",
    filesChanged: [],
    checksRun: [],
    diffStats: { filesModified: 0, insertions: 0, deletions: 0 },
  });

  let logs = [];
  for (let i = 0; i < 210; i += 1) {
    logs = appendRunLog(logs, baseRecord(i), 200);
  }
  assert.equal(logs.length, 200);
  assert.equal(logs[0].runId, "run-10");
  assert.equal(logs[199].runId, "run-209");

  assert.throws(() => appendRunLog([], { runId: "bad" }), /missing required field/);
  assert.throws(
    () => appendRunLog([], { ...baseRecord(1), status: "invalid-status" }),
    /Invalid run status/
  );
});
