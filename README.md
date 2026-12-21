# @inixiative/config

> One of the [inixiative](https://www.inixiative.com) building blocks. Stop rediscovering what you need to build. See [all the projects](https://github.com/inixiative).

The shared toolchain and theme for the inixiative packages: tsconfig, Biome and tsup presets, the brand theme CSS, a version manifest (BOM), and a CLI. One `@inixiative/config` version names one set of `@inixiative/*` versions released and checked together. `check` fails CI when a repo drifts from that set (toolchain pins, ranges, a lockfile that resolves to another version), `sync` fixes the drift, and `train` publishes the packages in dependency order.

## Presets

| Export | Use |
| --- | --- |
| `@inixiative/config/tsconfig/base.json` | the shared compiler options (ESNext, bundler resolution, `strict`, `noEmit`, `verbatimModuleSyntax`, `types: ["bun"]`); `check` holds a repo's `tsconfig.json` to extending a `tsconfig/` preset |
| `@inixiative/config/tsconfig/node.json`, `tsconfig/react.json` | base plus `types: ["node"]` (picked only with `--preset=node`), or base plus the DOM libs and `jsx: react-jsx` (picked when the repo depends on `react`) |
| `@inixiative/config/biome/base.json`, `biome/react.json` | the Biome formatter (2 spaces, width 100, single quotes, trailing commas, semicolons) and lint rules; react adds `useExhaustiveDependencies` as a warning. `check` holds `biome.json` to extending base (and react for a react repo) |
| `@inixiative/config/lefthook/base.yml` | the shared pre-commit hooks (typecheck, Biome on staged TS files) that a repo's `lefthook.yml` extends |
| `@inixiative/config/tsup` | `node(options)` and `react(options)` tsup presets (`src/index.ts` to CJS + ESM with dts and sourcemaps; react externalises `react`, `react-dom` and `react/jsx-runtime`); options override the base, and `dts: true` keeps the TS 6.0 fix below |
| `@inixiative/config/versions.json`, `ports.json` | the BOM and the local port registry, both below |
| `@inixiative/config/theme/public.css` | the brand: base, `--app-*` slots, status (`--success` / `--warning` / `--error`), UI (incl. `--shadow`) and type tokens, plus `@font-face` for Bricolage Grotesque, Instrument Sans and JetBrains Mono |
| `@inixiative/config/theme/status.css` | the thread/work status layer (`--status-problem / attention / working / queued / done / idle / archived`) and the badge layer, for apps that show agent work |
| `@inixiative/config/theme/domains.css` | four palettes on one structure, set with `data-domain="agentic \| building-blocks \| governance \| inixiative"` on any element; they nest |
| `@inixiative/config/theme/marketing.css` | the marketing grammar: fluid type scale, spacing and section rhythm, container and gutter, radius, elevation and motion tokens (zeroed under `prefers-reduced-motion`), and the shared classes inside `.marketing` (`eyebrow` + `status-dot`, `button` / `button-secondary` / `text-link`, `nav`, `brand`, `section`, `card`, `card-grid`, `footer`, `prose`, all in `@layer components` so Tailwind utilities and unlayered page CSS override them) |
| `@inixiative/config/theme/fonts/*` | the latin variable fonts `public.css` loads (SIL OFL 1.1, texts in `theme/fonts/LICENSES.md`) |

Apps load `public.css`, then `status.css`, then their own CSS. Marketing pages load `public.css`, `domains.css`, then `marketing.css` (after template's `theme.css` where an app has it: `[data-domain]` ties `:root`/`.dark` on specificity, so load order decides), and put `class="marketing" data-domain="…"` on the page root. Light is `:root`; dark is the `.dark` class on `<html>`. Values are HSL channels: `hsl(var(--app-primary))`, `hsl(var(--border) / .5)`. The fonts load from `./fonts/` relative to `public.css`, so serve the folder as it ships. `demo/marketing.html` (not shipped) shows every domain, the type scale, buttons, sections and long-form prose; open it from a checkout.

### Domain palettes

Each palette fills the same four slots; marketing CSS reads the slots directly (`--app-primary`), because template's `--primary` is resolved once on `:root` and does not follow a nested `data-domain`. The primary is the page's one accent (CTA, eyebrow, wordmark stop). Tertiary and quaternary appear only where they mean something (agentic: blue = shared, pink = Signet). `inixiative` is neutral ink; its secondary, tertiary and quaternary are the agentic, building-blocks and governance primaries, so each door on the hub can wear its domain. Long-form reading (`.prose`) is set for the light theme.

Contrast as text on the background (light `#f6f7f2`, dark ink `#0b1014`); the test holds every accent at 4.5:1 or more on the background and the card, and each accent's foreground on the accent.

| Domain | Slot | Light | on `#f6f7f2` | Dark | on ink |
| --- | --- | --- | --- | --- | --- |
| agentic | primary | `#466713` | 6.08 | `#c8f77e` | 15.53 |
| agentic | tertiary (shared) | `#1e69b8` | 5.18 | `#94c8ff` | 10.89 |
| agentic | quaternary (Signet) | `#a33e84` | 5.45 | `#f1b7e2` | 11.48 |
| building-blocks | primary (amber) | `#955104` | 5.64 | `#faba4c` | 11.10 |
| building-blocks | tertiary (teal) | `#0c6d6e` | 5.69 | `#51d6cd` | 10.79 |
| building-blocks | quaternary (brick) | `#ae3f29` | 5.51 | `#f9a18b` | 9.56 |
| governance | primary (violet) | `#613bba` | 6.86 | `#c0a7fb` | 9.25 |
| governance | tertiary (jade) | `#12684e` | 6.26 | `#66d6ad` | 10.73 |
| governance | quaternary (rose) | `#a92d42` | 6.21 | `#fba7b8` | 10.31 |
| inixiative | primary (ink) | `#0d1317` | 17.37 | `#eff2ed` | 16.93 |

Apps load the theme from this package at runtime, so it is a runtime `dependency` of theirs. To keep that cheap this package has no runtime dependencies and every peer is optional; a test holds both.

## versions.json (the BOM)

One version of `@inixiative/config` names one coherent state of the inixiative packages:

- `bun`: blessed runtime, written to `.bun-version` and `packageManager`
- `toolchain`: exact pins for `@biomejs/biome`, `typescript`, `tsup`, `@types/bun`, `lefthook`
- `required`: toolchain packages every repo must carry (biome, typescript, `@types/bun`; lefthook is required through the lefthook check instead)
- `ecosystem`: the primitives lane's blessed, mutually-verified `@inixiative/*` set, plus this package
- `agentic`: the agentic lane's blessed set
- `consumers`: private repos that follow the blessed sets but never publish, keyed by GitHub `owner/repo`: `lanes` names the lanes each consumes, `upstream` the repo it syncs from. Template, Kingdom and Tribe are not consumers: a release neither waits for them nor moves them. Each takes the blessed set when its own work wants it, with `sync` and its full check
- `candidates`: published lane versions newer than their blessed one, waiting for every dependent to adopt them (see `train`); absent when there are none
- `holds`: lane packages kept below a version, keyed by package (see Holds below); absent when there are none

```jsonc
"consumers": {
  "inixiative/oracle": { "lanes": ["agentic"] }
}
```

A lane is a release cascade with its own blessed set. `primitives` (globals, field-map, json-rules, permissions, transitions, rules-builder, prisma-map, atlas, gloss, api-client) ships first; `agentic` (signet → archive, signet → kcp, signet → integrations, infra, agent-session → foundry-core → foundry → foundry-acp) builds on the primitives' blessed set and never the reverse. `check` holds every repo to the union of all lanes, so a repo that mixes both answers to both.

TypeScript 6.0 notes, discovered by this repo's fixture suite:

- TS 6.0 no longer auto-includes `node_modules/@types`, so `base.json` sets `types: ["bun"]` and `@types/bun` is required.
- tsup's dts build trips TS 6.0's `baseUrl` deprecation; the tsup presets scope `ignoreDeprecations: "6.0"` to the dts build only.

## CLI

```
bunx @inixiative/config check [dir] [--preset=base|node|react]
bunx @inixiative/config sync  [dir] [--preset=...] [--force] [--no-install]
bunx @inixiative/config standards [dir] [--check]
bunx @inixiative/config scan  [root] [--lane=primitives|agentic]
bunx @inixiative/config train [root] [--lane=primitives|agentic] [--push] [--dry-run] [--adopt-check-timeout=<seconds>]
bunx @inixiative/config ports [project]
bunx @inixiative/config terms [dir] [--write-baseline]
bunx @inixiative/config go-style [dir] [--write-baseline]
bunx @inixiative/config separated-keys [dir] [--write-baseline]
bunx @inixiative/config bounded [--minutes=40] [--memory-gb=12] [--wait-minutes=240] -- <command…>
```

`train` is the one command not run through `bunx`: run it from a git checkout of this repo (`bun src/cli.ts train …` there), because it refuses to train from a bunx or npm copy (see train).

### ports

`ports` prints each project's local ports from `ports.json` (also exported as `@inixiative/config/ports.json`). A project's port for a service is the service's usual default plus 100 times the project's block, so no two projects collide. Zealot alone sits at block 0, the defaults (Aron, 2026-10-20: it already runs there); every other project is off the defaults: template is block 1, kingdom 2, monorepo 3, foundry 5, oracle 6 and archive 7 (block 4 is free). Archive serves HTTP on 4700 with Postgres on 6132; Kingdom has web 3200, API 8200, Postgres 5632, Redis 6579. Reserved ports (macOS AirPlay on 5000 and 7000) are never assigned. Give a new project the next free block (never 0), and a new kind of service its usual default; the tests fail on any collision.

### check

`check` is read-only and exits non-zero on drift; run it in CI after a frozen-lockfile install. It verifies toolchain pins (declared once, at the root, pinned exactly: a workspace member declaring one is an error, and `bun.lock` must resolve each only to its pin, with no second copy), toolchain peer ranges (they must admit the pin and no older major; `sync` writes `>=<pin major>.<pin minor>.0`), `"latest"` ranges, `packageManager`/`.bun-version`, legacy `bun.lockb`, a committed (tracked, un-ignored) `bun.lock`, a gitignored `tmp/` (scratch space; `sync` adds `/tmp/*`, which keeps re-included files tracked), required scripts (`typecheck`/`lint`/`test`), the `check` script's shape (it runs `check:all` through `bounded`, see below), lefthook (dep + `lefthook.yml` extending the shared hooks + `prepare` script; git repos only), stub `extends`, presence of this package, and for every `@inixiative/*` dependency (in the root or any workspace member, of either lane) that the declared range admits the blessed version and the lockfile resolves to it (the stale-lockfile class). A package with a candidate (one no hold covers) also accepts the candidate and anything between: a range admitting either passes, and so does a lock from the blessed version up to the candidate. A range that does not admit the blessed version is rewritten to `^<blessed>`, except an exact pin, which stays exact and moves to the blessed version. A range that does not admit the blessed version or the candidate and whose floor is above the blessed version is never lowered (the highest floor of an `||` range counts): it names a release the repo already relies on that its lane has not recorded or adopted yet (published outside a train, by the other lane's consumer moving first, or between the blessed version and a candidate), and lowering it would take away code the repo already uses. `check` reports it as an error (`ecosystem-ahead`, "record X on its lane's train") with no fix, and the lane's next train records the release. The one exception is a hold: a range at or above a held version is rewritten down to the blessed one, since pulling consumers off the held line is what the hold is for. An npm alias (`"@inixiative/session-archive": "npm:@inixiative/archive@^0.2.1"`) is held to its target's blessed version and rewritten as an alias; `workspace:`, `file:` and `link:` ranges are a repo linking itself and are left alone.

### bounded

`bounded -- <command>` runs a repo's full check in a machine-wide check slot, inside a time limit and a memory ceiling. Every repo's `check` script is `inixiative-config bounded -- bun run check:all`, with the repo's own chain in `check:all`; `check` flags a repo whose script is anything else and `sync` rewrites it, moving the old chain to `check:all`; when both scripts already hold a chain, or `check` names `bounded` in another way, `sync` leaves them and the finding says to settle them by hand (limits of its own, `--minutes=`, `--memory-gb=`, `--wait-minutes=`, may sit before the `--`). So the full check is always plain `bun run check`. Never wrap it in `lockf … ~/.foundry/check.lock`, the command sessions used before 2026-11-21: `lockf` would hold the lock `bounded` then waits for, so a `bounded` started under one refuses at once (exit 2) and says to run the check plain. `bun run check:all` is the chain with no lock and no limits: for CI images and for looking at one failure, never for the full check on a shared machine. The `--` is required; everything after it reaches the command untouched.

- **Machine slots.** One to three checks can run, depending on CPU and memory. Set `INIXIATIVE_CHECK_SLOTS` to 1–8 to override. Each slot uses a kernel lock under `~/.foundry`, starting with `check.lock`. The kernel releases it on exit. A job that cannot get a slot before `--wait-minutes` expires returns 75.
- **Time limit.** After `--minutes` (default 40, counted from when it holds the lock) the command's whole process group is stopped: SIGTERM, then SIGKILL ten seconds later. Exit 124.
- **Memory ceiling.** It adds up the memory of the group, compressed pages included (`top`'s MEM on macOS; RSS from `ps` elsewhere, or when `top` gives nothing in 3 s), and stops the group past `--memory-gb` (default 12). Exit 137. The last line names the bound, the peak and the process holding the most.
- **Both limits are read every ten seconds**, so a command can overrun either by up to that long.
- **Nothing outlives it.** When the command ends, whatever it left running in its group is stopped. When `bounded` gets SIGINT, SIGTERM or SIGHUP it stops the group, which frees the lock. When `bounded` itself is killed, a watcher inside the group kills the group at once, whether the command is running or still waiting for the lock.
- **What escapes.** A process that leaves the group (`setsid`, a detached spawn, a container started through Docker) is neither stopped nor counted.
- **Nested.** A `bounded` started under another (`INIXIATIVE_BOUNDED` set) takes no lock, since the outer one holds it, and keeps its own time limit and the lower memory ceiling. **In CI** (`CI` set) the command runs as it is: one check per runner, under the runner's limits.
- **Exit codes** otherwise are the command's own: 127 when it does not exist, 128 plus the signal when a signal ended it.

Why (Aron, 2026-11-19: "We should definitely make something that stops that from happening"): on 2026-11-18/19 a Foundry test looped to 23 GB twice; its ten-minute tool timeout only moved it to the background, and it thrashed a 64 GB machine until its owner was told. The same night three to five full checks ran at once from different sessions: the machine's load was a median 31 with one check running, 118 with two or three and 264 with four or more (`~/.foundry/evals/probes/2026-11-19-foundry-load/`). RSS would not have caught the loop: the system had compressed it to 4 to 9 GB of RSS while its footprint was 23 GB.

The train runs every repo's check through `bounded` (the re-lock check, the check after `train:adopt` with `--adopt-check-timeout` as its time limit, and this package's own, which its `npm publish` runs under `bounded`'s default limits), so a train's checks queue behind a session's and behind each other, a hung check's whole process group is stopped, and time spent waiting for the lock is not counted as check time. Outside `--adopt-check-timeout` the train's own limits are a loose backstop (two hours, 24 GB); it runs a repo's `check:all`, the chain itself, so those limits are the ones that apply (a repo still without `check:all` runs its `check`).

### Supervising experiments and tests

Call `await boundCommand(name)` from `@inixiative/config/boundCommand` before starting work in a Bun script. A second invocation with the same name in the same working directory exits 75. Choose a name that identifies the work without credentials. The parent cleans the job's private temporary directory on exit and before the next run. An optional `cleanup(job)` hook can reclaim labelled external resources under the same lock. Keep persistent results outside `TMPDIR`.

To cover a direct `bun test` on macOS or Linux, add `preload = ["@inixiative/config/boundedTest"]` under `[test]` in the repo's `bunfig.toml`. All filters share one job per working directory. CI keeps runner limits. For a hosted worker use `runBounded` from `@inixiative/config/bounded` with an abort signal and a supervisor outside the job. Use `lock: false` when another mechanism owns admission.

The experiment supervisor samples the process group about once a second and logs first, peak and last bytes. Sustained growth above 64 MiB triggers a warning. Investigate repeatable growth after warm-up. A warning alone does not prove a leak, and brief spikes can escape sampling.

### Retired terms

`check` also runs the **retired-terms** rule (alone: `terms`), which keeps public copy from rotting back to names the project retired. It reads text people read, never code identifiers: every Markdown, MDX, HTML and Astro file a repo tracks, and each `package.json` `description`. Fixtures, changelogs (history records the rename), `node_modules`, generated Warden regions (`.foundry/regions/`; fix their source docs) and root `dist`, `build`, `coverage` and `tmp` are skipped. The rule runs in `check` and `terms` only; `scan`, `sync` and the train are about package drift and don't run it. The list lives in `src/retiredTerms.ts`, each term with the word to use instead, and comes from the workspace CLAUDE.md "Dead concepts" and the copy brief's "Retired words":

| Term | Checked in | Use instead |
| --- | --- | --- |
| Kastle, Castle (capitalised) | every doc | Kingdom, owner, integration or Signet |
| `RuntimeInstallation`, `kingdom_runtime_` | every doc | a Signet enrollment |
| `signetDemo`, `medicalQuestionStep` | every doc | nothing; demos live in template-workbench |
| `kingdom-workspace`, `foundry-lab`, `native-candidate` | every doc | the canonical repos |
| foundry-oracle | every doc | Foundry and Oracle, two products |
| Cartographer, Librarian, Artificer, Steward (capitalised) | READMEs, package descriptions, site pages only | say what it does: Wardens remind your agent of what already exists; your agent decides |

Left out on purpose, because a pattern would flag mostly legitimate text: "medical" (the doctor's-visit story is allowed in marketing), "Connection" and `connectionId` (WebSocket and database connections; Foundry's viewer has a live per-socket `connectionId`), "principal" (the permissions README's glossary word for any holder, job titles, the principal–agent problem), and "Cursor as a runtime" or "token savings" (a phrase can't tell a claim from a comparison).

Per repo, in `scripts/ci/retired-terms/` (the same shape as template's doc-freshness rule):

- `allow.txt` for legitimate uses: `<term>` allows it everywhere, `<path>\t<term>` in one file, or under a directory when the path ends in `/` (a retired-names table, a history doc). Stale copy never goes here.
- `baseline.txt` for uses that predate the rule, `<path>\t<term>\t<count>`: reported as one warning, not failed. A use beyond the count fails, and so does a count that dropped (lower or delete the line), so the baseline only shrinks. `terms --write-baseline` writes it when there is none, and later only to shrink it: it refuses to add a use.

### Go-style errors

`check` also runs the **go-style-errors** rule (alone: `go-style`), which enforces `standards/CODE_STYLE.md` §5 mechanically across non-test TypeScript source (`*.ts`, `*.tsx`; tests, benches, examples, evals, fixtures, generated code and `.d.ts` files are skipped). It parses each file with the target repo's `typescript` compiler and flags three Go-style error patterns:

| Rule | Flags | Use instead |
| --- | --- | --- |
| `error-return` | functions returning `Error \| null` / `Error \| undefined` (explicit type, `Promise<...>`, or returning `new *Error(...)` alongside `null`/`undefined`) | throw the error directly |
| `error-rethrow` | `const err = fn(...); if (err) throw err` (or `err !== null` / `err !== undefined`) | have the called function throw directly |
| `ok-error-union` | functions or type aliases returning `{ ok: true, ... } \| { ok: false, error/errors: ... }` (excluding `validate*` / `Validation*`) | return the value directly and throw on failure |

Per repo, `scripts/ci/go-style-errors/` uses the same `allow.txt` and shrinking `baseline.txt` (`go-style --write-baseline`) ratchet as `retired-terms`. The scan is syntactic (no typechecker): non-`Error` types named `*Error` or wire envelopes that legitimately use `{ ok: true } | { ok: false, error }` belong in `allow.txt`, and classes not ending in `Error` are caught via `error-rethrow` at their call sites. Repos not using `lib-ci.yml` can invoke `bunx inixiative-config go-style .` from their own CI rules.

### Separated keys

`check` also runs the **separated-keys** rule (alone: `separated-keys`), which enforces `standards/CODE_STYLE.md` §3 mechanically across non-test JS/TS source (`*.ts`, `*.tsx`, `*.js`, `*.jsx`, `*.mts`, `*.mjs`, `*.cts`, `*.cjs`). It parses each file with `typescript` and flags raw `\u0000` / `\x00` / `\0` string or template literals (`raw-nul-separator`) so composite keys go through `separatedKey` / `separatedKeyParts` / `KEY_SEPARATOR` from `@inixiative/field-map` (or nested `Map`s / structured objects).

Regex literals (`/[\u0000-\u001f]/`), escaped regex source strings (`'\\u0000-\\u007f'`), NUL-byte input guards (`.includes('\0')`, `.indexOf('\0')`, `.lastIndexOf('\0')`), cryptographic `.update(...)` framing (e.g. git `blob <n>\0`), and `@inixiative/field-map`'s canonical `src/separatedKey.ts` are not flagged. Legitimate NUL-delimited I/O such as `git ls-files -z` belongs in `scripts/ci/separated-keys/allow.txt`, and existing codebases ratchet down via `scripts/ci/separated-keys/baseline.txt` (`separated-keys --write-baseline`).

### standards

`standards` materializes shared craft/methodology docs (`standards/*.md` → `docs/standards/`) and shared skills (`skills/<name>/` → `.claude/skills/inixiative-<name>/`) as plain, legible Markdown files (never symlinks) so every coding agent and harness discovers them natively without manual cross-repo backports. Both `/docs/standards/` and `/.claude/skills/inixiative-*/` are gitignored so committed repo-local skills (e.g. `integration-map`) stay tracked untouched, and `scripts.prepare` runs `inixiative-config standards` on `bun install` so every clone, worktree, and config bump refreshes them automatically and removes any stale/unused files or dropped `inixiative-*` skills.

Every repo receives the universal docs (`GREAT_PROGRAMMER.md`, `ENGINEERING_DOCTRINE.md`, `CODE_STYLE.md`, `ENGINE_GLOBALS.md`, `NAMING_VOCABULARY.md`, `SKILL_AUTHORING.md`) and universal skills (`catch-up`, `cleanup-scan`, `improve-reviewer`, `test-reviewer`, `review-adversarial`, `review-cutouts`, `review-subtractor`, `review-dedupe`, `review-naming`, `review-plan`, `no-slop-writing`, `code-walkthrough`, `reflecting-without-flinching`, `labeling`, `worktrees`). Repos opt into extra skill profiles in `package.json`:

```json
"inixiative": {
  "profiles": ["app", "agentic"]
}
```

- `app`: adds `permissions-syntax-first`
- `agentic`: adds `experiment`, `probe`

Pass `--check` to verify drift without writing. Open `standards/` directly in Obsidian to read or edit from one place.

### sync

`sync` applies every fix (deleting member toolchain entries and their stale member links), re-locks via `bun install` (`--force` when a second toolchain copy survives), and runs `bun update` on stale `@inixiative/*` entries in the directory that declares them. It refuses to run on a dirty working tree without `--force`. The react preset is inferred from a `react` dependency; override with `--preset`. Missing scripts are filled with defaults; existing script bodies are never touched.

### scan

`scan` runs `check` across every inixiative checkout under a root directory, for every lane or just the one `--lane` names. Targets are derived from the BOM: lane packages match by package name (the root package or any workspace member, so a monorepo such as foundry is found by the packages it publishes), and consumers match by their `origin` GitHub repo. Directory names and local layout never need declaring: scan looks at each child of the root and one level into a child without a `package.json` (a workspace folder such as `team-workspace/`). Linked git worktrees are other sessions' branches and never targets; when several clones claim one package or repo, only those with an `origin` remote count, a clone directly under the root wins over one nested in a workspace folder, and if that still leaves more than one the target is reported ambiguous rather than guessed. Origin is the truth, not the checkout: scan fetches per repo and fails on checkouts behind origin (their findings describe a stale tree), fails when a BOM entry has no checkout at all, warns when a checkout sits on a non-default branch (its findings describe the branch, not what ships), and lists unmerged `claude/*` session branches.

### train

`train` is the release cascade, run from a git checkout of this repo; it refuses to train from a copy that isn't one (a bunx or npm cache). One train at a time per machine: it takes one machine-wide lock, `~/.inixiative/train.lock`, shared by every clone, worktree and lane, and refuses to start while another train holds it, naming the holder and the lock path. The lock is created atomically and records the holder's pid, hostname and process start time. A lock is stale, and taken over, when its process is gone, its pid now belongs to a different process, or the file can't be parsed. A lock from another host is never judged stale; if its train is gone, delete the file. The lock is released on exit and on SIGINT, SIGTERM or SIGHUP. `--dry-run` takes no lock. It walks every lane in order (primitives, then agentic), or only the lane `--lane` names. Origin is the truth: it refuses to run from a config checkout behind origin or with uncommitted changes, and it fast-forwards clean checkouts to origin before working (dirty or diverged repos still skip). It only ships the default branch: a checkout on a feature branch is skipped whole: never re-locked, committed to, or published from.

Lanes stand alone. A lane with a package missing a checkout, or claimed by ambiguous checkouts, does not run; a lane whose own check (not one against candidates, below), commit or publish fails stops there: what it already published stays a candidate, and none of its candidates is blessed that run. Neither holds back the other lane. Within a lane it walks checkouts in dependency order; per checkout it: bumps `@inixiative/*` ranges to the blessed sets with their candidates in place (never lowering one that is ahead of them, unless a hold covers it; see `check`) → re-locks → runs the repo's `check` → commits only its own changes (`package.json` files + `bun.lock`) → publishes each lane package whose local version is ahead of npm, in dependency order, and waits until the registry's install document, the one `bun install` reads, names it (up to 15 minutes, since npm holds new versions for processing) → records it as a candidate in the BOM.

Blessing is two-phase, so a dependent that needs work never deadlocks a release:

1. **Candidate.** A published version is recorded under `candidates`, and the config release that ends the train carries it, so `check` in any repo's CI accepts it from then on.
2. **Adopt.** A repo (lane checkout or consumer) whose check fails against the candidates it was moved onto doesn't stop the train. Its checkout is put back as it was, and the train opens `train/adopt-<pkg>-<version>` in a worktree (the repo's own `worktree:create <base> <branch>` when it declares one, so a template-based repo gets its slot's databases, released with its `worktree:destroy`; otherwise a temporary linked worktree; either way with the repo's ignored `.env*` files copied in where missing): the same bump and re-lock, then the repo's `train:adopt` script if its package.json declares one (Foundry's re-records cassettes with `bun run test:live`), and a commit. The train stages its own writes (the package.json files and `bun.lock`) before `train:adopt` runs and captures what the script wrote as it exits. A script that passes and writes nothing leaves the adoption incomplete at once: the check that just failed would only fail again. Otherwise that output joins the commit only if the script passed and the repo's `check` then passes with it in place, within `--adopt-check-timeout` seconds (default 1800; a timeout is a failure). That check runs against the config release the train started from, before the branch is re-locked onto the new one. Anything the check itself writes is never committed. Otherwise the adoption is **incomplete**: the commit is the re-lock alone (`chore: adopt <label> (incomplete)`, with a `Train-Adopt: incomplete (<reason>)` trailer), and the script's output, edits to owned files included, is saved on `<branch>-output`, one commit on top of it, which `--push` pushes beside the branch. Later trains read the trailer, keep reporting the branch as incomplete, and print what to run to finish it: `bun run train:adopt && bun run check` on the branch, then a commit with the trailer `Train-Adopt: complete`. A repo that declares no `train:adopt` gets the re-lock alone. `--dry-run` never fails a check, so for each repo moving onto candidates it prints how an adoption would be decided. The branch is then re-locked onto the new config release so its CI judges it against the candidates. `--push` pushes the branch; the train opens no PR. A lane checkout that adopts publishes nothing this run. A consumer that passes against candidates commits on its default branch, like any other passing repo. If the adoption's commit is refused (its hooks typecheck), the branch is deleted and the summary says to adopt by hand.
3. **Promote.** At the end of each run a candidate is blessed (moved into its lane's section) unless something holds it: its lane stopped; a repo has an adoption branch for it that is not yet on its default branch (opened this run, incomplete, unmerged, or committed but never pushed); or a repo that declares it was not walked to an outcome this run (another lane's checkout, a skipped or failed one, a consumer without a checkout). A later train finds a waiting adoption branch and opens nothing new; once it merges, the repo is on the candidate and the train promotes it. A candidate every dependent already accepts is blessed in the run that published it. An adoption branch abandoned without merging holds its candidates until it is deleted; the next train that moves that repo deletes it.

The summary lists what was blessed, every candidate with what holds it (an incomplete adoption is marked so), every hold with its reason, and each pending adoption branch.

### Holds

A hold keeps a package's breaking line out of the blessed set while its dependents can't take it yet, without stopping the package's own releases or anyone else's. The BOM has no holds today; this one (signet 0.12, held until Kingdom's grants cutover) is an example from an earlier release:

```jsonc
"holds": {
  "@inixiative/signet": {
    "below": "0.12.0",
    "reason": "0.12 breaks the grants contract that prod Kingdom (0.11) speaks",
    "until": "the Kingdom grants cutover", // optional
    "owner": "inixiative-bf"               // optional: who lifts it
  }
}
```

Every version at or above `below` is held; versions below it ride the train as usual, so a patch on the old line is still recorded and blessed. A held version:

- still publishes when the package's local version is ahead of npm, and is never recorded;
- is never rediscovered as a candidate when it is already on npm at the local version;
- is never applied or blessed when it is already recorded under `candidates`: no lane checkout or consumer is moved onto it, and it stays where it is;
- is never accepted by `check`, which holds the package to its blessed version and any candidate below the hold, and rewrites a range at or above the hold down to the blessed version (the only case where a range is lowered).

`scan` and the train's summary print each hold with its reason, and name a held candidate as not applied. Lifting a hold is deleting its entry: the next train records the held version found on npm at the local version (or applies the held candidate) and adopts it like any other.

### Publishing, consumers and the config release

A root package publishes with `npm publish`; a workspace member is packed with `bun pm pack`, which rewrites `workspace:` ranges to the versions being released, and the tarball is published with `npm publish`, so OTP prompts pass through either way. A package already on npm at its local version but neither blessed nor a candidate (published by hand, or by a train whose lane later failed) becomes a candidate on the next run, unless a hold covers that version. Likewise, an `@inixiative/config` version committed ahead of npm is published by the next run, even when it blesses nothing new.

Consumers run once, after every selected lane, upstreams first, against the full blessed set: a consumer of both lanes ends coherent with both whichever lane ran. They get the same bump → re-lock → `check`, never a publish, and a passing re-lock is committed on their default branch, as a lane repo's is. Only a consumer that fails against candidates gets a branch (an adoption, above).

A train never leaves a checkout dirty or off its default branch. It only works in a checkout it found clean, so a checkout that then fails is reset to HEAD (tracked and untracked files; ignored ones such as node_modules and `.env` stay) and re-installed from its lockfile. Every branch it makes is committed in a temporary worktree, removed when the train exits.

When anything was recorded or blessed it then ships this package last, so the BOM names the new state: bumps its own patch version if npm already has the current one, blesses that version in the BOM, brings the `test/fixtures` consumers onto the blessed set, publishes (its `prepublishOnly` runs the one `check`), commits. A publish that fails puts its files back at HEAD, so no commit names a version npm lacks; the next run finds what this one recorded on npm. Then every checkout the train re-locked (lane packages and consumers on their default branch, adoption branches in their worktrees) is re-locked onto that new `@inixiative/config` and committed, so none is left pinning the previous release. It never pushes unless asked: pass `--push` to push every repo it committed to and each adoption branch, then delete every other `train/*` branch, local and on origin, in each repo it moved (that repo is now on the whole target, so they are superseded). A push one repo refuses is reported and the rest still go; that repo keeps its `train/*` branches. It opens no PRs. Without `--push` it prints the commands. Its worktrees, and the temporary dirs that hold them, are removed however the run ends. `--dry-run` walks the same plan and prints each step it would take (range rewrites, re-locks and checks, commits, adoption branches, publishes, BOM blessings, pushes) without running any of them; it only fetches and reads git state and `npm view`.

### Flags and division of labor

Each command accepts only its own flags. An unknown or misplaced flag (`--dryrun`, `--push` on `sync`) is a usage error and exits 2 before anything runs.

Division of labor: this CLI owns the toolchain set, `@inixiative/*` version coherence, stubs, and lockfile format. Renovate owns everything else plus bumping `@inixiative/config` itself, and must be fenced off the toolchain packages.

## CI

Every lib repo gets a two-line caller workflow:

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

`lib-ci.yml` pins bun from `.bun-version`, optionally restores and saves one cache (inputs `cache-path` and `cache-key`, for a fixture a suite downloads; off when `cache-path` is empty), installs with `--frozen-lockfile` (kills the stale-lockfile class), runs `inixiative-config check .` (retired terms, Go-style errors, and separated keys included), then the repo's own `bun run check`. A repo that doesn't use `lib-ci.yml` (template, Kingdom, Oracle, agent-session, gloss, Tribe) adopts these checks by running `bunx inixiative-config terms .` / `bunx inixiative-config go-style .` / `bunx inixiative-config separated-keys .` from its own CI rules.

## Release flow

One agent runs every train: the release conductor, a Foundry schedule on this repo. Its charter is [`docs/RELEASE-CONDUCTOR.md`](docs/RELEASE-CONDUCTOR.md). Every other session stops at "merged, row written" in `~/code/inixiative/RELEASE-QUEUE.md` and never runs `train` or merges a PR here.

Two lanes, each publishing in dependency order, with config last:

- **primitives:** for example globals → field-map → json-rules → permissions → transitions → rules-builder, plus prisma-ddl and prisma-raw-where (both on globals), prisma-map (retiring into field-map), atlas, gloss and api-client (the code for calling an API, no inixiative dependencies; integrations and infra in the agentic lane build on it). Consumers: template, kingdom.
- **agentic:** signet, kcp (the Kingdom CLI proxy, on signet), integrations (the public provider catalog, on signet), infra (stateless hosting drivers, no inixiative dependencies), archive and agent-session, then foundry-core → foundry → foundry-acp (foundry depends on archive), built on the primitives' blessed set. foundry-core, foundry and foundry-acp publish from the foundry monorepo's `packages/core`, `packages/foundry` and `packages/acp`. Consumers: oracle (a private leaf), kingdom, template (for integrations; its `init` moves onto infra in INFRA-050).

A release is `train` (or `train --lane=agentic` to leave the primitives alone): bump the package's version on its default branch, then run the train. `train` automates the whole walk, this package and the consumer bumps included. Downstream repos pick up toolchain changes via `sync`.
