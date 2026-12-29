import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export interface BoundaryViolation {
  file: string;
  importSpecifier: string;
  sourceModule: string;
  targetModule: string;
}

const MODULES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "modules");

function listTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listTsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      results.push(full);
    }
  }
  return results;
}

/**
 * Enforces Modular Monolith encapsulation: no module may import another module's
 * `internal/` directory directly. Cross-module calls must go through explicit ports.
 */
export function checkModuleBoundaries(modulesRoot: string = MODULES_DIR): {
  scannedFiles: number;
  violations: BoundaryViolation[];
} {
  const modules = fs
    .readdirSync(modulesRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  let scannedFiles = 0;
  const violations: BoundaryViolation[] = [];
  const importRegex = /from\s+["']([^"']+)["']/g;

  for (const mod of modules) {
    const files = listTsFiles(path.join(modulesRoot, mod));
    for (const file of files) {
      scannedFiles++;
      const source = fs.readFileSync(file, "utf8");
      for (const match of source.matchAll(importRegex)) {
        const spec = match[1];
        if (!spec.startsWith(".")) continue;
        const resolved = path.resolve(path.dirname(file), spec);
        const rel = path.relative(modulesRoot, resolved).split(path.sep);
        const targetMod = rel[0];
        if (targetMod && targetMod !== mod && rel.includes("internal")) {
          violations.push({
            file: path.relative(modulesRoot, file).replace(/\\/g, "/"),
            importSpecifier: spec,
            sourceModule: mod,
            targetModule: targetMod,
          });
        }
      }
    }
  }

  return { scannedFiles, violations };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = checkModuleBoundaries();
  console.log(
    `Scanned ${result.scannedFiles} module files — violations: ${result.violations.length}`
  );
  if (result.violations.length > 0) {
    console.error(JSON.stringify(result.violations, null, 2));
    process.exitCode = 1;
  }
}
