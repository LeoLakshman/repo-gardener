import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  applyGardenStamp,
  auditReadmeStructure,
  isAllowlistedPath,
  normalizeMarkdown,
  runSafeHygieneChecks,
} from "../lib/hygiene.mjs";

test("isAllowlistedPath rejects workflows, secrets, env files, lockfiles, and non-markdown code", () => {
  assert.equal(isAllowlistedPath("README.md"), true);
  assert.equal(isAllowlistedPath("docs/ARCHITECTURE.md"), true);

  assert.equal(isAllowlistedPath(".github/workflows/ci.yml"), false);
  assert.equal(isAllowlistedPath(".github/workflows/secret-note.md"), false);
  assert.equal(isAllowlistedPath(".env"), false);
  assert.equal(isAllowlistedPath(".env.production"), false);
  assert.equal(isAllowlistedPath("config/secrets.md"), false);
  assert.equal(isAllowlistedPath("certs/api_key.pem"), false);
  assert.equal(isAllowlistedPath("package-lock.json"), false);
  assert.equal(isAllowlistedPath("src/index.js"), false);
});

test("normalizeMarkdown cleans trailing spaces and EOF while preserving fenced code blocks", () => {
  const dirty = [
    "# Title   ",
    "",
    "",
    "",
    "## Overview\t",
    "",
    "```bash",
    "echo 'preserve trailing spaces inside code'   ",
    "```",
    "",
    "",
  ].join("\n");

  const cleaned = normalizeMarkdown(dirty);
  assert.equal(
    cleaned,
    [
      "# Title",
      "",
      "",
      "## Overview",
      "",
      "```bash",
      "echo 'preserve trailing spaces inside code'   ",
      "```",
      "",
    ].join("\n")
  );
});

test("auditReadmeStructure checks heading, links, and standard sections without mutating", () => {
  const readme = "# Demo Project\n\n## Overview\n\nSee [docs](https://example.com).\n\n## Quickstart\n\nRun it.\n";
  const checks = auditReadmeStructure(readme);
  assert.equal(checks.find((c) => c.name === "readme_h1_title")?.status, "passed");
  assert.equal(checks.find((c) => c.name === "readme_links_and_badges")?.status, "passed");
  assert.equal(checks.find((c) => c.name === "readme_standard_sections")?.status, "passed");
  assert.equal(checks.find((c) => c.name === "markdown_whitespace_eof")?.status, "passed");
});

test("applyGardenStamp inserts and replaces existing maintenance block cleanly without duplicating", () => {
  const initial = "# Demo\n\n## Overview\n\nBody.\n";
  const first = applyGardenStamp(initial, {
    timestampLabel: "2026-12-23 05:00 UTC",
    docsAudited: 1,
    checksPassed: 4,
    totalChecks: 5,
  });
  assert.match(first, /<!-- repo-gardener:start -->/);
  assert.match(first, /Last verified: 2026-12-23 05:00 UTC/);

  const second = applyGardenStamp(first, {
    timestampLabel: "2026-12-24 09:00 UTC",
    docsAudited: 2,
    checksPassed: 5,
    totalChecks: 5,
  });
  assert.equal((second.match(/<!-- repo-gardener:start -->/g) || []).length, 1);
  assert.equal((second.match(/^---$/gm) || []).length, 1);
  assert.match(second, /Last verified: 2026-12-24 09:00 UTC/);
});

test("runSafeHygieneChecks respects dryRun and never modifies workflow or code files", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hygiene-test-"));
  try {
    fs.writeFileSync(path.join(tmpDir, "README.md"), "# Test   \n\n## Overview\nBody", "utf8");
    fs.mkdirSync(path.join(tmpDir, ".github", "workflows"), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, ".github", "workflows", "ci.yml"), "name: CI   ", "utf8");

    const fixedNow = new Date("2026-12-23T06:00:00.000Z");
    const dry = runSafeHygieneChecks(
      tmpDir,
      { allowFormatting: true, updateGardenStamp: true },
      { dryRun: true, now: fixedNow }
    );
    assert.equal(dry.hasChanges, true);
    assert.deepEqual(dry.filesChanged, ["README.md"]);
    assert.equal(fs.readFileSync(path.join(tmpDir, "README.md"), "utf8"), "# Test   \n\n## Overview\nBody");

    const live = runSafeHygieneChecks(
      tmpDir,
      { allowFormatting: true, updateGardenStamp: true },
      { dryRun: false, now: fixedNow }
    );
    assert.equal(live.hasChanges, true);
    assert.deepEqual(live.filesChanged, ["README.md"]);
    const updatedReadme = fs.readFileSync(path.join(tmpDir, "README.md"), "utf8");
    assert.match(updatedReadme, /Last verified: 2026-12-23 06:00 UTC/);
    assert.equal(fs.readFileSync(path.join(tmpDir, ".github", "workflows", "ci.yml"), "utf8"), "name: CI   ");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
