# Repo Gardener (`LeoLakshman`)

[![Live Progress Dashboard](https://img.shields.io/badge/Live%20Dashboard-Render%20Static%20Site-00b894?style=for-the-badge&logo=render&logoColor=white)](https://repo-gardener-dashboard.onrender.com)
[![GitHub Actions CI](https://img.shields.io/badge/GitHub%20Actions-CI%20%2B%20Daily%20Cron-2088FF?style=for-the-badge&logo=githubactions&logoColor=white)](https://github.com/LeoLakshman/repo-gardener/actions)

> **Live Public Dashboard:** [https://repo-gardener-dashboard.onrender.com](https://repo-gardener-dashboard.onrender.com) *(auto-rebuilds whenever `state/rotation.json` or `logs/runs.json` updates on `main`)*

Automated daily repository hygiene orchestrator across a rotating roster of `LeoLakshman` repositories, paired with a live **Vite + React + Tailwind** audit dashboard published as a Static Site on **Render**.

---

## Architecture

```text
GitHub Actions (.github/workflows/daily-garden.yml — Daily 09:00 UTC)
        │
        ▼
Gardener Worker (gardener/scripts/maintain.mjs)
  ├─ Reads config/repos.json & state/rotation.json (round-robin or --repo / --dry-run)
  ├─ Clones target repo into temporary directory with GH_TOKEN
  ├─ Executes allowlisted cosmetic/hygiene checks only:
  │    ├─ Normalizes trailing whitespace & single EOF newline on allowlisted Markdown files
  │    ├─ Audits README H1, links/badges, and standard section headings (never invents claims)
  │    └─ Optionally syncs GitHub topics & description via REST API when configured
  ├─ Safety guards: never force-pushes to main; blocks .github/workflows, .env, keys, lockfiles
  ├─ Opens Pull Request on chore/garden-YYYY-MM-DD-<repo> (or non-main branch)
  └─ Appends structured record to logs/runs.json (last 200) & updates state/rotation.json
        │
        ▼
Push to main triggers Render Static Site auto-deploy (dashboard/dist)
  └─ KPI cards, filterable modification feed, expandable diff/check details & GitHub Raw sync
```

---

## Monorepo Layout

```text
repo-gardener/
├── config/repos.json                 # Target LeoLakshman repo roster & per-repo options
├── state/rotation.json               # Deterministic rotation cursor & summary history
├── logs/runs.json                    # Append-only audit log (bounded to last 200 runs)
├── gardener/
│   ├── lib/
│   │   ├── rotation.mjs              # Rotation selector & bounded log appender
│   │   ├── hygiene.mjs               # Allowlisted Markdown normalization & README audit
│   │   └── github.mjs                # Temp clone, branch/PR creation, metadata sync
│   ├── scripts/
│   │   ├── maintain.mjs              # Main CLI worker (--repo, --dry-run)
│   │   └── sync-dashboard-data.mjs   # Syncs root JSON into dashboard/public/data/
│   └── tests/
│       ├── rotation.test.mjs         # Node test suite for rotation & log bounding
│       └── hygiene.test.mjs          # Node test suite for allowlist, Markdown & dry-run
├── dashboard/                        # Vite + React + Tailwind v4 progress dashboard
├── .github/workflows/
│   ├── daily-garden.yml              # Daily cron + manual dispatch GitHub Actions job
│   └── ci.yml                        # Script checks, unit tests, and dashboard build CI
├── package.json                      # Root scripts (garden, dry-run, test, dashboard:build, ci)
└── render.yaml                       # Render Static Site Blueprint (dashboard/dist)
```

---

## Setup Guide

### 1. Create the Fine-Grained `GARDEN_TOKEN`

Because GitHub's default `GITHUB_TOKEN` inside Actions is scoped only to `repo-gardener`, opening hygiene PRs across your other repositories requires a fine-grained Personal Access Token:

1. Open **GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
2. **Resource owner:** `LeoLakshman`.
3. **Repository access:** Select **Only select repositories** (pick the repositories listed in `config/repos.json`, or **All repositories** if preferred).
4. **Repository permissions:**
   - **Contents:** `Read and write` *(push hygiene branches)*
   - **Pull requests:** `Read and write` *(open hygiene PRs)*
   - **Administration:** `Read and write` *(only needed for repos with `"syncMetadata": true` to update topics/description; otherwise `Metadata: Read-only` suffices if `syncMetadata` is `false`)*
5. Save the token as a repository secret named **`GARDEN_TOKEN`** in **`LeoLakshman/repo-gardener` → Settings → Secrets and variables → Actions**.

### 2. Enable GitHub Actions & Render Auto-Deploy

1. Push `repo-gardener` to `https://github.com/LeoLakshman/repo-gardener` (`main`).
   - *Note:* Use SSH (`git@github.com:LeoLakshman/repo-gardener.git`) or a PAT with `workflow` scope when pushing `.github/workflows/*.yml`.
2. In **GitHub → Actions**, ensure workflows have read/write permissions if required, and trigger **Daily Repo Gardener → Run workflow** with `dry_run: true` for your first smoke test.
3. In **Render Dashboard → Blueprints** (or **New → Static Site**):
   - Connect `LeoLakshman/repo-gardener`.
   - Build Command: `cd dashboard && npm ci && npm run build`
   - Publish Directory: `dashboard/dist`
   - Auto-Deploy: `Yes` (every commit updating `state/rotation.json` and `logs/runs.json` rebuilds the static dashboard automatically).

---

## Local Commands & Verification

```bash
# 1. Install dashboard packages
npm run dashboard:install

# 2. Syntax check & unit tests (rotation + allowlisted hygiene)
npm run check
npm test

# 3. Run a read-only dry-run against a real public LeoLakshman repo
npm run dry-run -- --repo retail-demand-forecast-lakehouse

# 4. Build the static dashboard locally (outputs dashboard/dist/)
npm run dashboard:build

# 5. Preview the built dashboard locally
npm run dashboard:preview
```
