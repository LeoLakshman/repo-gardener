import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  Filter,
  GitPullRequest,
  RefreshCw,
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
  };
  const icons = {
    updated: <CheckCircle2 className="h-3.5 w-3.5" />,
    "no-op": <Clock className="h-3.5 w-3.5" />,
    failed: <XCircle className="h-3.5 w-3.5" />,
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

export default function App() {
  const [runs, setRuns] = useState([]);
  const [rotation, setRotation] = useState({ lastIndex: -1, lastRunAt: null, history: [] });
  const [config, setConfig] = useState({ owner: "LeoLakshman", repos: [] });
  const [dataSource, setDataSource] = useState("loading");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [repoFilter, setRepoFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("");
  const [expandedRunId, setExpandedRunId] = useState(null);

  async function loadAll({ preferRemote = false } = {}) {
    setLoading(true);
    setError("");
    try {
      const fetchOne = async (localPath, rawPath) => {
        if (preferRemote) {
          try {
            const remoteRes = await fetch(`${RAW_BASE}/${rawPath}`, { cache: "no-store" });
            if (remoteRes.ok) {
              return { data: await remoteRes.json(), source: "github-raw" };
            }
          } catch {
            // Fall through to bundled local snapshot
          }
        }
        return fetchJsonWithFallback(localPath, `${RAW_BASE}/${rawPath}`);
      };

      const [runsRes, rotRes, cfgRes] = await Promise.all([
        fetchOne("./data/runs.json", "logs/runs.json"),
        fetchOne("./data/rotation.json", "state/rotation.json"),
        fetchOne("./data/repos.json", "config/repos.json"),
      ]);

      setRuns(Array.isArray(runsRes.data) ? runsRes.data : []);
      setRotation(rotRes.data || {});
      setConfig(cfgRes.data || { owner: "LeoLakshman", repos: [] });
      setDataSource(runsRes.source);
    } catch (err) {
      setError(err.message || "Failed to load repo-gardener state.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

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
    const prsOpened = runs.filter((r) => r.status === "updated" && r.mode === "pr").length;
    const lastRun = orderedRuns[0] || null;
    const nextRepo = computeNextInRotation(config, rotation);
    return { totalRuns, reposMaintained, prsOpened, lastRun, nextRepo };
  }, [runs, orderedRuns, config, rotation]);

  const enabledRepos = (config?.repos || []).filter((r) => r.enabled !== false);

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
                Daily Automated Repository Hygiene · Owner:{" "}
                <span className="font-mono text-emerald-300">{config.owner || "LeoLakshman"}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs text-slate-300">
              Source: <strong className="text-emerald-300">{dataSource}</strong>
            </span>
            <button
              type="button"
              onClick={() => loadAll({ preferRemote: true })}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-emerald-500/50 hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Sync GitHub Raw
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
              <span>PRs Opened</span>
              <GitPullRequest className="h-4 w-4 text-violet-400" />
            </div>
            <p className="mt-2 text-2xl font-semibold text-white">{kpis.prsOpened}</p>
            <p className="mt-1 text-xs text-slate-500">Non-main branches only</p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Last Run Status</span>
              <Clock className="h-4 w-4 text-amber-400" />
            </div>
            <div className="mt-2">
              {kpis.lastRun ? (
                <StatusBadge status={kpis.lastRun.status} />
              ) : (
                <span className="text-sm font-medium text-slate-300">Awaiting first run</span>
              )}
            </div>
            <p className="mt-2 truncate text-xs text-slate-500">
              {kpis.lastRun ? kpis.lastRun.repo : "Schedule: Daily UTC"}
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
                  No hygiene runs recorded yet
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Trigger <code className="text-emerald-300">daily-garden.yml</code> in GitHub Actions or run{" "}
                  <code className="text-emerald-300">npm run garden</code> to populate the audit feed.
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
                        </div>
                        <p className="pl-6 text-xs text-slate-300">{run.summary}</p>
                        <p className="pl-6 font-mono text-[11px] text-slate-500">
                          {run.runId} · {new Date(run.timestamp).toLocaleString()}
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
                          <span className="text-slate-400">
                            Branch / PR Target:
                          </span>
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
                        mode: {r.mode} · formatting: {r.allowFormatting ? "on" : "off"} · metadata:{" "}
                        {r.syncMetadata ? "sync" : "skip"}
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
