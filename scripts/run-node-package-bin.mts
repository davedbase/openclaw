import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

export function resolveNodePackageBin(
  packageName: string,
  requireFromPackage: ReturnType<typeof createRequire>,
  binName = packageName,
): string {
  // Hoisting can leave executable local shims pointing at removed packages.
  // Resolve the declared bin from the caller's actual dependency scope instead.
  const manifestPath = requireFromPackage.resolve(`${packageName}/package.json`);
  const { bin } = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    bin: Record<string, string>;
  };
  const entry = bin[binName];
  if (!entry) {
    throw new Error(`${packageName} does not declare the ${binName} executable`);
  }
  return path.resolve(path.dirname(manifestPath), entry);
}

if (import.meta.main) {
  const [packageName, binName] = process.argv[2]?.split(":") ?? [];
  if (!packageName) {
    throw new Error("Usage: node scripts/run-node-package-bin.mts <package[:bin]> [...args]");
  }
  const entry = resolveNodePackageBin(
    packageName,
    createRequire(path.resolve("package.json")),
    binName,
  );
  process.argv.splice(1, 2, entry);
  await import(pathToFileURL(entry).href);
}
