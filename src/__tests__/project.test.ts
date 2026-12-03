import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { brief } from "../brief.ts";
import { HOME_REPO, VERSION } from "../home.ts";
import { init } from "../init.ts";
import { ownScript, projectCommand } from "../project.ts";
import { notice } from "../upgrade.ts";

let root: string;
const ceiling = process.env.GIT_CEILING_DIRECTORIES;
beforeEach(() => {
  process.env.GIT_CEILING_DIRECTORIES = import.meta.dirname;
  root = mkdtempSync(join(import.meta.dirname, ".tmp-"));
});
afterEach(() => {
  if (ceiling === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
  else process.env.GIT_CEILING_DIRECTORIES = ceiling;
  rmSync(root, { recursive: true, force: true });
});

const dir = () => join(root, "architecture");
const NPX = `npx -y github:${HOME_REPO}#v${VERSION}`;
const config = { name: "Shop", archmap: VERSION };
const everyFile = () =>
  ["AGENTS.md", "README.md", ".claude/skills/archmap/SKILL.md"]
    .map((f) => readFileSync(join(root, f), "utf8"))
    .join("\n");

describe("the project's own command", () => {
  it("is the archmap script once init has written it, with -- for npm", () => {
    writeFileSync(join(root, "package.json"), '{"name":"shop"}');
    expect(ownScript(root, config, dir())).toBeNull();
    expect(projectCommand(config, dir(), root)).toBe(NPX);
    init(root, { claude: true });
    expect(projectCommand(config, dir(), root)).toBe("npm run archmap --");
    writeFileSync(join(root, "pnpm-lock.yaml"), "");
    expect(ownScript(root, config, dir())).toEqual({
      start: "pnpm archmap",
      prefix: "pnpm archmap",
    });
  });

  it("falls back to the full command for a script that isn't this map's, or no package.json", () => {
    expect(projectCommand(config, dir(), root)).toBe(NPX);
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ scripts: { archmap: `${NPX} dev` } }),
    );
    // The script an older archmap wrote only opens the map: it can't take a command.
    expect(projectCommand(config, dir(), root)).toBe(NPX);
  });

  it("keeps where archmap comes from out of every file but package.json", () => {
    writeFileSync(join(root, "package.json"), '{"name":"shop"}');
    writeFileSync(join(root, "pnpm-lock.yaml"), "");
    init(root, { claude: true });
    expect(everyFile()).not.toContain(HOME_REPO);
    expect(everyFile()).toContain("pnpm archmap brief --base main");
    const pkg = readFileSync(join(root, "package.json"), "utf8");
    expect(pkg.split(HOME_REPO)).toHaveLength(2);
    // Hints archmap prints go the same way; an agent archmap runs itself
    // gets the full command, since CI may have no package manager set up.
    expect(brief(root, dir(), { task: "review" })).toContain(
      "Run `pnpm archmap check`",
    );
    expect(brief(root, dir(), { task: "review", forAgent: true })).toContain(
      `Run \`${NPX} check\``,
    );
    expect(notice(config, "9.9.9", dir(), root)).toBe(
      `archmap 9.9.9 is available (this map uses ${VERSION}). To move to it: pnpm archmap upgrade`,
    );
  });
});
