#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

import {
  advanceRotationState,
  appendRunLog,
  loadJson,
  saveJson,
  selectNextRepo,
} from "../lib/rotation.mjs";
import { runSafeHygieneChecks } from "../lib/hygiene.mjs";
import {
  buildGardenBranchName,
  cloneRepoToTemp,
  commitAndPushBranch,
  createOrFindPullRequest,
  syncRepoMetadataIfConfigured,
} from "../lib/github.mjs";
import { syncDashboardData } from "./sync-dashboard-data.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..", "..");

export function parseCliArgs(argv) {
  const args = { repo: null, dryRun: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--dry-run") {
      args.dryRun = true;
    } else if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--repo" && argv[i + 1]) {
      args.repo = argv[i + 1];
      i += 1;
    } else if (token.startsWith("--repo=")) {
      args.repo = token.slice("--repo=".length);
    }
  }
  return args;
}

function buildPrBody({ runId, repoName, checksRun, filesChanged, diffStats }) {
  const checksList = checksRun
    .map((c) => `- **${c.name}** (\`${c.status}\`): ${c.details}`)
    .join("\n");
  const filesList = filesChanged.length > 0 ? filesChanged.map((f) => `- \`${f}\``).join("\n") : "- None";

  return [
    `## Automated Repository Hygiene (\`${runId}\`)`,
    "",
    `Routine \`repo-gardener\` maintenance pass for \`${repoName}\`. Only allowlisted Markdown/documentation hygiene checks were executed.`,
    "",
    "### Files Changed",
    filesList,
    "",
    "### Diff Summary",
    `- Files modified: ${diffStats.filesModified}`,
    `- Insertions: +${diffStats.insertions}`,
    `- Deletions: -${diffStats.deletions}`,
    "",
    "### Checks Executed",
    checksList,
  ].join("\n");
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  if (cli.help) {
    console.log("Usage: node gardener/scripts/maintain.mjs [--repo <name>] [--dry-run]");
    process.exit(0);
  }

  const configPath = path.join(ROOT_DIR, "config", "repos.json");
  const statePath = path.join(ROOT_DIR, "state", "rotation.json");
  const logsPath = path.join(ROOT_DIR, "logs", "runs.json");

  const config = loadJson(configPath);
  const state = loadJson(statePath);
  const existingLogs = loadJson(logsPath);

  const owner = config.owner || "LeoLakshman";
  const baseBranch = config.defaultBranch || "main";
  const maxLogEntries = Number(config.maxLogEntries || 200);
  const token = process.env.GH_TOKEN || process.env.GARDEN_TOKEN || "";

  const { repoConfig, nextIndex, isExplicit } = selectNextRepo(config, state, cli.repo);
  const repoName = repoConfig.name;
  const mode = repoConfig.mode === "branch" ? "branch" : "pr";
  const now = new Date();
  const timestamp = now.toISOString();
  const runId = `run-${timestamp.slice(0, 10).replace(/-/g, "")}-${crypto.randomBytes(3).toString("hex")}`;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "repo-gardener-"));
  const cloneDir = path.join(tempDir, repoName);

  let runRecord;

  try {
    cloneRepoToTemp(owner, repoName, token, cloneDir, baseBranch);

    const hygieneResult = runSafeHygieneChecks(cloneDir, repoConfig, { dryRun: cli.dryRun });
    const metaResult = await syncRepoMetadataIfConfigured({
      owner,
      repoName,
      repoConfig,
      token,
      dryRun: cli.dryRun,
    });

    const checksRun = [...hygieneResult.checksRun, metaResult.check];
    let status = "no-op";
    let branchOrPrUrl = `https://github.com/${owner}/${repoName}`;
    let summary = `Checked ${repoName}; repository already clean (no changes needed).`;

    if (cli.dryRun) {
      status = hygieneResult.hasChanges || metaResult.updated ? "updated" : "no-op";
      summary = `[DRY RUN] Inspected ${repoName}: ${hygieneResult.filesChanged.length} file(s) would change.`;
    } else if (hygieneResult.hasChanges || metaResult.updated) {
      status = "updated";
      if (hygieneResult.hasChanges) {
        if (!token) {
          throw new Error("GH_TOKEN / GARDEN_TOKEN is required to push hygiene branch.");
        }
        const branchName = buildGardenBranchName(repoName, now);
        const { pushed } = commitAndPushBranch({
          repoDir: cloneDir,
          branchName,
          commitMessage: `chore(hygiene): normalize markdown formatting (${runId})`,
          filesToStage: hygieneResult.filesChanged,
        });

        if (pushed) {
          if (mode === "pr") {
            branchOrPrUrl = await createOrFindPullRequest({
              owner,
              repoName,
              token,
              headBranch: branchName,
              baseBranch,
              title: `chore: automated repository hygiene (${timestamp.slice(0, 10)})`,
              body: buildPrBody({
                runId,
                repoName,
                checksRun,
                filesChanged: hygieneResult.filesChanged,
                diffStats: hygieneResult.diffStats,
              }),
            });
            summary = `Opened PR with formatting hygiene updates on ${hygieneResult.filesChanged.length} file(s).`;
          } else {
            branchOrPrUrl = `https://github.com/${owner}/${repoName}/tree/${branchName}`;
            summary = `Committed hygiene updates to branch ${branchName}.`;
          }
        }
      } else if (metaResult.updated) {
        summary = `Synced GitHub repository metadata (topics/description) for ${repoName}.`;
      }
    }

    runRecord = {
      runId,
      timestamp,
      repo: repoName,
      status,
      mode,
      branchOrPrUrl,
      summary,
      filesChanged: hygieneResult.filesChanged,
      checksRun,
      diffStats: hygieneResult.diffStats,
    };
  } catch (err) {
    runRecord = {
      runId,
      timestamp,
      repo: repoName,
      status: "failed",
      mode,
      branchOrPrUrl: `https://github.com/${owner}/${repoName}`,
      summary: `Maintenance run failed: ${err.message}`,
      filesChanged: [],
      checksRun: [
        {
          name: "maintenance_execution",
          status: "failed",
          details: err.message,
        },
      ],
      diffStats: {
        filesModified: 0,
        insertions: 0,
        deletions: 0,
      },
    };
    if (cli.dryRun) {
      console.error(JSON.stringify(runRecord, null, 2));
      process.exitCode = 1;
    }
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }

  if (cli.dryRun) {
    console.log(JSON.stringify({ dryRun: true, nextIndex, isExplicit, preview: runRecord }, null, 2));
    return;
  }

  const nextState = advanceRotationState(state, {
    nextIndex,
    repoName,
    runId,
    status: runRecord.status,
    timestamp,
    isExplicit,
  });
  const nextLogs = appendRunLog(existingLogs, runRecord, maxLogEntries);

  saveJson(statePath, nextState);
  saveJson(logsPath, nextLogs);
  syncDashboardData(ROOT_DIR);

  console.log(JSON.stringify(runRecord, null, 2));
  if (runRecord.status === "failed") {
    process.exitCode = 1;
  }
}

main();
