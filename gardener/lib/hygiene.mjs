import fs from "node:fs";
import path from "node:path";

const PROTECTED_PATTERNS = [
  /^\.git(\/|$)/i,
  /^\.github\/workflows(\/|$)/i,
  /(^|\/)\.env(\.|$)/i,
  /(secret|token|credential|private[_-]?key)/i,
  /\.(pem|key|p12|pfx)$/i,
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/i,
];

const STAMP_START = "<!-- repo-gardener:start -->";
const STAMP_END = "<!-- repo-gardener:end -->";

/**
 * Determine whether a repository-relative path is safe for automated cosmetic hygiene.
 * Workflows, secrets, env files, lockfiles, and non-Markdown code files are rejected
 * unless explicitly present in `explicitAllowlist` (still never matching secrets/.git).
 */
export function isAllowlistedPath(relPath, explicitAllowlist = []) {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\.\//, "");

  if (PROTECTED_PATTERNS.some((re) => re.test(normalized))) {
    return false;
  }

  if (Array.isArray(explicitAllowlist) && explicitAllowlist.includes(normalized)) {
    return true;
  }

  if (!/\.mdx?$/i.test(normalized)) {
    return false;
  }

  // Only top-level Markdown docs (README.md, CONTRIBUTING.md, etc.) or docs/**/*.md
  return !normalized.includes("/") || normalized.startsWith("docs/");
}

/**
 * Safely normalize Markdown formatting outside fenced code blocks:
 * - Normalize CRLF -> LF
 * - Trim trailing spaces/tabs on non-code lines
 * - Collapse 3+ consecutive blank lines down to 2 blank lines
 * - Ensure a single trailing newline at EOF for non-empty files
 */
export function normalizeMarkdown(content) {
  if (!content) return "";

  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const normalizedLines = [];
  let inFence = false;
  let fenceMarker = "";

  for (const line of lines) {
    const trimmed = line.trimStart();
    const fenceMatch = trimmed.match(/^(```+|~~~+)/);
    if (fenceMatch) {
      const markerChar = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceMarker = markerChar;
      } else if (fenceMarker === markerChar) {
        inFence = false;
        fenceMarker = "";
      }
      normalizedLines.push(line);
      continue;
    }

    if (inFence) {
      normalizedLines.push(line);
    } else {
      normalizedLines.push(line.replace(/[ \t]+$/g, ""));
    }
  }

  const collapsed = [];
  let blankRun = 0;
  inFence = false;
  fenceMarker = "";

  for (const line of normalizedLines) {
    const trimmed = line.trimStart();
    const fenceMatch = trimmed.match(/^(```+|~~~+)/);
    if (fenceMatch) {
      const markerChar = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceMarker = markerChar;
      } else if (fenceMarker === markerChar) {
        inFence = false;
        fenceMarker = "";
      }
    }

    if (!inFence && line === "") {
      blankRun += 1;
      if (blankRun <= 2) {
        collapsed.push(line);
      }
    } else {
      blankRun = 0;
      collapsed.push(line);
    }
  }

  const joined = collapsed.join("\n").replace(/\n+$/g, "");
  return joined.length > 0 ? `${joined}\n` : "";
}

/**
 * Audit README structure and badge/link formatting without inventing claims.
 */
export function auditReadmeStructure(content) {
  const checks = [];
  const hasH1 = /^#\s+\S+/m.test(content);
  checks.push({
    name: "readme_h1_title",
    status: hasH1 ? "passed" : "warning",
    details: hasH1 ? "Primary H1 title present." : "Missing top-level `# Title` heading.",
  });

  const emptyLinks = content.match(/\[[^\]]*\]\(\s*\)/g) || [];
  checks.push({
    name: "readme_links_and_badges",
    status: emptyLinks.length === 0 ? "passed" : "warning",
    details:
      emptyLinks.length === 0
        ? "All Markdown links and badge targets are non-empty."
        : `Found ${emptyLinks.length} empty Markdown link target(s).`,
  });

  const headingMatches = [...content.matchAll(/^##+\s+(.+)$/gm)].map((m) => m[1].toLowerCase());
  const expectedKeywords = ["overview", "architecture", "setup", "quickstart", "install", "usage", "features", "api", "demo", "live"];
  const matchedSections = headingMatches.filter((h) => expectedKeywords.some((kw) => h.includes(kw)));
  checks.push({
    name: "readme_standard_sections",
    status: matchedSections.length >= 1 ? "passed" : "warning",
    details:
      matchedSections.length >= 1
        ? `Detected ${headingMatches.length} section heading(s) (${matchedSections.length} standard).`
        : "No standard Overview/Architecture/Setup/Quickstart headings detected.",
  });

  const hasTrailingSpaces = /[ \t]+$/m.test(content.replace(/\r\n/g, "\n"));
  const hasCleanEof = content.length === 0 || (content.endsWith("\n") && !content.endsWith("\n\n"));
  checks.push({
    name: "markdown_whitespace_eof",
    status: !hasTrailingSpaces && hasCleanEof ? "passed" : "needs_cleanup",
    details:
      !hasTrailingSpaces && hasCleanEof
        ? "Whitespace and single EOF newline are clean."
        : "Trailing whitespace or EOF newline normalization recommended.",
  });

  return checks;
}

/**
 * Update a clean bounded maintenance stamp block in README.md with verified check results.
 */
export function applyGardenStamp(content, { timestampLabel, docsAudited, checksPassed, totalChecks }) {
  const stampRegex = new RegExp(`(?:\\n+---)*\\n*${STAMP_START}[\\s\\S]*?${STAMP_END}\\n*`, "g");
  const baseBody = content.replace(stampRegex, "").replace(/(?:\n+---)+\s*$/g, "").replace(/\n+$/g, "");
  const stampLine = `<sub>Automated hygiene check by **repo-gardener** · Last verified: ${timestampLabel} · Markdown docs audited: ${docsAudited} · Checks passed: ${checksPassed}/${totalChecks}</sub>`;
  const block = `${STAMP_START}\n---\n\n${stampLine}\n${STAMP_END}\n`;
  return baseBody ? `${baseBody}\n\n${block}` : block;
}

/**
 * Compute approximate line insertion/deletion counts between original and updated text.
 */
export function computeTextDiffStats(beforeText, afterText) {
  if (beforeText === afterText) {
    return { insertions: 0, deletions: 0 };
  }
  const beforeLines = beforeText.split("\n");
  const afterLines = afterText.split("\n");

  const counts = new Map();
  for (const line of beforeLines) {
    counts.set(line, (counts.get(line) || 0) + 1);
  }

  let shared = 0;
  for (const line of afterLines) {
    const c = counts.get(line) || 0;
    if (c > 0) {
      shared += 1;
      counts.set(line, c - 1);
    }
  }

  return {
    insertions: Math.max(0, afterLines.length - shared),
    deletions: Math.max(0, beforeLines.length - shared),
  };
}

/**
 * Discover candidate allowlisted Markdown files inside `repoDir`.
 */
export function collectAllowlistedFiles(repoDir, explicitAllowlist = []) {
  const results = [];

  function walk(currentDir) {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === "node_modules" || entry.name === ".venv") {
        continue;
      }
      const fullPath = path.join(currentDir, entry.name);
      const relPath = path.relative(repoDir, fullPath).replace(/\\/g, "/");
      if (entry.isDirectory()) {
        if (relPath === "docs" || relPath.startsWith("docs/")) {
          walk(fullPath);
        }
      } else if (entry.isFile() && isAllowlistedPath(relPath, explicitAllowlist)) {
        results.push({ fullPath, relPath });
      }
    }
  }

  walk(repoDir);
  return results.sort((a, b) => a.relPath.localeCompare(b.relPath));
}

