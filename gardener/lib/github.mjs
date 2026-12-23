import { execFileSync } from "node:child_process";

const PROTECTED_BRANCHES = new Set(["main", "master"]);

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

export function commitAndPushBranch({
  repoDir,
  branchName,
  commitMessage,
  filesToStage,
}) {
  if (PROTECTED_BRANCHES.has(branchName)) {
    throw new Error(`Refusing to push directly to protected branch '${branchName}'`);
  }

  runGit(["config", "user.name", "repo-gardener[bot]"], repoDir);
  runGit(["config", "user.email", "repo-gardener[bot]@users.noreply.github.com"], repoDir);
  runGit(["checkout", "-B", branchName], repoDir);

  for (const relPath of filesToStage) {
    runGit(["add", "--", relPath], repoDir);
  }

  const staged = runGit(["diff", "--cached", "--name-only"], repoDir);
  if (!staged) {
    return { pushed: false };
  }

  runGit(["commit", "-m", commitMessage], repoDir);
  // Never force-push to any branch
  runGit(["push", "origin", branchName], repoDir);
  return { pushed: true };
}

async function githubRequest(url, token, options = {}) {
  if (!token) {
    throw new Error("GH_TOKEN / GARDEN_TOKEN is required for GitHub API mutations.");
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
    throw new Error(`GitHub API ${res.status} for ${url}: ${body}`);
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
