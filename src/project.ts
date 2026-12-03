// How people in a project run archmap. A project with a package.json gets an
// `archmap` script holding the full command, and everything archmap writes for
// people (AGENTS.md, the README section, the skill, its own hints) goes through
// that script: `pnpm archmap brief`. So where archmap is fetched from is written
// on one line of the project, not in every file that mentions a command.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { MapConfig } from "./map/types.ts";
import { cliCommand } from "./version.ts";

/** How the project's package manager runs a package.json script. */
export const runScript = (
  root: string,
  pkg: Record<string, unknown>,
): string => {
  const pm = typeof pkg.packageManager === "string" ? pkg.packageManager : "";
  const has = (file: string) => existsSync(join(root, file));
  if (pm.startsWith("pnpm@") || has("pnpm-lock.yaml")) return "pnpm";
  if (pm.startsWith("yarn@") || has("yarn.lock")) return "yarn";
  if (pm.startsWith("bun@") || has("bun.lock") || has("bun.lockb"))
    return "bun run";
  return "npm run";
};

export type ScriptCommands = {
  /** Opens the map: `pnpm archmap`. */
  start: string;
  /** What a command goes after: `pnpm archmap`, or `npm run archmap --`. */
  prefix: string;
};

/** The two ways to call the `archmap` script, for this project's package manager. */
export const scriptCommands = (
  root: string,
  pkg: Record<string, unknown>,
): ScriptCommands => {
  const run = runScript(root, pkg);
  const start = `${run} archmap`;
  // npm hands a script its arguments only after `--`.
  return { start, prefix: run === "npm run" ? `${start} --` : start };
};

export const readPackage = (
  root: string,
): Record<string, unknown> | undefined => {
  try {
    const pkg: unknown = JSON.parse(
      readFileSync(join(root, "package.json"), "utf8"),
    );
    return pkg && typeof pkg === "object" && !Array.isArray(pkg)
      ? (pkg as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

/** The project's `archmap` script, when it is the one init writes for this map. */
export const ownScript = (
  root: string,
  config: MapConfig,
  dir: string,
): ScriptCommands | null => {
  const pkg = readPackage(root);
  const scripts: unknown = pkg?.scripts;
  if (!pkg || !scripts || typeof scripts !== "object") return null;
  return Reflect.get(scripts, "archmap") === cliCommand(config, dir, root)
    ? scriptCommands(root, pkg)
    : null;
};

/**
 * What to put a command after in text a person or their agent will read:
 * the project's script when it has ours, else the full command.
 */
export const projectCommand = (
  config: MapConfig,
  dir: string,
  root: string,
): string =>
  ownScript(root, config, dir)?.prefix ?? cliCommand(config, dir, root);
