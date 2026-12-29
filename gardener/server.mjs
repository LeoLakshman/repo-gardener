#!/usr/bin/env node
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadJson } from "./lib/rotation.mjs";
import {
  DEFAULT_GIT_AUTHOR,
  GitHubApiError,
  listWorkflowRuns,
  triggerWorkflowDispatch,
  verifyGitHubTokenStatus,
} from "./lib/github.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const DIST_DIR = path.join(ROOT_DIR, "dashboard", "dist");
const PORT = Number(process.env.PORT || 3000);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function getTokenInfo() {
  const token = process.env.GARDEN_TOKEN || "";
  return {
    token,
    envName: token ? "GARDEN_TOKEN" : null,
  };
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

function readBodyJson(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) {
        reject(new Error("Request body too large"));
      }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON request body"));
      }
    });
    req.on("error", reject);
  });
}

async function fetchJsonWithLocalFallback(owner, relPath) {
  const rawUrl = `https://raw.githubusercontent.com/${owner}/repo-gardener/main/${relPath}?t=${Date.now()}`;
  try {
    const res = await fetch(rawUrl, { cache: "no-store" });
    if (res.ok) {
      return { data: await res.json(), source: "github-raw" };
    }
  } catch {
    // Fall back to local disk copy
  }
  return {
    data: loadJson(path.join(ROOT_DIR, relPath)),
    source: "local-disk",
  };
}

