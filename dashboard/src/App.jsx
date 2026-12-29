import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  Filter,
  GitCommitHorizontal,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sprout,
  XCircle,
} from "lucide-react";

const RAW_BASE = "https://raw.githubusercontent.com/LeoLakshman/repo-gardener/main";

async function fetchJsonWithFallback(localUrl, rawUrl) {
  try {
    const res = await fetch(localUrl, { cache: "no-store" });
    if (res.ok) {
      return { data: await res.json(), source: "bundled" };
    }
  } catch {
    // Fallback below
  }

  const rawRes = await fetch(rawUrl, { cache: "no-store" });
  if (!rawRes.ok) {
    throw new Error(`Unable to fetch ${localUrl} or ${rawUrl}`);
  }
  return { data: await rawRes.json(), source: "github-raw" };
}

function StatusBadge({ status }) {
  const styles = {
    updated: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    "no-op": "bg-sky-500/15 text-sky-300 border-sky-500/30",
    failed: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    completed: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    success: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    failure: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    in_progress: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    queued: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  };
  const icons = {
    updated: <CheckCircle2 className="h-3.5 w-3.5" />,
    "no-op": <Clock className="h-3.5 w-3.5" />,
    failed: <XCircle className="h-3.5 w-3.5" />,
    failure: <XCircle className="h-3.5 w-3.5" />,
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
        styles[status] || "bg-slate-800 text-slate-300 border-slate-700"
      }`}
    >
      {icons[status]}
      {status}
    </span>
  );
}

function computeNextInRotation(config, rotation) {
  const enabled = (config?.repos || []).filter((r) => r.enabled !== false);
  if (enabled.length === 0) return "None";
  const lastIdx = Number.isInteger(rotation?.lastIndex) ? rotation.lastIndex : -1;
  const nextIdx = (lastIdx + 1 + enabled.length) % enabled.length;
  return enabled[nextIdx]?.name || "None";
}

function describeTargetOutcome(run) {
  if (!run) return "";
  if (run.targetOutcome === "committed_to_main" || (run.status === "updated" && run.mode === "direct")) {
    return "Committed directly to main";
  }
  if (run.targetOutcome === "opened_pr" || (run.status === "updated" && run.mode === "pr")) {
    return "Opened PR branch (unmerged — merge to main for contribution graph)";
  }
  if (run.targetOutcome === "pushed_branch" || (run.status === "updated" && run.mode === "branch")) {
    return "Pushed non-main branch (not on main yet)";
  }
  if (run.status === "no-op") {
    return "No-op (already clean)";
  }
  if (run.status === "failed") {
    return "Failed";
  }
  return run.mode;
}

export default function App() {
  const [runs, setRuns] = useState([]);
  const [rotation, setRotation] = useState({ lastIndex: -1, lastRunAt: null, history: [] });
  const [config, setConfig] = useState({ owner: "LeoLakshman", repos: [] });
  const [workflowRuns, setWorkflowRuns] = useState([]);
  const [hasServerToken, setHasServerToken] = useState(null);
  const [tokenEnvName, setTokenEnvName] = useState(null);
  const [tokenCheck, setTokenCheck] = useState(null);
  const [gitAuthorEmail, setGitAuthorEmail] = useState("70107094+LeoLakshman@users.noreply.github.com");
  const [dataSource, setDataSource] = useState("loading");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Instant trigger state
  const [scope, setScope] = useState("next");
  const [targetRepo, setTargetRepo] = useState("");
  const [runMode, setRunMode] = useState("direct");
  const [dryRun, setDryRun] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [dispatchBanner, setDispatchBanner] = useState(null);

  // Filters
  const [repoFilter, setRepoFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("");
  const [expandedRunId, setExpandedRunId] = useState(null);

  async function loadAll() {
    setLoading(true);
    setError("");
    try {
      let loadedFromServer = false;
      try {
        const stateRes = await fetch("/api/state", { cache: "no-store" });
        if (stateRes.ok) {
          const payload = await stateRes.json();
          setRuns(Array.isArray(payload.runs) ? payload.runs : []);
          setRotation(payload.rotation || {});
          setConfig(payload.config || { owner: "LeoLakshman", repos: [] });
          setHasServerToken(Boolean(payload.hasToken));
          setTokenEnvName(payload.tokenEnvName || null);
          if (payload.gitAuthorEmail) setGitAuthorEmail(payload.gitAuthorEmail);
          setDataSource(payload.source || "server");
          loadedFromServer = true;
        }
      } catch {
        // Fall through to bundled static assets
      }

      if (!loadedFromServer) {
        const [runsRes, rotRes, cfgRes] = await Promise.all([
          fetchJsonWithFallback("./data/runs.json", `${RAW_BASE}/logs/runs.json`),
          fetchJsonWithFallback("./data/rotation.json", `${RAW_BASE}/state/rotation.json`),
          fetchJsonWithFallback("./data/repos.json", `${RAW_BASE}/config/repos.json`),
        ]);
        setRuns(Array.isArray(runsRes.data) ? runsRes.data : []);
        setRotation(rotRes.data || {});
        setConfig(cfgRes.data || { owner: "LeoLakshman", repos: [] });
        setDataSource(runsRes.source);
      }

      try {
        const [wfRes, tkRes] = await Promise.all([
          fetch("/api/workflows", { cache: "no-store" }),
          fetch("/api/token-check", { cache: "no-store" }),
        ]);
        if (wfRes.ok) {
          const wfJson = await wfRes.json();
          setWorkflowRuns(Array.isArray(wfJson.runs) ? wfJson.runs : []);
        }
        const tkJson = await tkRes.json();
        setTokenCheck(tkJson);
      } catch {
        // Ignore if running standalone static build
      }
    } catch (err) {
      setError(err.message || "Failed to load repo-gardener state.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  const enabledRepos = useMemo(
    () => (config?.repos || []).filter((r) => r.enabled !== false),
    [config]
  );

  useEffect(() => {
    if (!targetRepo && enabledRepos.length > 0) {
      setTargetRepo(enabledRepos[0].name);
    }
  }, [enabledRepos, targetRepo]);

  // Poll workflow status while a GitHub Action is active
  const hasActiveWorkflow = workflowRuns.some((w) => w.status === "queued" || w.status === "in_progress");
  useEffect(() => {
    if (!hasActiveWorkflow) return undefined;
    const id = setInterval(() => {
      loadAll();
    }, 4500);
    return () => clearInterval(id);
  }, [hasActiveWorkflow]);

  async function handleStartMaintenance() {
    setDispatching(true);
    setDispatchBanner(null);
    try {
      const res = await fetch("/api/dispatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope,
          repo: scope === "repo" ? targetRepo : "",
          mode: runMode,
          dryRun,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setDispatchBanner({
          type: "error",
          httpStatus: data.httpStatus || res.status,
          message: `Dispatch failed (HTTP ${data.httpStatus || res.status}): ${data.error || "Unknown error"}`,
          workflowUrl: `https://github.com/${config.owner || "LeoLakshman"}/repo-gardener/actions/workflows/daily-garden.yml`,
        });
      } else {
        setDispatchBanner({
          type: "success",
          httpStatus: data.httpStatus || res.status,
          message: `${data.message} Polling GitHub Actions & logs automatically...`,
          workflowUrl: data.workflowUrl,
        });
        setTimeout(() => loadAll(), 2500);
      }
    } catch (err) {
      setDispatchBanner({
        type: "error",
        httpStatus: 0,
        message: `Network error contacting /api/dispatch: ${err.message}`,
        workflowUrl: `https://github.com/${config.owner || "LeoLakshman"}/repo-gardener/actions/workflows/daily-garden.yml`,
      });
    } finally {
      setDispatching(false);
    }
  }

  const orderedRuns = useMemo(() => [...runs].reverse(), [runs]);

  const filteredRuns = useMemo(() => {
    return orderedRuns.filter((run) => {
      if (repoFilter !== "all" && run.repo !== repoFilter) return false;
      if (statusFilter !== "all" && run.status !== statusFilter) return false;
      if (dateFilter && !(run.timestamp || "").startsWith(dateFilter)) return false;
      return true;
    });
  }, [orderedRuns, repoFilter, statusFilter, dateFilter]);

  const kpis = useMemo(() => {
    const totalRuns = runs.length;
    const reposMaintained = new Set(runs.map((r) => r.repo)).size;
    const directCommits = runs.filter((r) => r.status === "updated" && r.mode === "direct").length;
    const prsOpened = runs.filter((r) => r.status === "updated" && r.mode === "pr").length;
    const lastRun = orderedRuns[0] || null;
    const nextRepo = computeNextInRotation(config, rotation);
    return { totalRuns, reposMaintained, directCommits, prsOpened, lastRun, nextRepo };
  }, [runs, orderedRuns, config, rotation]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800/80 bg-slate-900/60 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
              <Sprout className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-white">
                Repo Gardener
              </h1>
              <p className="text-xs text-slate-400">
                Owner: <span className="font-mono text-emerald-300">{config.owner || "LeoLakshman"}</span> · Author:{" "}
                <span className="font-mono text-slate-300">{gitAuthorEmail}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs text-slate-300">
              Source: <strong className="text-emerald-300">{dataSource}</strong>
            </span>
            <button
              type="button"
              onClick={loadAll}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-500/50 hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh Live
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-6 py-6">
        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
            {error}
          </div>
        )}

        {/* Instant Maintenance Control Panel */}
        <section className="rounded-2xl border border-emerald-500/30 bg-gradient-to-br from-slate-900 via-slate-900 to-emerald-950/30 p-5 shadow-lg shadow-emerald-950/20">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="flex items-center gap-2 text-base font-semibold text-white">
                <Play className="h-4 w-4 text-emerald-400" />
                Instant Maintenance Launcher
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Direct commits push as verified author <span className="font-mono text-emerald-300">{gitAuthorEmail}</span> on <span className="font-mono text-slate-300">main</span>. Scheduled cron runs daily at 09:00 UTC (+ 14:30 UTC fallback health check).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {tokenCheck && (
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${
                    tokenCheck.valid
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                      : "border-rose-500/40 bg-rose-500/10 text-rose-200"
                  }`}
                >
                  {tokenCheck.valid ? (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  ) : (
                    <ShieldAlert className="h-3.5 w-3.5" />
                  )}
                  {tokenCheck.valid
                    ? `Token Verified (${tokenEnvName || "GARDEN_TOKEN"})`
                    : `Token Invalid (HTTP ${tokenCheck.statusCode}): ${tokenCheck.reason}`}
                </span>
              )}
              {hasServerToken && !tokenCheck && (
                <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300">
                  Runner Token Ready ({tokenEnvName})
                </span>
              )}
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div>
              <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400">
                Target Scope
              </label>
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                <option value="next">Next in Rotation ({kpis.nextRepo})</option>
                <option value="repo">Single Project</option>
                <option value="all">All Projects at Once ({enabledRepos.length})</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400">
                Repository
              </label>
              <select
                value={targetRepo}
                onChange={(e) => setTargetRepo(e.target.value)}
                disabled={scope !== "repo"}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 disabled:opacity-40 focus:border-emerald-500 focus:outline-none"
              >
                {enabledRepos.map((r) => (
                  <option key={r.name} value={r.name}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400">
                Apply Mode
              </label>
              <select
                value={runMode}
                onChange={(e) => setRunMode(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                <option value="direct">Direct Auto-Commit to main</option>
                <option value="pr">Open Pull Request</option>
                <option value="branch">Commit to Non-Main Branch</option>
              </select>
            </div>

            <div className="flex items-end pb-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={dryRun}
                  onChange={(e) => setDryRun(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
                />
                Dry Run Only (Preview)
              </label>
            </div>

            <div className="flex items-end">
              <button
                type="button"
                disabled={dispatching}
                onClick={handleStartMaintenance}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 shadow transition hover:bg-emerald-400 disabled:opacity-50"
              >
                <Play className={`h-3.5 w-3.5 ${dispatching ? "animate-pulse" : ""}`} />
                {dispatching
                  ? "Dispatching..."
                  : scope === "all"
                    ? `Maintain All ${enabledRepos.length} Repos`
                    : "Start Maintenance Now"}
              </button>
            </div>
          </div>

          {dispatchBanner && (
            <div
              className={`mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 text-xs ${
                dispatchBanner.type === "success"
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                  : "border-rose-500/40 bg-rose-500/10 text-rose-200"
              }`}
            >
              <div className="flex items-center gap-2">
                {dispatchBanner.type === "error" && <AlertTriangle className="h-4 w-4 shrink-0" />}
                <span>{dispatchBanner.message}</span>
              </div>
              <a
                href={dispatchBanner.workflowUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-medium underline"
              >
                Inspect GitHub Actions Run
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </div>
          )}

          {workflowRuns.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-3 text-xs text-slate-400">
              <span className="font-medium text-slate-300">Latest GitHub Actions Runs:</span>
              {workflowRuns.slice(0, 4).map((wf) => (
                <a
                  key={wf.id}
                  href={wf.htmlUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-950/70 px-2.5 py-1 text-[11px] hover:border-emerald-500/40"
                >
                  <StatusBadge status={wf.conclusion || wf.status} />
                  <span className="text-slate-300">{wf.event}</span>
                  <ExternalLink className="h-3 w-3 text-slate-500" />
                </a>
              ))}
            </div>
          )}
        </section>

        {/* KPI Cards */}
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Total Runs</span>
              <Activity className="h-4 w-4 text-emerald-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-white">{kpis.totalRuns}</p>
            <p className="mt-1 text-xs text-slate-500">Bounded log window: 200</p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Repos Maintained</span>
              <ShieldCheck className="h-4 w-4 text-sky-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-white">
              {kpis.reposMaintained} <span className="text-sm font-normal text-slate-400">/ {enabledRepos.length}</span>
            </p>
            <p className="mt-1 text-xs text-slate-500">Active enabled roster</p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Direct / PR Updates</span>
              <GitCommitHorizontal className="h-4 w-4 text-violet-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-white">
              {kpis.directCommits}{" "}
              <span className="text-xs font-normal text-slate-400">direct · {kpis.prsOpened} PR</span>
            </p>
            <p className="mt-1 text-xs text-slate-500">Automated commits & PRs</p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Last Run Outcome</span>
              <Clock className="h-4 w-4 text-amber-400" />
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {kpis.lastRun ? (
                <StatusBadge status={kpis.lastRun.status} />
              ) : (
                <span className="text-sm font-medium text-slate-300">Awaiting first run</span>
              )}
            </div>
            <p className="mt-2 truncate text-xs text-slate-400" title={describeTargetOutcome(kpis.lastRun)}>
              {kpis.lastRun ? `${kpis.lastRun.repo} · ${describeTargetOutcome(kpis.lastRun)}` : "Schedule: Daily 09:00 UTC"}
            </p>
          </div>

          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
            <div className="flex items-center justify-between text-xs text-emerald-300">
              <span>Next in Rotation</span>
              <Sprout className="h-4 w-4 text-emerald-400" />
            </div>
            <p className="mt-2 truncate font-mono text-sm font-semibold text-white" title={kpis.nextRepo}>
              {kpis.nextRepo}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Index {(rotation?.lastIndex ?? -1) + 1} of {enabledRepos.length}
            </p>
          </div>
        </section>

        {/* Filters */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
              <Filter className="h-4 w-4 text-emerald-400" />
              Filter Audit Feed
            </div>

            <select
              value={repoFilter}
              onChange={(e) => setRepoFilter(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
            >
              <option value="all">All Repositories ({enabledRepos.length})</option>
              {(config?.repos || []).map((r) => (
                <option key={r.name} value={r.name}>
                  {r.name}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
            >
              <option value="all">All Statuses</option>
              <option value="updated">updated</option>
              <option value="no-op">no-op</option>
              <option value="failed">failed</option>
            </select>

            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
            />

            {(repoFilter !== "all" || statusFilter !== "all" || dateFilter) && (
              <button
                type="button"
                onClick={() => {
                  setRepoFilter("all");
                  setStatusFilter("all");
                  setDateFilter("");
                }}
                className="text-xs text-emerald-300 hover:underline"
              >
                Reset filters
              </button>
            )}
          </div>
        </section>

        {/* Main Content Grid */}
        <section className="grid gap-6 lg:grid-cols-3">
          {/* Modification History Feed */}
          <div className="space-y-3 lg:col-span-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
              Modification History ({filteredRuns.length})
            </h2>

            {filteredRuns.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center">
                <Sprout className="mx-auto h-8 w-8 text-emerald-400/70" />
                <p className="mt-3 text-sm font-medium text-slate-200">
                  No hygiene runs match current filters
                </p>
              </div>
            ) : (
              filteredRuns.map((run) => {
                const isExpanded = expandedRunId === run.runId;
                return (
                  <div
                    key={run.runId}
                    className="rounded-xl border border-slate-800 bg-slate-900/70 transition hover:border-slate-700"
                  >
                    <button
                      type="button"
                      onClick={() => setExpandedRunId(isExpanded ? null : run.runId)}
                      className="flex w-full items-start justify-between gap-4 p-4 text-left"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {isExpanded ? (
                            <ChevronDown className="h-4 w-4 text-slate-400" />
                          ) : (
                            <ChevronRight className="h-4 w-4 text-slate-400" />
                          )}
                          <span className="font-mono text-sm font-semibold text-white">
                            {run.repo}
                          </span>
                          <StatusBadge status={run.status} />
                          <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                            {run.mode}
                          </span>
                          {run.countsForGraph && (
                            <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                              graph-verified author
                            </span>
                          )}
                        </div>
                        <p className="pl-6 text-xs text-slate-300">{run.summary}</p>
                        <p className="pl-6 font-mono text-[11px] text-slate-500">
                          {run.runId} · {new Date(run.timestamp).toLocaleString()} · {describeTargetOutcome(run)}
                        </p>
                      </div>

                      <div className="shrink-0 text-right font-mono text-xs text-slate-400">
                        <div>{run.diffStats?.filesModified ?? 0} files</div>
                        <div className="text-[11px]">
                          <span className="text-emerald-400">+{run.diffStats?.insertions ?? 0}</span>{" "}
                          <span className="text-rose-400">-{run.diffStats?.deletions ?? 0}</span>
                        </div>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="space-y-4 border-t border-slate-800 bg-slate-950/50 p-4 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-slate-400">Commit / PR Target:</span>
                          <a
                            href={run.branchOrPrUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-emerald-300 hover:underline"
                          >
                            {run.branchOrPrUrl}
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="text-slate-400">Commit Author Email:</span>
                          <span className="font-mono text-slate-200">
                            {run.authorEmail || "repo-gardener[bot]@users.noreply.github.com (legacy bot)"}
                          </span>
                        </div>

                        <div>
                          <div className="mb-1.5 flex items-center gap-1.5 font-medium text-slate-300">
                            <FileText className="h-3.5 w-3.5 text-sky-400" />
                            Files Changed ({run.filesChanged?.length ?? 0})
                          </div>
                          {run.filesChanged?.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {run.filesChanged.map((f) => (
                                <span
                                  key={f}
                                  className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-200"
                                >
                                  {f}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <p className="text-slate-500">No files modified.</p>
                          )}
                        </div>

                        <div>
                          <div className="mb-1.5 font-medium text-slate-300">
                            Checks Executed ({run.checksRun?.length ?? 0})
                          </div>
                          <div className="space-y-1.5">
                            {(run.checksRun || []).map((chk, idx) => (
                              <div
                                key={`${chk.name}-${idx}`}
                                className="flex items-start justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2"
                              >
                                <div>
                                  <span className="font-mono font-medium text-slate-200">
                                    {chk.name}
                                  </span>
                                  <p className="text-[11px] text-slate-400">{chk.details}</p>
                                </div>
                                <span className="shrink-0 rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-emerald-300">
                                  {chk.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Rotation Roster */}
          <div className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
              Rotation Roster ({enabledRepos.length})
            </h2>
            <div className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/70">
              {(config?.repos || []).map((r) => {
                const isNext = r.name === kpis.nextRepo;
                return (
                  <div key={r.name} className="flex items-center justify-between gap-2 p-3 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <a
                          href={`https://github.com/${config.owner}/${r.name}`}
                          target="_blank"
                          rel="noreferrer"
                          className="truncate font-mono font-medium text-slate-200 hover:text-emerald-300"
                        >
                          {r.name}
                        </a>
                        {isNext && (
                          <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                            NEXT
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        mode: {r.mode} · formatting: {r.allowFormatting ? "on" : "off"} · stamp:{" "}
                        {r.updateGardenStamp !== false ? "on" : "off"}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-medium ${
                        r.enabled !== false
                          ? "bg-emerald-500/10 text-emerald-300"
                          : "bg-slate-800 text-slate-500"
                      }`}
                    >
                      {r.enabled !== false ? "enabled" : "paused"}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
