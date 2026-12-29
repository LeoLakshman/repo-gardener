#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadJson, saveJson } from "../lib/rotation.mjs";
import { auditReadmeStructure } from "../lib/hygiene.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..", "..");

export function evaluateDailyActivityHealth(rootDir = ROOT_DIR, { force = false, now = new Date() } = {}) {
  const config = loadJson(path.join(rootDir, "config", "repos.json"));
  const rotation = loadJson(path.join(rootDir, "state", "rotation.json"));
  const runs = loadJson(path.join(rootDir, "logs", "runs.json"));
  const readmeText = fs.readFileSync(path.join(rootDir, "README.md"), "utf8");
  const reportPath = path.join(rootDir, "state", "health-report.json");

  const todayUtc = now.toISOString().slice(0, 10);
  const runsToday = (Array.isArray(runs) ? runs : []).filter((r) =>
    String(r.timestamp || "").startsWith(todayUtc)
  );
  const updatedToday = runsToday.filter((r) => r.status === "updated");
  const failedToday = runsToday.filter((r) => r.status === "failed");

  const readmeChecks = auditReadmeStructure(readmeText);
  const readmeWarnings = readmeChecks.filter((c) => c.status !== "passed").length;
  const enabledRepos = (config.repos || []).filter((r) => r.enabled !== false);

  let previousReport = null;
  if (fs.existsSync(reportPath)) {
    try {
      previousReport = loadJson(reportPath);
    } catch {
      previousReport = null;
    }
  }

  const dailyGardenerActiveToday = updatedToday.length > 0;
  const statusChanged =
    !previousReport ||
    previousReport.enabledReposCount !== enabledRepos.length ||
    previousReport.readmeWarnings !== readmeWarnings ||
    previousReport.dailyGardenerActiveToday !== dailyGardenerActiveToday;

  const shouldWrite = force || !dailyGardenerActiveToday || statusChanged;

  const nextReport = {
    checkedDateUtc: todayUtc,
    checkedAtUtc: now.toISOString(),
    fallbackTriggeredReason: force
      ? "manual_force_refresh"
      : !dailyGardenerActiveToday
        ? "daily_gardener_had_no_updated_run_today"
        : "health_metrics_changed",
    dailyGardenerActiveToday,
    runsTodayCount: runsToday.length,
    updatedTodayCount: updatedToday.length,
    failedTodayCount: failedToday.length,
    totalLoggedRuns: Array.isArray(runs) ? runs.length : 0,
    lastGardenerRepo: rotation?.lastRepo || null,
    enabledReposCount: enabledRepos.length,
    readmeWarnings,
    readmeChecks,
  };

  if (shouldWrite) {
    saveJson(reportPath, nextReport);
  }

  return { shouldWrite, report: nextReport };
}

if (import.meta.url === new URL(process.argv[1], "file://").href) {
  const force = process.argv.includes("--force");
  const result = evaluateDailyActivityHealth(ROOT_DIR, { force });
  console.log(JSON.stringify(result, null, 2));
}
