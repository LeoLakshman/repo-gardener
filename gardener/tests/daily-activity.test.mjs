import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { evaluateDailyActivityHealth } from "../scripts/daily-activity-check.mjs";

function setupFixtureRepo({ runs, existingReport = null }) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "daily-health-test-"));
  fs.mkdirSync(path.join(tmpDir, "config"), { recursive: true });
  fs.mkdirSync(path.join(tmpDir, "state"), { recursive: true });
  fs.mkdirSync(path.join(tmpDir, "logs"), { recursive: true });

  fs.writeFileSync(
    path.join(tmpDir, "config", "repos.json"),
    JSON.stringify({ owner: "LeoLakshman", repos: [{ name: "r1", enabled: true }] }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(tmpDir, "state", "rotation.json"),
    JSON.stringify({ lastIndex: 0, lastRepo: "r1", totalRuns: runs.length }),
    "utf8"
  );
  fs.writeFileSync(path.join(tmpDir, "logs", "runs.json"), JSON.stringify(runs), "utf8");
  fs.writeFileSync(
    path.join(tmpDir, "README.md"),
    "# Repo Gardener\n\n## Architecture\n\nDocs.\n\n## Setup\n\nRun.\n",
    "utf8"
  );
  if (existingReport) {
    fs.writeFileSync(path.join(tmpDir, "state", "health-report.json"), JSON.stringify(existingReport), "utf8");
  }
  return tmpDir;
}

test("evaluateDailyActivityHealth writes fallback report when daily-garden missed today", () => {
  const fixedNow = new Date("2026-12-29T14:30:00.000Z");
  const dir = setupFixtureRepo({
    runs: [{ runId: "old", timestamp: "2026-12-28T09:00:00Z", repo: "r1", status: "updated" }],
  });
  try {
    const res = evaluateDailyActivityHealth(dir, { now: fixedNow });
    assert.equal(res.shouldWrite, true);
    assert.equal(res.report.dailyGardenerActiveToday, false);
    assert.equal(res.report.fallbackTriggeredReason, "daily_gardener_had_no_updated_run_today");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("evaluateDailyActivityHealth skips writing when daily-garden succeeded today and metrics match", () => {
  const fixedNow = new Date("2026-12-29T14:30:00.000Z");
  const dir = setupFixtureRepo({
    runs: [{ runId: "today", timestamp: "2026-12-29T09:00:00Z", repo: "r1", status: "updated" }],
    existingReport: {
      enabledReposCount: 1,
      readmeWarnings: 0,
      dailyGardenerActiveToday: true,
    },
  });
  try {
    const res = evaluateDailyActivityHealth(dir, { now: fixedNow });
    assert.equal(res.shouldWrite, false);
    assert.equal(res.report.dailyGardenerActiveToday, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