function serveStatic(reqPath, res) {
  const cleanPath = reqPath === "/" ? "/index.html" : reqPath.split("?")[0];
  const candidate = path.resolve(DIST_DIR, `.${cleanPath}`);
  if (!candidate.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  let target = candidate;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    target = path.join(DIST_DIR, "index.html");
  }
  if (!fs.existsSync(target)) {
    res.writeHead(404);
    res.end("Dashboard build not found. Run `npm run dashboard:build`.");
    return;
  }

  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=300",
  });
  fs.createReadStream(target).pipe(res);
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    const config = loadJson(path.join(ROOT_DIR, "config", "repos.json"));
    const owner = config.owner || "LeoLakshman";
    const { token, envName } = getTokenInfo();
    const authorEmail = config.gitAuthor?.email || DEFAULT_GIT_AUTHOR.email;

    try {
      if (req.method === "GET" && urlPath === "/api/health") {
        return sendJson(res, 200, {
          status: "ok",
          service: "repo-gardener-control",
          owner,
          hasToken: Boolean(token),
          tokenEnvName: envName,
          warning: token
            ? null
            : "GARDEN_TOKEN is missing; set GARDEN_TOKEN in environment variables to enable /api/dispatch.",
          gitAuthorEmail: authorEmail,
        });
      }

      if (req.method === "GET" && urlPath === "/api/token-check") {
        const result = await verifyGitHubTokenStatus({ owner, token });
        return sendJson(res, result.valid ? 200 : result.statusCode || 400, {
          ...result,
          tokenEnvName: envName,
          note: result.valid
            ? "GARDEN_TOKEN is active."
            : "GARDEN_TOKEN is missing or invalid; set GARDEN_TOKEN in environment variables.",
        });
      }

      if (req.method === "GET" && urlPath === "/api/state") {
        const [cfg, rot, runs, healthReportRes] = await Promise.all([
          fetchJsonWithLocalFallback(owner, "config/repos.json"),
          fetchJsonWithLocalFallback(owner, "state/rotation.json"),
          fetchJsonWithLocalFallback(owner, "logs/runs.json"),
          fetchJsonWithLocalFallback(owner, "state/health-report.json").catch(() => ({
            data: null,
            source: "none",
          })),
        ]);
        return sendJson(res, 200, {
          owner,
          hasToken: Boolean(token),
          tokenEnvName: envName,
          gitAuthorEmail: authorEmail,
          source: runs.source,
          config: cfg.data,
          rotation: rot.data,
          runs: Array.isArray(runs.data) ? runs.data : [],
          healthReport: healthReportRes.data,
        });
      }

      if (req.method === "GET" && urlPath === "/api/workflows") {
        try {
          if (token) {
            const runs = await listWorkflowRuns({ owner, token });
            return sendJson(res, 200, { runs, httpStatus: 200 });
          }
          const runsUrl = `https://api.github.com/repos/${owner}/repo-gardener/actions/workflows/daily-garden.yml/runs?per_page=8`;
          const publicRes = await fetch(runsUrl, {
            headers: { Accept: "application/vnd.github+json" },
          });
          if (!publicRes.ok) {
            return sendJson(res, publicRes.status, {
              runs: [],
              httpStatus: publicRes.status,
              error: `GitHub returned HTTP ${publicRes.status}`,
            });
          }
          const payload = await publicRes.json();
          const runs = (payload.workflow_runs || []).map((r) => ({
            id: r.id,
            status: r.status,
            conclusion: r.conclusion,
            event: r.event,
            htmlUrl: r.html_url,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
            displayTitle: r.display_title,
          }));
          return sendJson(res, 200, { runs, httpStatus: 200 });
        } catch (err) {
          return sendJson(res, err.statusCode || 502, {
            runs: [],
            httpStatus: err.statusCode || 502,
            error: err.details || err.message,
          });
        }
      }

      if (req.method === "POST" && urlPath === "/api/dispatch") {
        if (!token) {
          return sendJson(res, 400, {
            needsToken: true,
            httpStatus: 400,
            error:
              "GARDEN_TOKEN is not set in Render Environment Variables yet. Add GARDEN_TOKEN on Render (with Actions + Contents write scopes) so this button can launch GitHub Actions directly.",
          });
        }

        const body = await readBodyJson(req);
        const scope = ["next", "repo", "all"].includes(body.scope) ? body.scope : "next";
        const mode = ["config", "direct", "pr", "branch"].includes(body.mode) ? body.mode : "direct";
        const repoName = typeof body.repo === "string" ? body.repo.trim() : "";
        const dryRun = Boolean(body.dryRun);

        if (scope === "repo") {
          const valid = (config.repos || []).some((r) => r.name === repoName && r.enabled !== false);
          if (!valid) {
            return sendJson(res, 400, {
              httpStatus: 400,
              error: `Invalid or disabled repository '${repoName}'.`,
            });
          }
        }

        const dispatchedAt = new Date().toISOString();
        const dispatchResult = await triggerWorkflowDispatch({
          owner,
          repo: "repo-gardener",
          workflowFile: "daily-garden.yml",
          ref: "main",
          token,
          inputs: {
            scope,
            repo: scope === "repo" ? repoName : "",
            mode,
            dry_run: dryRun ? "true" : "false",
          },
        });

        // Wait briefly so GitHub registers the queued workflow run and return its run URL
        await new Promise((resolve) => setTimeout(resolve, 1500));
        let latestRun = null;
        try {
          const runs = await listWorkflowRuns({ owner, token, perPage: 3 });
          latestRun = runs.find((r) => r.event === "workflow_dispatch") || runs[0] || null;
        } catch {
          latestRun = null;
        }

        return sendJson(res, 202, {
          ok: true,
          httpStatus: dispatchResult.httpStatus,
          dispatchedAt,
          workflowUrl:
            latestRun?.htmlUrl ||
            `https://github.com/${owner}/repo-gardener/actions/workflows/daily-garden.yml`,
          workflowRun: latestRun,
          message:
            scope === "all"
              ? `HTTP ${dispatchResult.httpStatus}: Dispatched maintenance across all enabled repositories.`
              : scope === "repo"
                ? `HTTP ${dispatchResult.httpStatus}: Dispatched maintenance for ${repoName} (mode: ${mode}${dryRun ? ", dry-run" : ""}).`
                : `HTTP ${dispatchResult.httpStatus}: Dispatched maintenance for next repository in rotation (mode: ${mode}${dryRun ? ", dry-run" : ""}).`,
          ...dispatchResult,
        });
      }

      return serveStatic(urlPath, res);
    } catch (err) {
      const status = err instanceof GitHubApiError ? err.statusCode : 500;
      return sendJson(res, status, {
        httpStatus: status,
        error: err.details || err.message || "Internal server error",
      });
    }
  });
}

if (import.meta.url === new URL(process.argv[1], "file://").href) {
  const { token } = getTokenInfo();
  if (!token) {
    console.warn("[repo-gardener] WARNING: GARDEN_TOKEN is not set in environment variables.");
  }
  const server = createServer();
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`repo-gardener control dashboard listening on http://0.0.0.0:${PORT}`);
  });
}
