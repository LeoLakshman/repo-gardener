import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "..", "..");

export function syncDashboardData(rootDir = ROOT_DIR) {
  const targetDir = path.join(rootDir, "dashboard", "public", "data");
  fs.mkdirSync(targetDir, { recursive: true });

  const mappings = [
    [path.join(rootDir, "config", "repos.json"), path.join(targetDir, "repos.json")],
    [path.join(rootDir, "state", "rotation.json"), path.join(targetDir, "rotation.json")],
    [path.join(rootDir, "state", "health-report.json"), path.join(targetDir, "health-report.json")],
    [path.join(rootDir, "logs", "runs.json"), path.join(targetDir, "runs.json")],
  ];

  for (const [src, dest] of mappings) {
    fs.copyFileSync(src, dest);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  syncDashboardData();
  console.log("Synced config/state/logs JSON to dashboard/public/data/");
}
