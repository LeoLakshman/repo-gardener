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
  DEFAULT_GIT_AUTHOR,
  buildGardenBranchName,
  cloneRepoToTemp,
  commitAndPushBranch,
  createOrFindPullRequest,
  pushDirectCommit,
  syncRepoMetadataIfConfigured,
} from "../lib/github.mjs";
import { syncDashboardData } from "./sync-dashboard-data.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..", "..");

const VALID_MODES = new Set(["direct", "pr", "branch"]);

export function parseCliArgs(argv) {
  const args = { repo: null, all: false, mode: null, dryRun: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--dry-run") {
      args.dryRun = true;
    } else if (token === "--all") {
      args.all = true;
    } else if (token === "--help" || token === "-h") {
      args.help = true;
    } else if (token === "--repo" && argv[i + 1]) {
      args.repo = argv[i + 1];
      i += 1;
    } else if (token.startsWith("--repo=")) {
      args.repo = token.slice("--repo=".length);
    } else if (token === "--mode" && argv[i + 1]) {
      args.mode = argv[i + 1];
      i += 1;
    } else if (token.startsWith("--mode=")) {
      args.mode = token.slice("--mode=".length);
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

async function processSingleRepo({
  owner,
  baseBranch,
  repoConfig,
  overrideMode,
  authorName,
  authorEmail,
  token,
  dryRun,
}) {
  const repoName = repoConfig.name;
  const resolvedMode =
    overrideMode && VALID_MODES.has(overrideMode)
      ? overrideMode
      : VALID_MODES.has(repoConfig.mode)
        ? repoConfig.mode
        : "direct";

  const now = new Date();
  const timestamp = now.toISOString();
  const runId = `run-${timestamp.slice(0, 10).replace(/-/g, "")}-${crypto.randomBytes(3).toString("hex")}`;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "repo-gardener-"));
  const cloneDir = path.join(tempDir, repoName);

  try {
    cloneRepoToTemp(owner, repoName, token, cloneDir, baseBranch);

    const hygieneResult = runSafeHygieneChecks(cloneDir, repoConfig, { dryRun, now });
    const metaResult = await syncRepoMetadataIfConfigured({
      owner,
      repoName,
      repoConfig,
      token,
      dryRun,
    });

    const checksRun = [...hygieneResult.checksRun, metaResult.check];
    let status = "no-op";
    let targetOutcome = "no_op";
    let branchOrPrUrl = `https://github.com/${owner}/${repoName}`;
    let summary = `Checked ${repoName}; repository already clean (no-op on ${baseBranch}).`;
    let countsForGraph = false;

    if (dryRun) {
      status = hygieneResult.hasChanges || metaResult.updated ? "updated" : "no-op";
      targetOutcome = hygieneResult.hasChanges ? `dry_run_${resolvedMode}` : "no_op";
      summary = `[DRY RUN] Inspected ${repoName} (${resolvedMode}): ${hygieneResult.filesChanged.length} file(s) would change.`;
    } else if (hygieneResult.hasChanges || metaResult.updated) {
      status = "updated";
      if (hygieneResult.hasChanges) {
        if (!token) {
          throw new Error("GH_TOKEN / GARDEN_TOKEN is required to push hygiene updates.");
        }

        if (resolvedMode === "direct") {
          const { pushed, commitSha } = pushDirectCommit({
            repoDir: cloneDir,
            baseBranch,
            commitMessage: `chore(hygiene): automated repo-gardener verification (${runId})`,
            filesToStage: hygieneResult.filesChanged,
            explicitAllowlist: repoConfig.allowlistedPaths || [],
            authorName,
            authorEmail,
          });
          if (pushed) {
            targetOutcome = "committed_to_main";
            countsForGraph = true;
            branchOrPrUrl = `https://github.com/${owner}/${repoName}/commit/${commitSha}`;
            summary = `Committed directly to ${baseBranch} (${commitSha}) as ${authorName} <${authorEmail}> across ${hygieneResult.filesChanged.length} file(s).`;
          }
        } else {
          const branchName = buildGardenBranchName(repoName, now);
          const { pushed } = commitAndPushBranch({
            repoDir: cloneDir,
            branchName,
            commitMessage: `chore(hygiene): normalize markdown formatting (${runId})`,
            filesToStage: hygieneResult.filesChanged,
            explicitAllowlist: repoConfig.allowlistedPaths || [],
            authorName,
            authorEmail,
          });

          if (pushed) {
            if (resolvedMode === "pr") {
              targetOutcome = "opened_pr";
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
              summary = `Opened PR on branch ${branchName} (unmerged; merge to ${baseBranch} for contribution graph credit).`;
            } else {
              targetOutcome = "pushed_branch";
              branchOrPrUrl = `https://github.com/${owner}/${repoName}/tree/${branchName}`;
              summary = `Committed hygiene updates to non-main branch ${branchName} (not merged into ${baseBranch}).`;
            }
          }
        }
      } else if (metaResult.updated) {
        targetOutcome = "metadata_synced";
        summary = `Synced GitHub repository metadata (topics/description) for ${repoName}.`;
      }
    }

    return {
      runId,
      timestamp,
      repo: repoName,
      status,
      mode: resolvedMode,
      targetOutcome,
      authorEmail,
      countsForGraph,
      branchOrPrUrl,
      summary,
      filesChanged: hygieneResult.filesChanged,
      checksRun,
      diffStats: hygieneResult.diffStats,
    };
  } catch (err) {
    return {
      runId,
      timestamp,
      repo: repoName,
      status: "failed",
      mode: resolvedMode,
      targetOutcome: "failed",
      authorEmail,
      countsForGraph: false,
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
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  if (cli.help) {
    console.log(
      "Usage: node gardener/scripts/maintain.mjs [--repo <name> | --all] [--mode direct|pr|branch] [--dry-run]"
    );
    process.exit(0);
  }

  const configPath = path.join(ROOT_DIR, "config", "repos.json");
  const statePath = path.join(ROOT_DIR, "state", "rotation.json");
  const logsPath = path.join(ROOT_DIR, "logs", "runs.json");

  const config = loadJson(configPath);
  let state = loadJson(statePath);
  let logs = loadJson(logsPath);

  const owner = config.owner || "LeoLakshman";
  const baseBranch = config.defaultBranch || "main";
  const maxLogEntries = Number(config.maxLogEntries || 200);
  const authorName = process.env.GARDEN_GIT_NAME || config.gitAuthor?.name || DEFAULT_GIT_AUTHOR.name;
  const authorEmail = process.env.GARDEN_GIT_EMAIL || config.gitAuthor?.email || DEFAULT_GIT_AUTHOR.email;
  const token = process.env.GH_TOKEN || process.env.GARDEN_TOKEN || "";

  let targets = [];
  if (cli.all) {
    const enabled = (config.repos || []).filter((r) => r.enabled !== false);
    targets = enabled.map((repoConfig, idx) => ({
      repoConfig,
      nextIndex: idx,
      isExplicit: true,
    }));
  } else {
    targets = [selectNextRepo(config, state, cli.repo)];
  }

  const records = [];
  for (const target of targets) {
    const runRecord = await processSingleRepo({
      owner,
      baseBranch,
      repoConfig: target.repoConfig,
      overrideMode: cli.mode,
      authorName,
      authorEmail,
      token,
      dryRun: cli.dryRun,
    });
    records.push(runRecord);

    if (!cli.dryRun) {
      state = advanceRotationState(state, {
        nextIndex: target.nextIndex,
        repoName: target.repoConfig.name,
        runId: runRecord.runId,
        status: runRecord.status,
        timestamp: runRecord.timestamp,
        isExplicit: target.isExplicit,
      });
      logs = appendRunLog(logs, runRecord, maxLogEntries);
    }
  }

  if (cli.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          scope: cli.all ? "all" : cli.repo ? "repo" : "next",
          author: `${authorName} <${authorEmail}>`,
          count: records.length,
          previews: records,
        },
        null,
        2
      )
    );
    if (records.some((r) => r.status === "failed")) {
      process.exitCode = 1;
    }
    return;
  }

  saveJson(statePath, state);
  saveJson(logsPath, logs);
  syncDashboardData(ROOT_DIR);

  console.log(JSON.stringify(cli.all ? records : records[0], null, 2));
  if (records.some((r) => r.status === "failed")) {
    process.exitCode = 1;
  }
}

main();