/**
 * Execute safe, reversible cosmetic/hygiene checks inside a cloned repository directory.
 */
export function runSafeHygieneChecks(repoDir, repoConfig, { dryRun = false, now = new Date() } = {}) {
  const files = collectAllowlistedFiles(repoDir, repoConfig?.allowlistedPaths || []);
  const filesChangedSet = new Set();
  const checksRun = [];
  let totalInsertions = 0;
  let totalDeletions = 0;

  const readmeEntry = files.find((f) => f.relPath.toLowerCase() === "readme.md");
  const originalContents = new Map();
  const workingContents = new Map();

  for (const file of files) {
    const raw = fs.readFileSync(file.fullPath, "utf8");
    originalContents.set(file.relPath, raw);
    workingContents.set(file.relPath, raw);
  }

  if (readmeEntry) {
    checksRun.push(...auditReadmeStructure(originalContents.get(readmeEntry.relPath)));
  } else {
    checksRun.push({
      name: "readme_presence",
      status: "warning",
      details: "No root README.md file found.",
    });
  }

  if (repoConfig?.allowFormatting !== false) {
    for (const file of files) {
      const current = workingContents.get(file.relPath);
      const formatted = normalizeMarkdown(current);
      if (formatted !== current) {
        workingContents.set(file.relPath, formatted);
      }
    }
    checksRun.push({
      name: "markdown_format_normalize",
      status: "passed",
      details: `Inspected ${files.length} allowlisted Markdown file(s) for whitespace and EOF hygiene.`,
    });
  } else {
    checksRun.push({
      name: "markdown_format_normalize",
      status: "skipped",
      details: "Formatting disabled for this repository via config.",
    });
  }

  // Optional bounded maintenance stamp update in README.md so daily/manual runs record a factual verification tweak
  if (readmeEntry && repoConfig?.updateGardenStamp !== false) {
    const currentReadme = workingContents.get(readmeEntry.relPath);
    const passedCount = checksRun.filter((c) => c.status === "passed" || c.status === "fixed").length;
    const timestampLabel = now.toISOString().slice(0, 16).replace("T", " ") + " UTC";
    const stampedReadme = applyGardenStamp(currentReadme, {
      timestampLabel,
      docsAudited: files.length,
      checksPassed: passedCount,
      totalChecks: checksRun.length,
    });
    if (stampedReadme !== currentReadme) {
      workingContents.set(readmeEntry.relPath, stampedReadme);
      checksRun.push({
        name: "readme_hygiene_stamp",
        status: dryRun ? "needs_cleanup" : "fixed",
        details: `${dryRun ? "Would update" : "Updated"} maintenance verification stamp (${timestampLabel}).`,
      });
    } else {
      checksRun.push({
        name: "readme_hygiene_stamp",
        status: "passed",
        details: "Maintenance verification stamp already up to date.",
      });
    }
  }

  for (const file of files) {
    const beforeText = originalContents.get(file.relPath);
    const afterText = workingContents.get(file.relPath);
    if (afterText !== beforeText) {
      const delta = computeTextDiffStats(beforeText, afterText);
      totalInsertions += delta.insertions;
      totalDeletions += delta.deletions;
      filesChangedSet.add(file.relPath);
      if (!dryRun) {
        fs.writeFileSync(file.fullPath, afterText, "utf8");
      }
    }
  }

  const filesChanged = [...filesChangedSet];
  return {
    filesChanged,
    diffStats: {
      filesModified: filesChanged.length,
      insertions: totalInsertions,
      deletions: totalDeletions,
    },
    checksRun,
    hasChanges: filesChanged.length > 0,
  };
}
