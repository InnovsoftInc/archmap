# archmap

An architecture map kept as markdown files in your repo. Anyone can open it and understand how the project fits together and what exists in it today: new developers, PMs, designers and QA, clients and stakeholders, and AI agents.

An AI agent explores the repo and its connections, decides what belongs on the map and writes it. archmap's CLI uses no AI: it validates the map and checks that each fact's evidence still points at real files. Any agent works (Claude Code, Codex, Cursor, Copilot and others); the package ships no LLM client and no plugin.

Nothing in the package is specific to one project. Each project brands its own map with `archmap.config.json`.

archmap lives in this repo. Projects don't install it: they run it with `npx -y github:InnovsoftInc/archmap#v<version>` at the version their `archmap.config.json` pins.

## Quick start

Run this once from the project root (Node 24 or newer), with the latest release tag in place of `v0.4.8`:

```bash
npx -y github:InnovsoftInc/archmap#v0.4.8 init
```

`init` creates `architecture/` with `archmap.config.json` (pinned to this version) and a starter `README.md`, and adds an archmap section to `AGENTS.md` (plus `@AGENTS.md` in an existing `CLAUDE.md`). Add `--ci github` or `--ci azure` to write the PR workflow too.

Then ask your agent to run `brief` and follow it:

```bash
npx -y github:InnovsoftInc/archmap#v0.4.8 brief
```

