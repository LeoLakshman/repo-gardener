import { execFileSync } from "node:child_process";
import { isAllowlistedPath } from "./hygiene.mjs";

const PROTECTED_BRANCHES = new Set(["main", "master"]);

export const DEFAULT_GIT_AUTHOR = {
  name: "LeoLakshman",
  email: "70107094+LeoLakshman@users.noreply.github.com",
};

export class GitHubApiError extends Error {
  constructor(statusCode, url, body) {
    let parsedMessage = body;
    try {
      const parsed = JSON.parse(body);
      if (parsed?.message) {
        parsedMessage = parsed.message;
      }
    } catch {
      // Keep raw body text
    }
    super(`GitHub API HTTP ${statusCode} for ${url}: ${parsedMessage}`);
    this.name = "GitHubApiError";
    this.statusCode = statusCode;
    this.url = url;
    this.details = parsedMessage;
  }
}

function runGit(args, cwd) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

export function buildGardenBranchName(repoName, date = new Date()) {
  const yyyyMmDd = date.toISOString().slice(0, 10);
  const safeRepo = repoName.toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
  return `chore/garden-${yyyyMmDd}-${safeRepo}`;
}

export function cloneRepoToTemp(owner, repoName, token, targetDir, baseBranch = "main") {
  const authUrl = token
    ? `https://x-access-token:${token}@github.com/${owner}/${repoName}.git`
    : `https://github.com/${owner}/${repoName}.git`;

  try {
    runGit(["clone", "--depth", "1", "--branch", baseBranch, authUrl, targetDir]);
  } catch (err) {
    const safeMsg = String(err.stderr || err.message || err).replaceAll(token || "__NO_TOKEN__", "***");
    throw new Error(`Failed to clone ${owner}/${repoName}: ${safeMsg}`);
  }
}

function stageVerifiedFiles(repoDir, filesToStage, explicitAllowlist = []) {
  for (const relPath of filesToStage) {
    if (!isAllowlistedPath(relPath, explicitAllowlist)) {
      throw new Error(`Refusing to stage non-allowlisted path '${relPath}'`);
    }
    runGit(["add", "--", relPath], repoDir);
  }
  return runGit(["diff", "--cached", "--name-only"], repoDir);
}

export function commitAndPushBranch({
  repoDir,
  branchName,
  commitMessage,
  filesToStage,
  explicitAllowlist = [],
  authorName = DEFAULT_GIT_AUTHOR.name,
  authorEmail = DEFAULT_GIT_AUTHOR.email,
}) {
  if (PROTECTED_BRANCHES.has(branchName)) {
    throw new Error(`Refusing to use commitAndPushBranch on protected branch '${branchName}'`);
  }

  runGit(["config", "user.name", authorName], repoDir);
  runGit(["config", "user.email", authorEmail], repoDir);
  runGit(["checkout", "-B", branchName], repoDir);

  const staged = stageVerifiedFiles(repoDir, filesToStage, explicitAllowlist);
  if (!staged) {
    return { pushed: false };
  }

  runGit(["commit", "-m", commitMessage], repoDir);
  // Never force-push
  runGit(["push", "origin", branchName], repoDir);
  return { pushed: true };
}

/**
 * Commit and fast-forward push allowlisted hygiene changes directly to `baseBranch`
 * when configured for unattended direct mode ("mode": "direct"). Never force-pushes.
 */
export function pushDirectCommit({
  repoDir,
  baseBranch = "main",
  commitMessage,
  filesToStage,
  explicitAllowlist = [],
  authorName = DEFAULT_GIT_AUTHOR.name,
  authorEmail = DEFAULT_GIT_AUTHOR.email,
}) {
  runGit(["config", "user.name", authorName], repoDir);
  runGit(["config", "user.email", authorEmail], repoDir);

  const staged = stageVerifiedFiles(repoDir, filesToStage, explicitAllowlist);
  if (!staged) {
    return { pushed: false, commitSha: null };
  }

  runGit(["commit", "-m", commitMessage], repoDir);
  try {
    runGit(["push", "origin", `HEAD:${baseBranch}`], repoDir);
  } catch {
    // Rebase once on fast-forward conflict, never force-push
    runGit(["pull", "--rebase", "origin", baseBranch], repoDir);
    runGit(["push", "origin", `HEAD:${baseBranch}`], repoDir);
  }
  const commitSha = runGit(["rev-parse", "--short", "HEAD"], repoDir);
  return { pushed: true, commitSha };
}

export async function githubRequest(url, token, options = {}) {
  if (!token) {
    throw new GitHubApiError(401, url, "GH_TOKEN / GARDEN_TOKEN is required for GitHub API calls.");
  }

  const res = await fetch(url, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new GitHubApiError(res.status, url, body);
  }
  if (res.status === 204) {
    return { httpStatus: 204 };
  }
  return res.json();
}

