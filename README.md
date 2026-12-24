# @inixiative/config

> One of the [inixiative](https://www.inixiative.com) building blocks. Stop rediscovering what you need to build. See [all the projects](https://github.com/inixiative).

**Shared TypeScript, Biome, tsup, and lefthook presets, HSL theme stylesheets, a version manifest (`versions.json`), bounded check-slot supervision, and the `inixiative-config` CLI for keeping multi-repo packages in sync.**

Zero runtime dependencies and every peer dependency optional (`@biomejs/biome`, `tsup`, `typescript`), so applications can load theme CSS at runtime without pulling build tooling into production.

[Install](#install) | [Presets and exports](#presets-and-exports) | [Bounded check runner](#bounded-check-runner) | [Standards and skills sync](#standards-and-skills-sync) | [Ratcheting checks](#ratcheting-checks) | [CLI commands](#cli-commands) | [Theme CSS](#theme-css) | [Reusable CI workflow](#reusable-ci-workflow)

## Install

Install as a dev dependency for toolchain presets and CLI checks, or as a runtime dependency when an app imports `@inixiative/config/theme/*.css`:

```bash
bun add -d @inixiative/config
# or, when loading theme CSS at runtime:
bun add @inixiative/config
```

Optional peer dependencies: `@biomejs/biome` (`>=2.5.0`), `tsup` (`>=8.5.0`), and `typescript` (`>=6.0.0`).

Point a repository at the shared presets with minimal root config files (`tsconfig.json`, `biome.json`, `lefthook.yml`, and `tsup.config.ts`):

`tsconfig.json`:

```json
{
  "extends": "@inixiative/config/tsconfig/base.json",
  "exclude": ["dist"]
}
```

`biome.json`:

```json
{
  "extends": ["@inixiative/config/biome/base.json"]
}
```

Repositories using `react` must extend both `"@inixiative/config/biome/base.json"` and `"@inixiative/config/biome/react.json"` in `biome.json`, and `"@inixiative/config/tsconfig/react.json"` in `tsconfig.json`.

`lefthook.yml`:

```yaml
extends:
  - node_modules/@inixiative/config/lefthook/base.yml
```

`tsup.config.ts`:

```ts
import { node } from '@inixiative/config/tsup';

export default node();
```

`node()` defaults to `entry: ['src/index.ts']`, `format: ['cjs', 'esm']`, `splitting: false`, `sourcemap: true`, and `clean: true`; pass an options object to override any field.

Or skip the hand-written stubs: `bunx @inixiative/config sync` writes any missing `tsconfig.json`, `biome.json`, and `lefthook.yml` stub, toolchain and `@inixiative/config` devDependency pins, `packageManager`, `.bun-version`, `.gitignore` rules, `check:all` (your raw typecheck/lint/test chain), `check` (that chain under the slot-limited [`bounded` runner](#bounded-check-runner)), a git-guarded `prepare` script, and gitignored copies of the [shared docs and skills](#standards-and-skills-sync).

Two TypeScript 6.0 behaviors are handled by these presets:

- **Explicit `@types` inclusion:** TypeScript 6.0 no longer auto-includes `node_modules/@types`, so `tsconfig/base.json` sets `"types": ["bun"]` (`tsconfig/node.json` overrides this to `["node"]`).
- **`tsup` declaration builds:** `tsup`'s `dts` step triggers TypeScript 6.0's `baseUrl` deprecation, so `node()` and `react()` in `@inixiative/config/tsup` configure `dts: { compilerOptions: { ignoreDeprecations: '6.0' } }` and preserve it even when a caller passes `dts: true`. `react()` also externalizes `react`, `react-dom`, and `react/jsx-runtime`.

## Presets and exports

Every subpath exported by `package.json`:

| Subpath | Purpose |
| --- | --- |
| `@inixiative/config/tsconfig/base.json` | `ESNext` target/module/lib, `bundler` resolution, `moduleDetection: "force"`, `allowJs`, `allowImportingTsExtensions`, `verbatimModuleSyntax`, `noEmit`, `strict`, `skipLibCheck`, `noFallthroughCasesInSwitch`, `noUnusedLocals: false`, `noUnusedParameters: false`, `noPropertyAccessFromIndexSignature: false`, `types: ["bun"]`. |
| `@inixiative/config/tsconfig/node.json` | Extends `base.json` with `types: ["node"]` for Node-targeted repositories. |
| `@inixiative/config/tsconfig/react.json` | Extends `base.json` with `DOM` / `DOM.Iterable` libs and `jsx: "react-jsx"` for React repositories. |
| `@inixiative/config/biome/base.json` | `recommended: true`, VCS `.gitignore` integration, `files.includes` excluding `**/dist` and `**/node_modules`, `ignoreUnknown: false`, 2-space indent, width 100, single quotes, trailing commas (`all`), semicolons (`always`), `organizeImports: "on"`, `noUnusedVariables: "error"`, `noExplicitAny`/`noImplicitAnyLet`/`noNonNullAssertion: "warn"`, `noThenProperty: "off"`. |
| `@inixiative/config/biome/react.json` | Adds `useExhaustiveDependencies: "warn"` for React repositories. |
| `@inixiative/config/lefthook/base.yml` | Parallel pre-commit `typecheck` (`bun run typecheck`) and `lint` (`bunx biome check --no-errors-on-unmatched --diagnostic-level=error` on staged `*.{ts,tsx}`). |
| `@inixiative/config/tsup` | `node(options?)` and `react(options?)` tsup presets (defaults and TS 6.0 `dts` handling in [Install](#install)). |
| `@inixiative/config/versions.json` | Version manifest (BOM): Bun and toolchain pins plus the blessed (verified by `train` against every dependent and recorded in the manifest) `@inixiative/*` release sets, one per release lane (`primitives`, `agentic`). |
| `@inixiative/config/ports.json` | Local development port registry where each project's port for a service is `services[<service>] + projects[<project>] * blockSize`. |
| `@inixiative/config/theme/public.css` | Base brand tokens, `--app-*` slots, status tokens (`--success`, `--warning`, `--error`), UI tokens, and `@font-face` declarations. |
| `@inixiative/config/theme/status.css` | Agent work status tokens (`--status-problem`, `attention`, `working`, `queued`, `done`, `idle`, `archived`) and badge tokens. |
| `@inixiative/config/theme/domains.css` | Four nestable `[data-domain]` palettes (`agentic`, `building-blocks`, `governance`, `inixiative`) mapped onto `--app-*` slots. |
| `@inixiative/config/theme/marketing.css` | Fluid type scale, spacing, radii, reduced-motion rules, and `:where(.marketing)` component classes inside `@layer components`. |
| `@inixiative/config/theme/fonts/*` | Bundled latin variable `.woff2` fonts (`Instrument Sans`, `Bricolage Grotesque`, `JetBrains Mono`) loaded relative to `public.css`. |
| `@inixiative/config/bounded` | Process-group supervisor API with time, memory, and check-slot bounds; TypeScript source, Bun only. |
| `@inixiative/config/boundCommand` | Single-flight Bun script supervisor with private scratch cleanup and memory-growth sampling; TypeScript source, Bun only. |
| `@inixiative/config/boundedTest` | Bun `[test]` preload (`bun:ffi`) that wraps every `bun test` run outside `CI` in `boundCommand`; TypeScript source, Bun only. |

## Bounded check runner

Running several full test suites in parallel on one workstation can saturate CPU or trigger runaway memory growth. Every repo wires `check` through `inixiative-config bounded`, keeping the raw chain in `check:all`:

```json
{
  "scripts": {
    "typecheck": "tsc --noEmit",
    "lint": "biome check .",
    "test": "bun test",
    "check:all": "bun run typecheck && bun run lint && bun run test",
    "check": "inixiative-config bounded -- bun run check:all"
  }
}
```

Syntax: `inixiative-config bounded [--minutes=40] [--memory-gb=12] [--wait-minutes=240] -- <command...>`. The `--` separator is required; every argument after `--` is forwarded verbatim to the command.

- **Machine-wide slots:** Acquires a kernel `lockf`/`flock` file under `~/.foundry/` (`check.lock`, `check-slot-1.lock`, ..., shared with Foundry's own checks so both queue on the same slots). Defaults to `3` slots on machines with `>=8` cores and `>=32 GiB` RAM, `2` slots on `>=4` cores and `>=16 GiB` RAM, and `1` slot otherwise; override with `INIXIATIVE_CHECK_SLOTS` (an integer `>= 1`, capped at `8`; other values fall back to the machine default). Exits `75` if no slot opens within `--wait-minutes`. Refuses with exit `2` if wrapped in an outer `lockf`/`flock` on `check.lock`.
- **Time and memory bounds:** Polls the entire child process group every `10` seconds (`top` footprint including compressed pages on macOS; `ps` RSS elsewhere, or when `top` fails, returns no rows for the group, or times out after `3` seconds). Exceeding `--minutes` (exit `124`) or `--memory-gb` (exit `137`) sends `SIGTERM` to the whole process group and `SIGKILL` `10` seconds later, printing the limit, peak GB, and heaviest process.
- **Process-group cleanup and nesting:** An in-group watcher kills the group immediately if `bounded` dies, and trailing descendants are stopped when the command exits. Nested `bounded` calls (detected via `INIXIATIVE_BOUNDED`) skip lock acquisition, and each run passes its memory ceiling to children in `INIXIATIVE_BOUNDED_MEMORY_BYTES`, so an inner run keeps the lower of its own and the outer limit. When `CI` is set, `bounded` runs the command directly under the CI runner's limits. Commands that fail to start exit `127`; processes killed by a signal exit `128 + signal`.

### Programmatic supervision (`runBounded`, `boundCommand`, `boundedTest`)

For hosted workers or custom supervisors managing their own admission (`lock: false`) and cancellation (`AbortSignal`), call `runBounded` directly:

```ts
import { boundedVerdict, DEFAULT_BOUNDS, runBounded } from '@inixiative/config/bounded';

const controller = new AbortController();
const bounds = { ...DEFAULT_BOUNDS, seconds: 600, memoryBytes: 4 * 2 ** 30 };
const outcome = await runBounded(['bun', 'test'], {
  bounds,
  lock: false,
  signal: controller.signal,
});
const verdict = boundedVerdict(outcome, bounds);
if (verdict) console.error(verdict);
```

- **`bounds`:** Overrides `DEFAULT_BOUNDS` (`seconds: 2400`, `memoryBytes: 12 GiB`, `waitSeconds: 14400`) with a 10-minute wall-clock limit and a 4 GiB memory ceiling.
- **`lock: false` and `signal`:** Skips machine-slot locking when an outer queue handles admission, and aborts the child process group when `controller.abort()` fires.
- **`boundedVerdict(outcome, bounds)`:** Returns `null` for every `exited` outcome, including a stop through `signal`; otherwise returns one summary line for did-not-start, lock-wait timeout, or the tripped time/memory limit with peak GB and heaviest process.

For long-running Bun scripts that should run single-flight with private scratch cleanup and 1-second memory growth monitoring (warning on 6 consecutive rising samples above `64 MiB` over baseline):

```ts
import { boundCommand } from '@inixiative/config/boundCommand';

const jobId = await boundCommand('nightly-eval', {
  seconds: 1800,
  cleanup: async (id) => {
    console.error(`reclaiming resources for job ${id.slice(0, 12)}`);
  },
});
```

- **Re-exec supervision:** The first invocation derives `jobId` (a SHA-256 hash of `~/.foundry/jobs`, the realpath of `cwd`, and `name`), takes `~/.foundry/jobs/<jobId>.lock` (a concurrent run with the same `name` and directory exits `75`), re-runs the `command` option (default `process.argv`) as a supervised child via `runBounded` with `INIXIATIVE_BOUNDED_JOB=<jobId>`, and exits with the child's status code; a `SIGTERM`, `SIGINT`, or `SIGHUP` to the parent stops the child and exits `143`, `130`, or `129`. Outside another `bounded`, it also acquires a machine check slot (`waitSeconds` from `DEFAULT_BOUNDS`, exit `75`). In every case it enforces `DEFAULT_BOUNDS.memoryBytes`, or an outer `bounded`'s lower limit (exit `137`).
- **Return value and options:** `await boundCommand(...)` returns `jobId` only inside that re-run child, where the `INIXIATIVE_BOUNDED_JOB` marker matches. `seconds: 1800` caps the re-run child at 30 minutes of wall clock (`seconds` defaults to `DEFAULT_BOUNDS.seconds`).
- **Pre- and post-run cleanup:** Before spawning the child, the parent removes stale scratch directories for the same job from `/tmp/inixiative-<uid>`, creates a fresh private `TMPDIR`, and runs optional `cleanup(jobId)`. In `finally` after the child exits, it deletes that `TMPDIR` and runs `cleanup(jobId)` again under the same lock.

To wrap every `bun test` run outside `CI` in `boundCommand` on macOS and Linux (under `bounded`, it skips the slot lock and keeps its per-job lock and private `TMPDIR`), add the preload in `bunfig.toml`:

```toml
[test]
preload = ["@inixiative/config/boundedTest"]
```

## Standards and skills sync

`inixiative-config standards [dir]` copies shared engineering docs from `standards/` into `docs/standards/` and coding-agent skills from `skills/<name>/` into `.claude/skills/inixiative-<name>/` as plain files (never symlinks), deleting stale files and unused `inixiative-*` skill folders while leaving repo-local skills untouched. Pass `--check` to verify drift without writing.

Both `/docs/standards/` and `/.claude/skills/inixiative-*/` are gitignored, and the git-guarded `scripts.prepare` written by `sync` refreshes them automatically on `bun install`. Every repo receives 6 universal docs (`CODE_STYLE.md`, `ENGINE_GLOBALS.md`, `ENGINEERING_DOCTRINE.md`, `GREAT_PROGRAMMER.md`, `NAMING_VOCABULARY.md`, `SKILL_AUTHORING.md`) and 16 universal skills (`catch-up`, `cleanup-scan`, `code-walkthrough`, `dont-be-lazy`, `improve-reviewer`, `labeling`, `no-slop-writing`, `reflecting-without-flinching`, `review-adversarial`, `review-cutouts`, `review-dedupe`, `review-naming`, `review-plan`, `review-subtractor`, `test-reviewer`, `worktrees`).

Opt into extra skill profiles in `package.json`:

```json
{
  "inixiative": {
    "profiles": ["app", "agentic"]
  }
}
```

- **`app`:** Adds `permissions-syntax-first`.
- **`agentic`:** Adds `experiment` and `probe`.

## Ratcheting checks

Three policy scanners enforce copy and code rules, each storing its allowlist and shrinking baseline under its own directory in `scripts/ci/`:

| Command | Ratchet directory | What it enforces |
| --- | --- | --- |
| `inixiative-config terms [dir] [--write-baseline]` | `scripts/ci/retired-terms/` | Scans Markdown, MDX, HTML, Astro files, and `package.json` `description` against 7 built-in rules: 6 apply to every scanned file, and 1 public-only rule (retired Foundry role names, rule ID `foundry-roles`) applies only to `README*.md`, `.html`/`.astro`/`.mdx` pages, and `package.json` `description`. All 7 rules skip `node_modules/`, `.git/`, `.worktrees/`, `fixtures/`, `rule-violations/`, changelogs, root `dist`/`build`/`coverage`/`tmp`, `.foundry/regions/`, and `scripts/ci/retired-terms/`. |
| `inixiative-config go-style [dir] [--write-baseline]` | `scripts/ci/go-style-errors/` | Parses non-test, non-bench, non-example, non-eval, non-generated, non-declaration `.ts`/`.tsx` source to flag `error-return` (`Error \| null`/`undefined`), `error-rethrow` (`const err = fn(); if (err) throw err`), and `ok-error-union` (`{ ok: true } \| { ok: false, error/errors }`), enforcing [`standards/CODE_STYLE.md`](./standards/CODE_STYLE.md). |
| `inixiative-config separated-keys [dir] [--write-baseline]` | `scripts/ci/separated-keys/` | Parses non-test, non-bench, non-example, non-eval, non-generated, non-declaration JS/TS source to flag raw `\u0000` / `\x00` / `\0` string and template literals (`raw-nul-separator`) so composite keys go through `separatedKey`, `separatedKeyParts`, and `KEY_SEPARATOR` from [`@inixiative/field-map`](https://github.com/inixiative/field-map) (which join and split NUL-delimited composite keys using one shared delimiter; regexes, `.includes`/`.indexOf`/`.lastIndexOf` guards, and hash `.update(...)` framing are ignored). |

All three scanners walk tracked and untracked non-ignored files in a git checkout, or every non-skipped file outside git. Both `go-style` and `separated-keys` resolve TypeScript from the target repo first and fall back to this package's copy (failing if neither provides the compiler API). Each new-hit finding prints its rule ID in parentheses followed by `→` and the fix (for example `go-style error in src/foo.ts:12: load returns Error | null (error-return) → throw the error directly instead of returning Error | null`); that ID is the `<rule>` field in `allow.txt` and `baseline.txt`. Each ratchet directory supports two tab-separated files:

- **`allow.txt`:** Permanent allowlist (`<rule>` rule ID globally, `<path>\t<rule>` for one file, or `<dir/>\t<rule>` for a directory prefix).
- **`baseline.txt`:** Pre-existing hits (`<path>\t<rule>\t<count>`) reported as warnings. Any hit above the count fails, and any count that drops also fails until updated, so baselines only shrink. Pass `--write-baseline` to create or shrink `baseline.txt` (it refuses to add new hits).

## CLI commands

The `inixiative-config` binary exposes ten subcommands. Strict argument parsing rejects unknown, repeated, or misplaced flags with exit code `2` before any work starts.

### Drift detection, syncing, and version manifest (`check`, `sync`, `scan`, `train`)

Excerpt of [`versions.json`](./versions.json) (truncated to representative entries), the bill of materials (BOM) for one coherent release set:

```json
{
  "bun": "1.4.4",
  "toolchain": {
    "@biomejs/biome": "2.5.2",
    "typescript": "6.0.3",
    "tsup": "8.5.1",
    "@types/bun": "1.4.4",
    "lefthook": "2.1.9"
  },
  "required": ["@biomejs/biome", "typescript", "@types/bun"],
  "ecosystem": { "@inixiative/config": "0.5.302", "@inixiative/globals": "0.1.0" },
  "agentic": { "@inixiative/signet": "0.38.0" },
  "consumers": { "inixiative/oracle": { "lanes": ["agentic"] } },
  "holds": {},
  "candidates": { "@inixiative/agent-session": "0.31.0" }
}
```

- **`bun`, `toolchain`, `required`:** Exact pins for the Bun runtime (`.bun-version` and `packageManager`) and the five toolchain packages. `required` lists the toolchain packages every repo must declare at its root (`lefthook` is checked separately for git repos).
- **`ecosystem` and `agentic`:** A lane is an ordered group of packages that `train` releases together; `ecosystem` holds the `primitives` lane's blessed package set (plus `@inixiative/config`), and `agentic` holds the `agentic` lane's blessed set (`primitives` ships first, and `agentic` builds on it).
- **`consumers`, `candidates`, `holds`:** Private consumer repos that follow the blessed sets without publishing, keyed by `owner/repo` (with `lanes` and optional `upstream` ordering; Template, Kingdom, and Tribe are not train consumers — each takes the blessed set with `sync` and its own full check), newly published candidate versions awaiting adoption, and holds that keep a breaking version line out of the blessed set until lifted.

Example `holds` entry (`holds` is empty when none apply):

```json
{
  "holds": {
    "@inixiative/json-rules": {
      "below": "5.0.0",
      "reason": "breaking lens change",
      "until": "consumers adopt 5.0",
      "owner": "platform"
    }
  }
}
```

Versions at or above `below` still publish when ahead of npm, but `train` never records, applies, or blesses them, and `check` refuses them (`until` and `owner` are optional); deleting the entry lifts the hold.

#### `check` and `sync`

`inixiative-config check [dir]` is read-only and exits `1` on any error (for example `✗ typescript ^5.9.0 → 6.0.3 (devDependencies)`). Without `--preset`, `check` and `sync` pick `react` when `react` is declared in `dependencies`, `devDependencies`, or `peerDependencies`, and `base` otherwise; `node` is never auto-detected (`--preset=node` selects `tsconfig/node.json`). `check` verifies six areas:

- **Toolchain and required packages:** Exact root pins for `toolchain` packages (rejecting declarations inside workspace members and duplicate copies in `bun.lock`), toolchain `peerDependencies` (`>=<major>.<minor>.0`), `"latest"` specs, `@inixiative/config` itself, and (in git repos) `lefthook` declared as devDependencies.
- **Lockfile and git hygiene:** `packageManager` and `.bun-version` matching `bun`, a tracked un-ignored `bun.lock` (rejecting legacy `bun.lockb`), and gitignored `tmp/`.
- **Scripts:** `typecheck`, `lint`, `test`, `check:all` (default `bun run typecheck && bun run lint && bun run test`), a bounded `check` script (`inixiative-config bounded -- bun run check:all`; see [Bounded check runner](#bounded-check-runner)), and a git-guarded `prepare` script (installing `lefthook` from the main checkout and syncing shared standards).
- **Config stubs:** `tsconfig.json`, `biome.json`, and `lefthook.yml` extending the shared presets.
- **`@inixiative/*` coherence:** Declared ranges and lockfile resolution across root and workspace members (supporting `npm:` aliases while skipping `workspace:`, `file:`, and `link:` specs). Ranges whose floor is already above the blessed version fail as errors (`... is ahead of blessed X; never lowered → record <pkg>@<floor> on its lane's train`) and are never lowered unless a hold covers that floor.
- **Standards and ratchets:** Verifies the [`standards`](#standards-and-skills-sync) copy (shared docs and skills are present, current, and gitignored; git repos only) plus [`terms`, `go-style`, and `separated-keys`](#ratcheting-checks).

`inixiative-config sync [dir]` applies every auto-fixable finding from `check` and `standards` (refusing a dirty git tree unless `--force` is passed). Unless `--no-install` is set, it removes stale workspace-member `node_modules` links when cleaning member toolchain entries, runs `bun install` (retrying with `--force` if a duplicate toolchain copy stays locked), and runs `bun update` in each declaring package directory for stale `@inixiative/*` locks.

#### `scan` and `train`

Pass `--lane=primitives` or `--lane=agentic` to restrict either command to one release lane; omit `--lane` to run `primitives` then `agentic`.

`inixiative-config release <package>@<version>` gets a merged, queued release out without running `train` yourself: it starts the [release conductor](docs/RELEASE-CONDUCTOR.md) as soon as it is free, waits until npm serves a config that lists the version, and exits `1` with the conductor's last message if the run ends without that. Run it from the config clone the train runs from.

- **`scan [root]`:** Discovers every lane package and consumer checkout under `root` (skipping linked git worktrees), fetches `origin`, warns on non-default branches and unmerged `origin/claude/*` branches, and runs `check`'s manifest inspection on each checkout, exiting `1` if any checkout drifted, is behind `origin`, or is missing or ambiguous.
- **`train [root]`:** Runs the dependency-ordered release cascade from a git checkout of `inixiative/config` (`bun src/cli.ts train ...`):
  1. **Checkout guard:** Outside `--dry-run`, refuses to run from a `bunx`/`npm` copy (with `--dry-run`, it warns and prints the plan).
  2. **Locks and origin check:** Outside `--dry-run`, takes `~/.inixiative/train.lock` and holds one slot from the machine check-slot pool ([Bounded check runner](#bounded-check-runner)); then fetches `origin` and refuses a config checkout that is dirty or behind `origin` (with `--dry-run`, it warns and continues).
  3. **Publish to `candidates`:** Walks each lane in dependency order, bumping ranges, re-locking, running each repo's check (2-hour, `24 GiB` backstop), publishing packages ahead of npm, waiting for npm's abbreviated install document to list the new version, and recording them under `candidates`.
  4. **Adoption branches:** A dependent whose check fails against candidates gets an isolated `train/adopt-<pkg>-<version>` worktree branch (running the dependent's own `train:adopt` `package.json` script if it declares one — a script that writes nothing marks the adoption incomplete immediately; the check after `train:adopt` is bounded by `--adopt-check-timeout`, default `1800` seconds, while `train:adopt` itself has no timeout).
  5. **Promote and ship config last:** Candidates accepted by every dependent promote into their lane, and `@inixiative/config` publishes last (running `check` once via `prepublishOnly`) and commits only after npm accepts the publish so no commit names a version npm lacks.
  6. **Push on demand:** Pushes commits and adoption branches only when `--push` is passed; a refused push on one repo is reported while the remaining repos still push.

Excerpt of `--dry-run` output:

```text
dry run: nothing is installed, written, committed, published or pushed
  [dry-run] would re-lock @inixiative/permissions and run its check
  [dry-run] would commit its package.json files + bun.lock in @inixiative/permissions
  [dry-run] would publish @inixiative/permissions@1.5.0 to npm (npm has 1.4.0)
  ...
  [dry-run] would write the candidates and blessings to versions.json
```

### Local port allocation (`ports`)

`inixiative-config ports [project]` reads [`ports.json`](./ports.json), where each project's port for a service equals `services[<service>] + projects[<project>] * blockSize` (`blockSize` is `100`). `ports.json` lists macOS AirPlay ports `5000` and `7000` as reserved, and the package's test suite fails if any project's port hits a reserved port or another project's port. For example, `template` (block `1`) uses `web=3100`, `api=8100`, and `postgres=5532`; `kingdom` (block `2`) uses `web=3200`, `api=8200`, `postgres=5632`, and `redis=6579`; `archive` (block `7`) uses `http=4700` and `postgres=6132`.

### Command and flag index

Run any command via `bunx @inixiative/config <command> ...` (`train` from a `bunx` copy works only with `--dry-run`):

| Command and flags | Section |
| --- | --- |
| `inixiative-config check [dir] [--preset=base\|node\|react]` | [`check` and `sync`](#check-and-sync) |
| `inixiative-config sync [dir] [--preset=base\|node\|react] [--force] [--no-install]` | [`check` and `sync`](#check-and-sync) |
| `inixiative-config standards [dir] [--check]` | [Standards and skills sync](#standards-and-skills-sync) |
| `inixiative-config scan [root] [--lane=primitives\|agentic]` | [`scan` and `train`](#scan-and-train) |
| `inixiative-config release <package>@<version>` | [`scan` and `train`](#scan-and-train) |
| `inixiative-config train [root] [--lane=primitives\|agentic] [--push] [--dry-run] [--adopt-check-timeout=<seconds>]` | [`scan` and `train`](#scan-and-train) |
| `inixiative-config ports [project]` | [Local port allocation](#local-port-allocation-ports) |
| `inixiative-config terms [dir] [--write-baseline]` | [Ratcheting checks](#ratcheting-checks) |
| `inixiative-config go-style [dir] [--write-baseline]` | [Ratcheting checks](#ratcheting-checks) |
| `inixiative-config separated-keys [dir] [--write-baseline]` | [Ratcheting checks](#ratcheting-checks) |
| `inixiative-config bounded [--minutes=40] [--memory-gb=12] [--wait-minutes=240] -- <command...>` | [Bounded check runner](#bounded-check-runner) |

## Theme CSS

All theme stylesheets express colors as raw HSL channels (`hsl(var(--app-primary))`, `hsl(var(--border) / .5)`), using `:root` for light mode and `.dark` on `<html>` for dark mode.

Apps load `public.css`, then `status.css`, then app styles. Marketing pages load `public.css`, `domains.css`, and `marketing.css` in order and set `class="marketing"` plus `data-domain` on the root element:

```css
@import "@inixiative/config/theme/public.css";
@import "@inixiative/config/theme/domains.css";
@import "@inixiative/config/theme/marketing.css";
```

```html
<html class="marketing" data-domain="building-blocks">
  <body>
    <!-- Nested elements can wear a different domain palette -->
    <a data-domain="governance">Governance</a>
  </body>
</html>
```

Four `data-domain` palettes (`agentic`, `building-blocks`, `governance`, `inixiative`) map onto the same four `--app-*` slots (`primary`, `secondary`, `tertiary`, `quaternary`) plus `--ring` in both light and dark themes. The package's test suite enforces WCAG AA contrast (`>= 4.5:1`) for every primary, tertiary, and quaternary accent on `--background` and `--card`, plus each accent's foreground on the accent. `marketing.css` scopes shared classes (for example `.eyebrow`, `.button`, `.button-secondary`, `.nav`, `.section`, `.card`, `.card-grid`, `.footer`, `.prose`) to `:where(.marketing)` inside `@layer components` so Tailwind utilities and unlayered page CSS override them; under `prefers-reduced-motion`, it zeros `--duration-fast`, `--duration-base`, `--duration-slow`, `--duration-scene`, and `--lift`, and disables `.status-dot[data-live]` animation outside `@layer components`.

## Reusable CI workflow

Library repos share one reusable GitHub Actions workflow:

```yaml
name: ci
on:
  push:
    branches: [main]
  pull_request:
jobs:
  ci:
    uses: inixiative/config/.github/workflows/lib-ci.yml@main
```

`lib-ci.yml` pins Bun from `.bun-version`, optionally caches a path via `cache-path` and `cache-key` inputs, installs with `bun install --frozen-lockfile`, runs `bunx inixiative-config check .`, and runs `bun run check`.

## Contributing

Contributions are welcome. Read the [contributing guide](https://github.com/inixiative/.github/blob/main/CONTRIBUTING.md) before you open a pull request. Aron Greenspan and the inixiative project own inixiative. You keep ownership of what you contribute and give them full rights to use it under the contributor agreement.

## License

MIT licensed. Bundled fonts under `theme/fonts/` are licensed under SIL OFL 1.1; see [`theme/fonts/LICENSES.md`](./theme/fonts/LICENSES.md).