On an empty map the brief is the setup task, and it starts with questions for you: the agent asks which branch the map should describe (listing the repository's branches), whether pull requests should be checked on GitHub or Azure, whether an agent should update the map on each pull request, and what to call the map. It then starts a branch from the one you chose, runs `init` with your answers, discovers everything in the code, writes the map files, runs `check` until it passes, and asks before opening a pull request. After that the map is updated per pull request. You can also skip `init` and start with `brief --task setup`: the agent runs `init` for you. Nothing is installed or vendored. Projects run archmap through `npx` at the version pinned in `archmap.config.json`, and commit only `architecture/`. To upgrade, change the pinned version.

## The map folder

```
architecture/
  archmap.config.json   name, branding, pinned archmap version, agent, ignore list
  README.md             start here: what the product is, who it's for, a short tour
  services/<id>.md      apps, APIs, workers, scheduled jobs
  stores/<id>.md        databases, queues, buckets, with tables, columns and enums
  external/<id>.md      outside services: sign-in, email, payments, AI, hosting
  personas/<id>.md      each kind of user and what they need
  flows/<id>.md         the main journeys: who does what, in which service
```

The file name is the id. Frontmatter holds the facts the diagrams need (kind, status, connections, endpoints, tables) and each carries `evidence`: a file path, optionally with `#Symbol` (a whole identifier of at least 3 characters). The body explains in plain language: a summary, then `## How it works`, then `## For developers`. The map describes the current state; history is `git log architecture/`.

The overview follows the C4 model's container view: the project's boundary holds **Frontend** (what people use), **Backend** (APIs, workers, jobs and the data they keep) and **Platform and delivery** (hosting, CI/CD, secrets, monitoring, DNS: external `kind` `hosting`, `ci`, `distribution`, `secrets`, `monitoring` or `dns`); outside it sit **Third-party and partners** and **Legacy** (systems being replaced). Each file is placed from its folder, kind and status, so agents don't choose; a file can set `lane` to go elsewhere, and a project can replace the lanes in `archmap.config.json`:

```json
"lanes": [
  { "id": "frontend", "name": "Portals", "purpose": "What applicants and staff use." },
  { "id": "backend", "name": "Backend" },
  { "id": "third_party", "name": "Partners", "outside": true }
]
```

A file whose default lane isn't in the list goes to the first lane on the same side of the boundary. Lanes with nothing in them aren't drawn. The **Diagram** button draws the whole map on one page. Each box shows what it is built with (`tech`); boxes that run on the same host (`host`, the id of an external such as the cloud account) are framed together under its name; a box whose choice isn't made yet lists its `options` and is marked "to confirm", with any open `questions` in its drawer; a connection with `async: true` (a push, event or webhook) is drawn dotted. **Download image** saves the diagram as an SVG file for a document or slide. Opening a service shows its parts as tables, since these lists get long: Endpoints, Jobs, Libraries and Environment variables (a service's `env` list: names only, never values). Each table sorts by a click on a column heading and is narrowed by the search box. Clicking a row opens its details: for an endpoint, what it does, who can call it, its parameters, request body and what it returns (the endpoint's `does`, `auth`, `params`, `body` and `returns`); for a variable, what it controls. Each library is listed with the version its manifest declares and, from `dev` and `build`, how far behind the latest release it is. Only dependencies that come from the npm registry are looked up (never `workspace:`, `file:`, git or URL ones), and answers are cached for a day in `$XDG_CACHE_HOME/archmap` or `~/.cache/archmap`.

`check` warns about leads: things `scan` found in the code that the map doesn't cover. Each has a key, `scan:<kind>:<name>@<file>` (for example `scan:route:GET /api/v1/healthcheck@apps/api/src/routes/healthcheck.ts`). A lead is confirmed by name: a route by an `endpoints` route, a table by a store table's name, an outside service found through an SDK (`scan:outside:Azure@package.json`) by an external doc whose id or name is the service or starts with it and `-`, `.`, `/` or a space (`azure-blob`), and a variable from a `.env.example` (`scan:env:PORT@.env.example`) by a service's `env` entry with its name, or its name written in an external doc's frontmatter or in any doc's body. A variable that code reads (`scan:env:API_KEY@apps/api/src/config.ts`, one lead per variable and app, with a note when it is shipped to the browser or missing from `.env.example`) is confirmed by an `env` entry with its name, or its name in the body, in the doc whose `code` covers that file. An app is confirmed by a `code` entry at or inside its path, and an infrastructure, Docker or CI lead by a `code` entry that is its file or a folder above it; these three are also confirmed by `evidence` that cites their file. Evidence citing a file doesn't confirm the routes or tables in it, so a route added to a cited file is still a lead. To drop a lead that isn't architecture, add its key to `ignore` in `archmap.config.json`. An entry is split at its last `@`: in the name part `*` matches any characters (`/` included), and the file part is a glob, so `scan:route:*@apps/api/**` drops every route in `apps/api` and `scan:infra:*@infra/modules/**` every infrastructure lead there. An entry without `@<file>` matches the lead in every file.

`scan` reads routes with their full paths: it follows a router mounted by name, one built by a function (`app.use("/staff", createStaffRouter(deps))`) or kept in a variable, an inline `require`, an array of routers, a prefix or path held in a constant or a template, chained `.route("/x").get().post()`, `fastify.route({ method, url })`, a router created with its own prefix (Koa, Hono `basePath`), Fastify plugins registered with a prefix, Next.js route files, and NestJS controllers with their global prefix. A path only known at run time keeps the short form the file shows.

`check` also keeps the documentation honest. It warns, once per file, about endpoints that have no `does` or leave a path parameter out of `params`. With `--base`, an endpoint the branch adds to an existing map must have both, or the check fails; and an entry whose cited code changed on the branch while the entry stayed word for word the same is warned about as possibly out of date (for `file#Symbol` evidence, only when a function that mentions the symbol changed). Correcting the entry clears the warning.

### One place for where archmap comes from

In a project with a `package.json`, `init` writes an `archmap` script holding the full command, and everything else archmap writes for people (the `AGENTS.md` and README sections, the Claude skill, the hints it prints) goes through that script: `pnpm archmap` opens the map, `pnpm archmap check` checks it, `pnpm archmap brief` prints the task (`npm run archmap -- check` with npm). So the address archmap is fetched from is on one line of the project. The CI workflow and an agent archmap runs itself keep the full command, since they may have no package manager set up. A project without a `package.json` gets the full command everywhere.

### Staying up to date

`brief`, `dev`, `check` and `doctor` look for a newer archmap release (once a day, never in CI, and not with `--offline` or `ARCHMAP_NO_UPDATE_CHECK=1`). A map with `"upgrade": "auto"` in `archmap.config.json`, which `init` writes for new maps, upgrades itself when `brief` or `dev` runs and then carries on at the new version; any other map prints the command to run. Either way the upgrade changes files (`archmap.config.json`, `package.json`, `README.md`, `AGENTS.md`) that need committing: CI runs the version the repository pins, so it moves when that commit merges. A map that sets its own `cli` isn't upgraded.

## Commands

Run them as `npx -y github:InnovsoftInc/archmap#v0.4.8 <command>`, written `archmap` below.

| Command                                                                | What it does                                                                    |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `archmap init [--name] [--ci github\|azure] [--base <branch>] [--cli] [--claude]` | Creates `architecture/`, the `AGENTS.md` section, an `archmap` script in `package.json` that starts the viewer (`npm run archmap`), a section in the project's `README.md` on how to view and use the map, with `--ci` the workflow, and with `--claude` the `/archmap` skill |
| `archmap scan [--json]`                                                | Lists leads from the code: one key per line, or JSON                            |
| `archmap check [--json] [--strict] [--base <ref>]`                     | Validates the map and its evidence; with `--base`, the map gate (run it in CI)  |
| `archmap brief [--task setup\|update\|review\|hosting] [--base <ref>]` | Prints the task for an agent to follow                                          |
| `archmap agent [--task ...] [--base <ref>]`                            | Runs `agent.command` from the config on the brief                               |
| `archmap dev [--port 4321]`                                            | Serves the map locally and picks up file changes                                |
| `archmap build [--out archmap-site] [--public]`                        | Writes the map as a static site for any static host                             |
| `archmap skill`                                                        | Installs the `/archmap` skill for Claude Code in your own skills folder (`~/.claude/skills/archmap`), so it works in every repository, with or without a map. Run it again after upgrading to refresh it |
| `archmap upgrade`                                                      | Moves the map to the latest release: sets the pinned version in `archmap.config.json` and reruns `init` at that version to refresh the start script, the README and `AGENTS.md` sections and the Claude skill |
| `archmap doctor`                                                       | Says what would make archmap fail in this project or shell (a Node version the project's `engines` rejects, a missing start script), with the command that fixes each; `brief` lists the same under "Fix the setup" |
| `archmap migrate`                                                      | Turns an old `saves/` ledger into map files                                     |

All of them take `--dir <folder>` (default `architecture`). Every command except `init` and `scan` warns on stderr when `archmap.config.json` pins a different version than the one running. Errors print their message and exit 1.

## CI

`init` records the branch pull requests target as `base` in the config (`--base <branch>`, else the branch `origin/HEAD` names, else `main`), adding it to an existing config that has none; the `AGENTS.md` section and the update brief use it. `--cli "<command>"` sets `cli`, the command agents are told to run (for example a local checkout of archmap instead of `npx`), before the `AGENTS.md` section is written. `--claude` also writes `.claude/skills/archmap/SKILL.md`, a project skill that gives Claude Code users `/archmap`: it tells the agent which `brief` to run and to `check` until it passes. It is generated from the config, so run `init --claude` again after changing `cli`, `base` or the map folder. Other agents use the `AGENTS.md` section, which says the same. Wherever a base is compared with, `origin/<branch>` is used when it exists, so a stale local branch doesn't widen the diff; the local branch is the fallback. `init --ci github` (or `azure`) writes two jobs for pull requests. The workflow reads the pinned version from `archmap.config.json` each time it runs, so changing the pin upgrades CI too. Running `init --ci` again keeps a workflow you have edited (it says so) unless you add `--force`. The jobs:

1. `check` (required, no AI) runs `archmap check --base origin/<base branch>`. It fails when the PR changes the architecture but neither the map nor an `Archmap: none - <reason>` commit trailer records it.
2. `map` (not required) runs `archmap agent --base origin/<base branch>` with the AI key from a CI secret and pushes the map edit to the PR branch, so reviewers see it next to the code. It never blocks a merge. The agent step gets no push credential: a separate commit step runs git with hooks off after removing any `url.*`, `credential.*`, hook or filter config the agent could have added, and only the final push step sees the token.

### Secrets (GitHub)

Add two repository secrets for the `map` job:

- `ANTHROPIC_API_KEY`, or whatever key your `agent.command` needs (change the env name in the workflow if you use another agent).
- `ARCHMAP_PUSH_TOKEN`: a GitHub App or fine-grained token with contents write. A push made with the default `GITHUB_TOKEN` starts no new run, so the required `check` job would be missing on the new head. Without this secret the job commits but does not push, and ends with a warning telling you to add it.

### Azure Pipelines

Add `ANTHROPIC_API_KEY` (or your agent's key) as a secret pipeline variable. The build service identity needs Contribute permission on the repo so the `map` job can push. Azure Repos does not start PR pipelines from the YAML alone: add the pipeline as a build validation in the target branch's branch policy, and make it required so `check` gates the merge.

Other CI systems run the same two commands.

### The agent command

`init` sets `agent.command` to Claude Code, allowed to edit files and to run `archmap check` and `archmap brief` without asking, since nobody is there to approve a command in CI:

```
claude -p --permission-mode acceptEdits --allowedTools "Bash({cli} check:*)" "Bash({cli} brief:*)"
```

`archmap agent` replaces `{cli}` with the command that runs archmap for this map when it runs: `cli` from the config, else `npx` at the pinned version, so setting `cli` later takes effect. Another agent needs the same: permission to edit files in the map folder and to run `check` without a prompt. The command gets the brief on stdin, or in place of `{brief}` when the command contains it (as one argument; a brief over 100 KB is refused there, since systems limit an argument's length), or as the path of a private temporary file in place of `{brief_file}`, deleted after the run. If the agent decides the map needs no change, it writes the reason to `<map folder>/.no-change` (which `init` adds to the map folder's `.gitignore`); `archmap agent` reads and deletes it, and the `map` job commits the reason as an `Archmap: none` trailer. When you run `brief` yourself instead, add `Archmap: none - <reason>` to your commit message.

The `check` job counts a `package.json` only when the packages it depends on, or its workspaces, change; a version bump alone is not architectural. A map change or `Archmap: none` trailer covers only the architectural changes made before it: a later commit that changes the architecture needs its own.

## Moving from saves

Projects on archmap 0.3 or earlier keep a `saves/` ledger. Run `archmap migrate` once: it replays the ledger and writes the markdown files, carrying over ids, names, statuses, connections, endpoints, tables, columns, enums, personas and flows. Then run `archmap brief --task review` with your agent to add evidence and write the explanations, and delete `saves/`, `versions.json`, `current.json` and `instructions.md`.

## White-labelling

`architecture/archmap.config.json`:

```json
{
  "name": "Acme Platform",
  "product": "Architecture map",
  "logo": "logo.svg",
  "labels": { "boundary": "Acme Platform", "outside": "Outside Acme" },
  "theme": {
    "light": { "--accent": "#0a7d4f" },
    "dark": { "--accent": "#4fd1a0" }
  },
  "fonts": {
    "stylesheet": "https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap",
    "sans": "Inter, sans-serif"
  },
  "links": [{ "label": "Repo", "url": "https://github.com/acme/platform" }]
}
```

Any CSS custom property the viewer uses can be overridden under `theme.light` and `theme.dark`. The full list is at the top of `viewer/styles.css`.

## How it works

- The map is parsed from the markdown files (frontmatter with a YAML parser, bodies with `marked`). `check` validates it against each kind's schema and looks every evidence path up in the repo.
- `build` and `dev` write the viewer (`viewer/`), plain HTML, CSS and JavaScript with no framework and no build step, reading a generated `data.json`.
- The CLI runs on Node 24 straight from the TypeScript source, with no build step. `bin/archmap.mjs` strips the types itself because Node won't do it for files under `node_modules`, where `npx` runs the package from.

## Developing archmap

Clone this repo and use Node 24 or newer with pnpm 10 (the version is pinned in `package.json`):

```bash
pnpm install
pnpm test        # vitest, with coverage written to coverage.json
pnpm lint        # oxlint, then eslint
pnpm typecheck   # tsc --noEmit
```

Run one test file with `pnpm exec vitest run src/__tests__/<file>`. CI (`.github/workflows/ci.yml`) runs typecheck, lint and test on every push and pull request. To release, bump `version` in `package.json`, tag the commit `v<version>` and push the tag; projects then pin that tag.