export async function syncRepoMetadataIfConfigured({ owner, repoName, repoConfig, token, dryRun = false }) {
  if (!repoConfig?.syncMetadata) {
    return {
      check: {
        name: "github_metadata_sync",
        status: "skipped",
        details: "Metadata sync not enabled for this repository.",
      },
      updated: false,
    };
  }

  if (!token) {
    return {
      check: {
        name: "github_metadata_sync",
        status: "skipped",
        details: "No GH_TOKEN/GARDEN_TOKEN set; skipped GitHub REST API metadata check.",
      },
      updated: false,
    };
  }

  const repoApiUrl = `https://api.github.com/repos/${owner}/${repoName}`;
  const current = await githubRequest(repoApiUrl, token, { method: "GET" });

  let metadataUpdated = false;
  const actions = [];

  if (Array.isArray(repoConfig.topics) && repoConfig.topics.length > 0) {
    const currentSet = new Set(current.topics || []);
    const desiredTopics = repoConfig.topics.map((t) => t.toLowerCase());
    const drift =
      desiredTopics.length !== currentSet.size ||
      desiredTopics.some((t) => !currentSet.has(t));

    if (drift) {
      if (dryRun) {
        actions.push(`would sync ${desiredTopics.length} topics`);
      } else {
        await githubRequest(`${repoApiUrl}/topics`, token, {
          method: "PUT",
          body: JSON.stringify({ names: desiredTopics }),
        });
        actions.push(`synced ${desiredTopics.length} topics`);
        metadataUpdated = true;
      }
    }
  }

  if (repoConfig.description && current.description !== repoConfig.description) {
    if (dryRun) {
      actions.push("would update repository description");
    } else {
      await githubRequest(repoApiUrl, token, {
        method: "PATCH",
        body: JSON.stringify({ description: repoConfig.description }),
      });
      actions.push("updated repository description");
      metadataUpdated = true;
    }
  }

  return {
    check: {
      name: "github_metadata_sync",
      status: actions.length > 0 ? (dryRun ? "needs_cleanup" : "fixed") : "passed",
      details:
        actions.length > 0
          ? `Metadata: ${actions.join(", ")}.`
          : "GitHub topics and description match config.",
    },
    updated: metadataUpdated,
  };
}

export async function createOrFindPullRequest({
  owner,
  repoName,
  token,
  headBranch,
  baseBranch = "main",
  title,
  body,
}) {
  const pullsUrl = `https://api.github.com/repos/${owner}/${repoName}/pulls`;
  const existing = await githubRequest(
    `${pullsUrl}?state=open&head=${encodeURIComponent(`${owner}:${headBranch}`)}`,
    token,
    { method: "GET" }
  );

  if (Array.isArray(existing) && existing.length > 0) {
    return existing[0].html_url;
  }

  const created = await githubRequest(pullsUrl, token, {
    method: "POST",
    body: JSON.stringify({
      title,
      head: headBranch,
      base: baseBranch,
      body,
    }),
  });
  return created.html_url;
}

export async function triggerWorkflowDispatch({
  owner,
  repo = "repo-gardener",
  workflowFile = "daily-garden.yml",
  ref = "main",
  inputs = {},
  token,
}) {
  const url = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${workflowFile}/dispatches`;
  await githubRequest(url, token, {
    method: "POST",
    body: JSON.stringify({ ref, inputs }),
  });
  return { dispatched: true, httpStatus: 204, workflow: workflowFile, ref, inputs };
}

export async function listWorkflowRuns({
  owner,
  repo = "repo-gardener",
  workflowFile = "daily-garden.yml",
  token,
  perPage = 8,
}) {
  const url = `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${workflowFile}/runs?per_page=${perPage}`;
  const data = await githubRequest(url, token, { method: "GET" });
  return (data.workflow_runs || []).map((r) => ({
    id: r.id,
    status: r.status,
    conclusion: r.conclusion,
    event: r.event,
    htmlUrl: r.html_url,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    displayTitle: r.display_title,
  }));
}

export async function verifyGitHubTokenStatus({ owner, repo = "repo-gardener", token }) {
  if (!token) {
    return { valid: false, statusCode: 401, reason: "Missing token" };
  }
  try {
    const repoInfo = await githubRequest(
      `https://api.github.com/repos/${owner}/${repo}`,
      token,
      { method: "GET" }
    );
    return {
      valid: true,
      statusCode: 200,
      permissions: repoInfo.permissions || {},
    };
  } catch (err) {
    return {
      valid: false,
      statusCode: err.statusCode || 500,
      reason: err.details || err.message,
    };
  }
}
