import fs from "node:fs";
import path from "node:path";

/**
 * Read and parse a UTF-8 JSON file.
 */
export function loadJson(filePath) {
  const raw = fs.readFileSync(filePath, "utf8");
  return JSON.parse(raw);
}

/**
 * Write a value as formatted UTF-8 JSON with trailing newline.
 */
export function saveJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

/**
 * Select the next enabled repository from config using round-robin rotation,
 * or resolve an explicit repository override via --repo.
 */
export function selectNextRepo(config, state, explicitRepoName = null) {
  const repos = Array.isArray(config?.repos) ? config.repos : [];
  if (repos.length === 0) {
    throw new Error("No repositories configured in config/repos.json");
  }

  if (explicitRepoName) {
    const idx = repos.findIndex((r) => r.name === explicitRepoName);
    if (idx === -1) {
      throw new Error(`Repository '${explicitRepoName}' was not found in config/repos.json`);
    }
    if (repos[idx].enabled === false) {
      throw new Error(`Repository '${explicitRepoName}' is disabled in config/repos.json`);
    }
    return {
      repoConfig: repos[idx],
      nextIndex: idx,
      isExplicit: true,
    };
  }

  const enabledRepos = repos.filter((r) => r.enabled !== false);
  if (enabledRepos.length === 0) {
    throw new Error("No enabled repositories found in config/repos.json");
  }

  const lastIndex = Number.isInteger(state?.lastIndex) ? state.lastIndex : -1;
  const nextIndex = (lastIndex + 1 + enabledRepos.length) % enabledRepos.length;

  return {
    repoConfig: enabledRepos[nextIndex],
    nextIndex,
    isExplicit: false,
  };
}

/**
 * Compute updated rotation state without mutating the input object.
 */
export function advanceRotationState(
  state,
  { nextIndex, repoName, runId, status, timestamp, isExplicit = false, maxHistory = 50 }
) {
  const prevHistory = Array.isArray(state?.history) ? state.history : [];
  const nextHistory = [
    ...prevHistory,
    { runId, timestamp, repo: repoName, status },
  ].slice(-maxHistory);

  return {
    lastIndex: isExplicit ? (state?.lastIndex ?? -1) : nextIndex,
    lastRunAt: timestamp,
    lastRepo: repoName,
    totalRuns: Number(state?.totalRuns ?? 0) + 1,
    history: nextHistory,
  };
}

/**
 * Append a structured run record to logs/runs.json, preserving the most recent `maxEntries`.
 */
export function appendRunLog(existingRuns, runRecord, maxEntries = 200) {
  const requiredFields = [
    "runId",
    "timestamp",
    "repo",
    "status",
    "mode",
    "branchOrPrUrl",
    "summary",
    "filesChanged",
    "checksRun",
    "diffStats",
  ];

  for (const field of requiredFields) {
    if (!(field in runRecord)) {
      throw new Error(`Run log record missing required field '${field}'`);
    }
  }

  const validStatuses = new Set(["updated", "no-op", "failed"]);
  if (!validStatuses.has(runRecord.status)) {
    throw new Error(`Invalid run status '${runRecord.status}'`);
  }

  const list = Array.isArray(existingRuns) ? existingRuns : [];
  const boundedLimit = Math.max(1, Number(maxEntries) || 200);
  return [...list, runRecord].slice(-boundedLimit);
}
