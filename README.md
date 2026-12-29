# Repo Gardener (`LeoLakshman`)

[![Live Control Console](https://img.shields.io/badge/Live%20Console-Render%20Web%20Service-00b894?style=for-the-badge&logo=render&logoColor=white)](https://repo-gardener-app.onrender.com)
[![GitHub Actions CI](https://img.shields.io/badge/GitHub%20Actions-CI%20%2B%20Daily%20Cron-2088FF?style=for-the-badge&logo=githubactions&logoColor=white)](https://github.com/LeoLakshman/repo-gardener/actions)

> **Live Control Console:** [https://repo-gardener-app.onrender.com](https://repo-gardener-app.onrender.com)
> *(Includes one-click immediate launch for single repo, next-in-rotation, or all 12 repositories + live audit history)*

Autonomous daily repository hygiene orchestrator across `LeoLakshman` repositories with an **Instant Maintenance Launcher** UI on Render and unattended daily commits via GitHub Actions.

---

## Capabilities

- **One-Click Instant Maintenance (`Start Maintenance Now`):** Launch from the web UI immediately for:
  - **Next in Rotation** (1 repository)
  - **Single Project** (pick any repository)
  - **All Projects at Once** (`--all` batch pass across all 12 enabled repositories)
- **Daily Autonomous Tweaks Without Manual Approval & Verified Author Attribution:**
  - Scheduled GitHub Action runs daily at **09:00 UTC** using `mode: "direct"` (non-force fast-forward commit to `main`) with verified commit author `LeoLakshman <70107094+LeoLakshman@users.noreply.github.com>`.
  - Native fallback health workflow ([daily-activity-check.yml](file:///Users/leo/Desktop/Resume%20projects%20/repo-gardener/.github/workflows/daily-activity-check.yml)) runs at **14:30 UTC** using built-in `GITHUB_TOKEN` and updates `state/health-report.json` **only when needed** (e.g., if `daily-garden.yml` missed a run or metrics drifted — avoiding empty commit spam).
  - Safe, allowlisted checks only: Markdown whitespace/EOF normalization, README structure/link checks, optional GitHub topics/description sync, and a factual bounded verification stamp (`<!-- repo-gardener:start --> ... <!-- repo-gardener:end -->`) in `README.md`.
  - Never force-pushes and strictly blocks `.github/workflows/**`, `.env*`, keys, secrets, lockfiles, and source code.
  - Any repository can be switched back to `"mode": "pr"` or `"mode": "branch"` anytime in `config/repos.json` or from the UI selector.

---

## Architecture

```text
Render Web Service (gardener/server.mjs → dashboard/dist + /api/*)
  └─ Click "Start Maintenance Now" (Next | Single Repo | All 12 Repos)
        │  POST /api/dispatch (uses GARDEN_TOKEN)
        ▼
GitHub Actions (.github/workflows/daily-garden.yml — Daily 09:00 UTC + workflow_dispatch)
        │
        ▼
Gardener Worker (gardener/scripts/maintain.mjs)
  ├─ Applies safe Markdown hygiene + factual verification stamp (+ optional metadata sync)
  ├─ Pushes direct commit (mode: "direct") or opens PR (mode: "pr") on each target repo
  └─ Commits updated state/rotation.json & logs/runs.json back to repo-gardener/main
```

---

## Setup Guide (Required Secrets)

1. **Create a Fine-Grained Personal Access Token (`GARDEN_TOKEN`):**
   - Go to **GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens**.
   - Resource owner: `LeoLakshman` (select all target repos + `repo-gardener`).
   - Permissions:
     - **Actions:** `Read and write` *(allows the Render UI button to dispatch `daily-garden.yml`)*
     - **Contents:** `Read and write` *(allows committing hygiene updates & updating `logs/runs.json`)*
     - **Pull requests:** `Read and write` *(when using `pr` mode)*
     - **Administration:** `Read and write` *(only needed where `"syncMetadata": true`)*
2. **Add `GARDEN_TOKEN` to Both:**
   - **GitHub Secret:** `LeoLakshman/repo-gardener` → **Settings → Secrets and variables → Actions → `GARDEN_TOKEN`** (enables automated daily runs).
   - **Render Environment Variable:** `repo-gardener-app` → **Environment → `GARDEN_TOKEN`** (enables clicking **Start Maintenance Now** directly from the live Render UI).

---

## Local Quickstart

```bash
npm run dashboard:install
npm run check
npm test

# Dry-run single repo or all repos at once (no commits made)
npm run dry-run -- --repo retail-demand-forecast-lakehouse
npm run dry-run:all

# Build & run local control console (http://127.0.0.1:3000)
npm run dashboard:build
npm start
```
