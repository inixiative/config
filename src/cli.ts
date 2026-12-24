import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { type CommandLine, parseCommandLine, UsageError } from './args';
import {
  boundedVerdict,
  checkLockPath,
  DEFAULT_BOUNDS,
  exitCodeOf,
  holdCheckLock,
  INSIDE_BOUNDED,
  LOCK_WAIT_EXIT_CODE,
  lockWrapperAbove,
  runBounded,
  TIME_LIMIT_EXIT_CODE,
} from './bounded';
import { checkGoStyleErrors, writeGoStyleErrorsBaseline } from './goStyleErrors';
import {
  acquireTrainLock,
  activeCandidates,
  adoptionTarget,
  blessedVersions,
  type Checkout,
  compare,
  declaredDependencies,
  type Finding,
  holdLines,
  holdOf,
  holdTrainLock,
  inspect,
  isConfigCheckout,
  LANES,
  type Lane,
  laneOf,
  laneSection,
  loadManifest,
  ownVersion,
  packageRoot,
  processStart,
  promoteCandidates,
  staleUpdates,
  trainLockPath,
  trainPlan,
  writeManifest,
} from './lib';
import { type Project, portsFor, projects } from './ports';
import { isServedByRegistry } from './registry';
import { isReleased, whyNotReleased } from './release';
import { checkRetiredTerms, writeRetiredTermsBaseline } from './retiredTerms';
import { checkSeparatedKeys, writeSeparatedKeysBaseline } from './separatedKeys';
import { inspectStandards, resolveStandardsProfiles, syncStandards } from './standards';

// Automated check/install/git spawns never inherit stdin, so a child test or tool
// cannot hang waiting on a TTY prompt (only `npm publish` keeps stdin for OTP).
const NON_INTERACTIVE_STDIO: ['ignore', 'inherit', 'inherit'] = ['ignore', 'inherit', 'inherit'];

let commandLine: CommandLine;
try {
  commandLine = parseCommandLine(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof UsageError)) throw error;
  console.error(`✗ ${error.message}`);
  console.error(
    'Usage: inixiative-config check [dir] [--preset=base|node|react]\n       inixiative-config sync [dir] [--preset=base|node|react] [--force] [--no-install]\n       inixiative-config standards [dir] [--check]\n       inixiative-config scan [root] [--lane=primitives|agentic]\n       inixiative-config train [root] [--lane=primitives|agentic] [--push] [--dry-run] [--adopt-check-timeout=<seconds>]\n       inixiative-config release <package>@<version>\n       inixiative-config ports [project]\n       inixiative-config terms [dir] [--write-baseline]\n       inixiative-config go-style [dir] [--write-baseline]\n       inixiative-config separated-keys [dir] [--write-baseline]\n       inixiative-config bounded [--minutes=40] [--memory-gb=12] [--wait-minutes=240] -- <command…>',
  );
  process.exit(2);
}
const { command, positionals, preset: presetFlag, dryRun, adoptCheckTimeout } = commandLine;
const dir = resolve(command === 'bounded' ? '.' : (positionals[0] ?? '.'));

if (command === 'bounded') {
  // CI runs one check per runner under the runner's limits: the command runs as it is.
  if (process.env.CI) {
    const [file, ...args] = positionals;
    const ran = spawnSync(file ?? '', args, { stdio: NON_INTERACTIVE_STDIO });
    if (ran.error) {
      console.error(`✗ bounded: the command did not start: ${ran.error.message}`);
      process.exit(127);
    }
    process.exit(exitCodeOf(ran.status, ran.signal));
  }
  const { minutes, memoryGb, waitMinutes } = commandLine.bounds;
  const bounds = {
    seconds: minutes === undefined ? DEFAULT_BOUNDS.seconds : minutes * 60,
    memoryBytes: memoryGb === undefined ? DEFAULT_BOUNDS.memoryBytes : memoryGb * 2 ** 30,
    waitSeconds: waitMinutes === undefined ? DEFAULT_BOUNDS.waitSeconds : waitMinutes * 60,
  };
  if (!process.env[INSIDE_BOUNDED] && lockWrapperAbove(checkLockPath())) {
    console.error(
      `✗ bounded: this check was started under a lockf or flock on ${checkLockPath()}, which holds the lock the check waits for. Run it plain: \`bun run check\` queues by itself.`,
    );
    process.exit(2);
  }
  // A `bounded` under another keeps its own limits; the outer one holds the lock.
  const outcome = await runBounded(positionals, { bounds, lock: !process.env[INSIDE_BOUNDED] });
  const verdict = boundedVerdict(outcome, bounds);
  if (verdict) console.error(verdict);
  process.exit(outcome.code);
}

if (command === 'ports') {
  const project = positionals[0];
  if (project !== undefined && !projects.includes(project as Project)) {
    console.error(`✗ unknown project: ${project} (${projects.join(', ')})`);
    process.exit(2);
  }
  for (const name of project ? [project as Project] : projects)
    console.log(
      `${name}: ${Object.entries(portsFor(name))
        .map(([service, port]) => `${service}=${port}`)
        .join(' ')}`,
    );
  process.exit(0);
}
const lanes: Lane[] = commandLine.lane ? [commandLine.lane] : [...LANES];

const manifest = loadManifest();

if (command === 'release') {
  const [, name = '', version = ''] = /^(@?[^@]+)@(.+)$/.exec(positionals[0] ?? '') ?? [];
  if (!laneOf(manifest, name)) {
    console.error(
      `✗ release takes a package a lane ships and its version, e.g. @inixiative/signet@1.2.3; got ${positionals[0] ?? 'nothing'}`,
    );
    process.exit(2);
  }
  if (!isConfigCheckout(packageRoot)) {
    console.error(`✗ run release from the config clone the train runs from, not ${packageRoot}`);
    process.exit(2);
  }
  const stopped = await whyNotReleased(() => isReleased(name, version)).catch(
    (error: Error) => error.message,
  );
  if (stopped) console.error(`✗ ${name}@${version} is not released: ${stopped}`);
  else
    console.log(
      `✓ ${name}@${version} is released — repos accept it from @inixiative/config@${ownVersion()}`,
    );
  process.exit(stopped ? 1 : 0);
}

const report = (findings: Finding[]): number => {
  for (const finding of findings) {
    console.log(`${finding.level === 'error' ? '✗' : '⚠'} ${finding.message}`);
  }
  const errors = findings.filter((finding) => finding.level === 'error').length;
  const warnings = findings.length - errors;
  console.log(
    findings.length === 0
      ? '✓ in sync'
      : `${errors} error${errors === 1 ? '' : 's'}, ${warnings} warning${warnings === 1 ? '' : 's'}`,
  );
  return errors;
};

if (process.versions.bun && process.versions.bun !== manifest.bun) {
  console.log(`⚠ running bun ${process.versions.bun}, blessed is ${manifest.bun} (bun upgrade)`);
}

const git = (cwd: string, ...gitArgs: string[]) =>
  spawnSync('git', gitArgs, { cwd, encoding: 'utf8' as const });

const behindOrigin = (cwd: string): number => {
  const behind = git(cwd, 'rev-list', '--count', 'HEAD..@{upstream}');
  return behind.status === 0 ? Number(behind.stdout.trim()) : 0;
};

const staleCheckoutFindings = (cwd: string): Finding[] => {
  git(cwd, 'fetch', '--quiet');
  const behind = behindOrigin(cwd);
  return behind > 0
    ? [
        {
          level: 'error',
          message: `checkout is ${behind} commit${behind === 1 ? '' : 's'} behind origin — local state is stale, pull before trusting findings`,
        },
      ]
    : [];
};

const unmergedSessionBranches = (cwd: string): string[] => {
  const branches = git(
    cwd,
    'branch',
    '-r',
    '--no-merged',
    '@{upstream}',
    '--list',
    'origin/claude/*',
  );
  if (branches.status !== 0) return [];
  return branches.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
};

const offDefaultBranch = (cwd: string): { branch: string; main: string } | null => {
  const branch = git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD');
  if (branch.status !== 0) return null;
  const head = git(cwd, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD');
  const main = head.status === 0 ? head.stdout.trim().replace(/^origin\//, '') : 'main';
  const current = branch.stdout.trim();
  return current === main ? null : { branch: current, main };
};

const standardsFindingsFor = (targetDir: string): Finding[] => {
  const pkgPath = join(targetDir, 'package.json');
  if (!existsSync(pkgPath) || !existsSync(join(targetDir, '.git'))) return [];
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
    name?: string;
    inixiative?: { profiles?: unknown };
  };
  return inspectStandards(targetDir, pkg, packageRoot, { gitRepo: true });
};

if (command === 'check') {
  const { findings } = inspect(dir, manifest, presetFlag);
  process.exit(
    report([
      ...findings,
      ...standardsFindingsFor(dir),
      ...checkRetiredTerms(dir).findings,
      ...checkGoStyleErrors(dir).findings,
      ...checkSeparatedKeys(dir).findings,
    ]) > 0
      ? 1
      : 0,
  );
}

if (command === 'standards') {
  const pkgPath = join(dir, 'package.json');
  if (!existsSync(pkgPath)) {
    console.error(`✗ no package.json in ${dir}`);
    process.exit(1);
  }
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as {
    name?: string;
    inixiative?: { profiles?: unknown };
  };
  if (pkg.name === '@inixiative/config') {
    console.log('✓ @inixiative/config owns standards/ and skills/ directly');
    process.exit(0);
  }
  if (commandLine.checkOnly) {
    const findings = inspectStandards(dir, pkg, packageRoot, {
      gitRepo: existsSync(join(dir, '.git')),
    });
    process.exit(report(findings) > 0 ? 1 : 0);
  }
  const { profiles, error } = resolveStandardsProfiles(pkg);
  if (error) {
    console.error(`✗ ${error}`);
    process.exit(1);
  }
  try {
    const { written, removed } = syncStandards(dir, packageRoot, profiles);
    if (written.length === 0 && removed.length === 0) {
      console.log('✓ standards in sync');
    } else {
      const parts = [
        written.length > 0 ? `${written.length} updated` : null,
        removed.length > 0 ? `${removed.length} unused removed` : null,
      ].filter(Boolean);
      console.log(`✓ standards synced (${parts.join(', ')})`);
    }
  } catch (err) {
    console.error(`✗ ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
  process.exit(0);
}

if (command === 'terms' || command === 'go-style' || command === 'separated-keys') {
  const ratchet =
    command === 'terms'
      ? { check: checkRetiredTerms, writeBaseline: writeRetiredTermsBaseline, noun: 'uses' }
      : command === 'go-style'
        ? { check: checkGoStyleErrors, writeBaseline: writeGoStyleErrorsBaseline, noun: 'hits' }
        : {
            check: checkSeparatedKeys,
            writeBaseline: writeSeparatedKeysBaseline,
            noun: 'hits',
          };
  if (commandLine.writeBaseline) {
    const { written, refused } = ratchet.writeBaseline(dir);
    if (refused.length > 0) {
      console.error(
        `✗ the baseline only shrinks; fix these ${ratchet.noun} (or allow a legitimate one):`,
      );
      for (const entry of refused) console.error(`  ${entry}`);
      process.exit(1);
    }
    console.log(`wrote ${written} baseline entr${written === 1 ? 'y' : 'ies'}`);
    process.exit(0);
  }
  process.exit(report(ratchet.check(dir).findings) > 0 ? 1 : 0);
}

const laneLabel = (checkout: Checkout): string =>
  checkout.consumer
    ? `consumer of ${checkout.consumer.lanes.join(' + ')}`
    : `${checkout.lane} lane`;

if (command === 'scan') {
  const plan = trainPlan(dir, manifest, lanes);
  const checkouts = [...plan.lanes.flatMap((lane) => lane.checkouts), ...plan.consumers];
  if (checkouts.length === 0) {
    console.error(`✗ no ecosystem repos found under ${dir}`);
    process.exit(1);
  }
  const missing = [...plan.lanes.flatMap((lane) => lane.missing), ...plan.missingConsumers];
  const ambiguous = [...plan.lanes.flatMap((lane) => lane.ambiguous), ...plan.ambiguousConsumers];
  const drifted: string[] = [];
  for (const [name, version] of Object.entries(activeCandidates(manifest))) {
    console.log(`candidate: ${name}@${version} (blessed ${blessedVersions(manifest)[name]})`);
  }
  for (const line of holdLines(manifest)) console.log(line);
  for (const checkout of checkouts) {
    console.log(`\n${checkout.name} — ${checkout.dir} (${laneLabel(checkout)})`);
    const off = offDefaultBranch(checkout.dir);
    const branchFindings: Finding[] = off
      ? [
          {
            level: 'warn',
            message: `checkout is on ${off.branch}, not ${off.main} — findings reflect the branch, not what ships`,
          },
        ]
      : [];
    const findings = [
      ...branchFindings,
      ...staleCheckoutFindings(checkout.dir),
      ...inspect(checkout.dir, manifest).findings,
    ];
    if (report(findings) > 0) drifted.push(checkout.name);
    for (const branch of unmergedSessionBranches(checkout.dir)) {
      console.log(`⚠ unmerged session branch: ${branch}`);
    }
  }
  if (missing.length > 0) console.error(`\n✗ no checkout found for: ${missing.join(', ')}`);
  for (const entry of ambiguous) {
    console.error(`✗ ambiguous checkouts for ${entry.key}: ${entry.dirs.join(', ')}`);
  }
  console.log(
    `\nscanned ${checkouts.length} repos (${lanes.join(' + ')}): ${drifted.length === 0 ? 'all in sync' : `${drifted.length} drifted (${drifted.join(', ')})`}${missing.length > 0 ? `, ${missing.length} missing` : ''}${ambiguous.length > 0 ? `, ${ambiguous.length} ambiguous` : ''}`,
  );
  process.exit(drifted.length > 0 || missing.length > 0 || ambiguous.length > 0 ? 1 : 0);
}

/** Thrown to stop one lane (or one consumer) without stopping the train. */
class Abort extends Error {}
/** A repo's own check failed: against candidates it moved onto, that repo adopts them on a branch. */
class CheckFailed extends Abort {}

if (command === 'train') {
  /**
   * Every write the train makes — installs, checks, file edits, commits, branches, publishes,
   * pushes — goes through here. A dry run prints what it would do and returns `planned`.
   */
  const effect = <T>(description: string, planned: T, run: () => T): T => {
    if (!dryRun) return run();
    console.log(`  [dry-run] would ${description}`);
    return planned;
  };
  if (dryRun) console.log('dry run: nothing is installed, written, committed, published or pushed');

  if (!isConfigCheckout(packageRoot)) {
    const message = `this config (${packageRoot}) is not a git checkout of inixiative/config — run the train from a clone, never a bunx or npm copy`;
    if (!dryRun) {
      console.error(`✗ ${message}`);
      process.exit(1);
    }
    console.log(`⚠ ${message}`);
  }

  if (!dryRun) {
    const path = trainLockPath();
    const lock = acquireTrainLock(path, {
      pid: process.pid,
      hostname: hostname(),
      processStart: processStart(process.pid),
      startedAt: new Date().toISOString(),
      lanes,
      root: dir,
      checkout: packageRoot,
    });
    if (!lock.ok) {
      const { pid, hostname: host, startedAt, lanes: held, root, checkout } = lock.heldBy;
      console.error(
        `✗ another train is running (pid ${pid} on ${host}, lanes ${held.join(' + ')}, root ${root}, from ${checkout}, since ${startedAt}) — wait for it to finish; one train at a time. If that train is truly gone, delete ${lock.path}`,
      );
      process.exit(1);
    }
    const stale = lock.reclaimed;
    if (stale?.reason === 'corrupt') {
      console.log(
        `⚠ took over a corrupt train lock at ${path} (unparsable: ${JSON.stringify(stale.contents)})`,
      );
    } else if (stale) {
      console.log(
        `⚠ took over a stale train lock (pid ${stale.holder.pid} ${stale.reason === 'gone' ? 'is gone' : 'now belongs to another process'})`,
      );
    }
    holdTrainLock(lock.release);
    if (!process.env[INSIDE_BOUNDED] && !(await holdCheckLock())) {
      console.error(
        `✗ gave up waiting for the machine's check lock (${checkLockPath()}); the train needs it for every repo's check`,
      );
      process.exit(LOCK_WAIT_EXIT_CODE);
    }
  }

  git(packageRoot, 'fetch', '--quiet');
  if (behindOrigin(packageRoot) > 0) {
    if (!dryRun) {
      console.error(
        '✗ this config checkout is behind origin — its blessed set is stale; pull first',
      );
      process.exit(1);
    }
    console.log('⚠ this config checkout is behind origin — the plan uses a stale blessed set');
  }
  // As `ready` holds every other repo: the train commits these files, or puts them back at HEAD.
  const edited = git(packageRoot, 'status', '--porcelain', '--untracked-files=no').stdout.trim();
  if (edited) {
    if (!dryRun) {
      console.error(
        `✗ this config checkout has uncommitted changes — commit them first:\n${edited}`,
      );
      process.exit(1);
    }
    console.log('⚠ this config checkout has uncommitted changes — a real train refuses to start');
  }
  const plan = trainPlan(dir, manifest, lanes);
  if (plan.lanes.every((lane) => lane.checkouts.length === 0) && plan.consumers.length === 0) {
    console.error(`✗ no ecosystem repos found under ${dir}`);
    process.exit(1);
  }

  /** Versions published (or found on npm) this run and recorded as candidates. */
  const recorded: string[] = [];
  const skipped: string[] = [];
  const failed: string[] = [];
  const failedLanes = new Set<Lane>();
  const committed = new Set<string>();
  /** Adoption branches to push. No PR: the branch is the record, and blessing waits on its merge. */
  const adoptionBranches: { dir: string; branch: string; output?: string }[] = [];
  /**
   * Repos whose default branch is not yet on candidates they use — each holds those candidates
   * back from blessing: an adoption branch opened this run or waiting from an earlier one, an
   * adoption the train could not commit, or a repo this run never verified.
   */
  const waiting: {
    name: string;
    dir: string;
    moving: string[];
    state: 'opened' | 'incomplete' | 'unmerged' | 'unpushed' | 'failed' | 'unverified';
    branch?: string;
    /** Why an incomplete adoption is incomplete, as its `Train-Adopt` trailer says. */
    reason?: string;
  }[] = [];
  /** Checkouts this run walked to an outcome; every other repo is unverified. */
  const walked = new Set<string>();
  /** Linked worktrees the train committed branches in, removed however it ends. */
  const worktrees: { repo: string; path: string; tooling: boolean }[] = [];
  /** A repo's own `worktree:destroy` frees what its `worktree:create` allocated (databases, ports). */
  const removeWorktree = ({ repo, path, tooling }: (typeof worktrees)[number]) => {
    if (tooling) {
      spawnSync('bun', ['run', 'worktree:destroy', basename(path), '--force'], {
        cwd: repo,
        stdio: NON_INTERACTIVE_STDIO,
      });
    } else {
      git(repo, 'worktree', 'remove', '--force', path);
      // The worktree sits one level inside its own `inixiative-train-*` dir.
      rmSync(dirname(path), { recursive: true, force: true });
    }
  };
  process.on('exit', () => {
    for (const entry of worktrees.splice(0)) removeWorktree(entry);
  });
  /** What repos move onto: the blessed sets with every candidate in place. */
  const target = () => adoptionTarget(manifest);

  /** Default branch, clean, fast-forwarded to origin — or skipped with the reason printed. */
  const ready = (checkout: Checkout): boolean => {
    const porcelain = git(checkout.dir, 'status', '--porcelain');
    if (porcelain.status !== 0) {
      console.log('⚠ not a git checkout — skipping');
      return false;
    }
    const off = offDefaultBranch(checkout.dir);
    if (off) {
      console.log(
        `⚠ on ${off.branch}, not ${off.main} — the train only ships the default branch, skipping`,
      );
      return false;
    }
    if (porcelain.stdout.trim().length > 0) {
      console.log('⚠ dirty working tree — commit your work first, skipping');
      return false;
    }
    git(checkout.dir, 'fetch', '--quiet');
    for (const branch of unmergedSessionBranches(checkout.dir)) {
      console.log(`⚠ unmerged session branch: ${branch} — a bump may be hiding there`);
    }
    const behind = behindOrigin(checkout.dir);
    if (behind > 0) {
      const localOnly = git(checkout.dir, 'rev-list', '--count', '@{upstream}..HEAD');
      if (localOnly.status === 0 && Number(localOnly.stdout.trim()) > 0) {
        console.log('⚠ diverged from origin — reconcile first, skipping');
        return false;
      }
      const merged = effect(
        `fast-forward to origin (+${behind}); the plan below reflects the local tree`,
        true,
        () => git(checkout.dir, 'merge', '--ff-only', '@{upstream}').status === 0,
      );
      if (!merged) {
        console.log('⚠ fast-forward to origin failed — reconcile first, skipping');
        return false;
      }
      if (!dryRun) {
        console.log(`↓ fast-forwarded to origin (+${behind})`);
        checkout.pkg = JSON.parse(readFileSync(join(checkout.dir, 'package.json'), 'utf8'));
      }
    }
    return true;
  };

  /** Bump ecosystem ranges to the blessed set; report whether anything moved or the lock is stale. */
  const bumpRanges = (checkout: Checkout) => {
    const inspection = inspect(checkout.dir, target());
    const bumps = inspection.findings.filter((finding) => finding.kind === 'ecosystem-range');
    for (const bump of bumps) console.log(`  ${bump.message}`);
    if (bumps.length > 0) {
      effect(
        `rewrite ${bumps.length} ecosystem range(s) to the blessed set and its candidates`,
        undefined,
        () => {
          for (const bump of bumps) bump.fix?.();
          inspection.flush();
        },
      );
    }
    return {
      inspection,
      bumped: bumps.length > 0,
      staleLock: inspection.findings.some((finding) => finding.kind === 'stale-lock'),
    };
  };

  /**
   * A repo's own check, run as the machine's one full check (`bounded`): its lock, and the whole
   * process group stopped at `seconds` or at the backstop. It runs the chain, `check:all`, so the
   * train's limits are the ones that apply; a repo still without one runs its `check`.
   */
  const runRepoCheck = (cwd: string, seconds = 2 * 60 * 60) => {
    const { scripts } = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
    };
    return spawnSync(
      process.execPath,
      [
        process.argv[1] ?? '',
        'bounded',
        `--minutes=${seconds / 60}`,
        '--memory-gb=24',
        '--',
        'bun',
        'run',
        scripts?.['check:all'] ? 'check:all' : 'check',
      ],
      { cwd, stdio: NON_INTERACTIVE_STDIO },
    ).status;
  };

  /** Re-lock onto the blessed set and, unless told otherwise, run the repo's own check. */
  const relockAndCheck = (checkout: Checkout, check = true) =>
    effect(`re-lock ${checkout.name}${check ? ' and run its check' : ''}`, undefined, () => {
      // bun caches registry manifests, so a version the train just published can look missing.
      const install = (...flags: string[]) =>
        spawnSync('bun', ['install', ...flags], {
          cwd: checkout.dir,
          stdio: NON_INTERACTIVE_STDIO,
        }).status === 0;
      if (!install() && !install('--no-cache')) {
        throw new Abort(`bun install failed in ${checkout.name}`);
      }
      for (const { cwd, names } of staleUpdates(
        checkout.dir,
        inspect(checkout.dir, target()).findings,
      )) {
        spawnSync('bun', ['update', ...names], {
          cwd,
          stdio: NON_INTERACTIVE_STDIO,
        });
      }
      if (check && runRepoCheck(checkout.dir) !== 0) {
        throw new CheckFailed(`check failed in ${checkout.name}`);
      }
    });
  /**
   * Checkouts and branches this train brought onto the blessed set; they follow this package's
   * own release. `onBranch` ones are worktrees of a review or adoption branch, never pushed as main.
   */
  const followers: { checkout: Checkout; onBranch: boolean }[] = [];

  /**
   * Put a failed checkout back at HEAD: `ready()` found it clean, so anything in it now is the
   * train's (rewritten ranges, a re-lock, files its check generated). node_modules follows the lock.
   */
  const restore = (checkout: Checkout) =>
    effect(`restore ${checkout.name} to HEAD`, undefined, () => {
      if (git(checkout.dir, 'status', '--porcelain').stdout.trim() === '') return;
      git(checkout.dir, 'reset', '--quiet', '--hard', 'HEAD');
      git(checkout.dir, 'clean', '--quiet', '-fd');
      spawnSync('bun', ['install', '--frozen-lockfile'], {
        cwd: checkout.dir,
        stdio: NON_INTERACTIVE_STDIO,
      });
    });

  /** The candidates a checkout's ranges or lockfile would move onto. */
  const movesOf = (checkout: Checkout): string[] => {
    const candidates = activeCandidates(manifest);
    const names = inspect(checkout.dir, target()).findings.flatMap((finding) =>
      (finding.kind === 'ecosystem-range' || finding.kind === 'stale-lock') &&
      finding.target &&
      finding.target in candidates
        ? [finding.target]
        : [],
    );
    return [...new Set(names)].sort();
  };

  const adoptionBranch = (moving: string[]): string =>
    `train/adopt-${moving.map((name) => `${name.replace(/^@inixiative\//, '')}-${manifest.candidates?.[name]}`).join('-')}`;

  /** Commits `ref` carries beyond HEAD, or null when there is no such ref. */
  const ahead = (cwd: string, ref: string): number | null => {
    if (git(cwd, 'rev-parse', '--verify', '--quiet', ref).status !== 0) return null;
    return Number(git(cwd, 'rev-list', '--count', `HEAD..${ref}`).stdout.trim());
  };

  /** The side branch an incomplete adoption's `train:adopt` output is saved on. */
  const outputBranch = (branch: string) => `${branch}-output`;

  /**
   * Why the adoption on `ref` is incomplete, or null when it is not: the newest `Train-Adopt`
   * trailer among the commits `ref` carries beyond HEAD. The train writes `incomplete (<reason>)`;
   * whoever finishes the branch by hand commits `Train-Adopt: complete`.
   */
  const incompleteReason = (cwd: string, ref: string): string | null => {
    const newest = git(
      cwd,
      'log',
      '--format=%(trailers:key=Train-Adopt,valueonly,separator=%x2C)',
      `HEAD..${ref}`,
    )
      .stdout.split('\n')
      .map((value) => value.trim())
      .find(Boolean);
    if (!newest?.startsWith('incomplete')) return null;
    return /\((.*)\)/.exec(newest)?.[1] ?? 'no reason recorded';
  };

  /**
   * An earlier train committed this adoption and it hasn't reached the default branch: wait for
   * it rather than redo it. A branch that was never pushed is reported as such; one the train
   * committed without `train:adopt`'s output is reported as incomplete, with what to run.
   */
  const pendingAdoption = (checkout: Checkout, moving: string[]): boolean => {
    if (moving.length === 0) return false;
    const branch = adoptionBranch(moving);
    const remote = ahead(checkout.dir, `refs/remotes/origin/${branch}`);
    const local = ahead(checkout.dir, `refs/heads/${branch}`);
    if (!remote && !local) return false;
    walked.add(checkout.dir);
    const reason = incompleteReason(
      checkout.dir,
      remote ? `refs/remotes/origin/${branch}` : `refs/heads/${branch}`,
    );
    if (reason) {
      const output = outputBranch(branch);
      const saved = [`refs/heads/${output}`, `refs/remotes/origin/${output}`].some(
        (ref) => git(checkout.dir, 'rev-parse', '--verify', '--quiet', ref).status === 0,
      );
      console.log(`⏳ adopting ${moving.join(', ')} on ${branch} — incomplete (${reason})`);
      console.log(
        `  finish it: on ${branch}, run \`bun run train:adopt && bun run check\`, commit what it wrote with \`git commit --trailer 'Train-Adopt: complete'\`, and push${saved ? `; the last train's output is on ${output}` : ''}`,
      );
      waiting.push({
        name: checkout.name,
        dir: checkout.dir,
        moving,
        state: 'incomplete',
        branch,
        reason,
      });
      return true;
    }
    const state = remote ? 'unmerged' : 'unpushed';
    console.log(
      `⏳ adopting ${moving.join(', ')} on ${branch} — ${state === 'unmerged' ? 'waiting for it to merge' : 'never pushed: push it'}`,
    );
    waiting.push({ name: checkout.name, dir: checkout.dir, moving, state, branch });
    return true;
  };

  /**
   * A linked worktree of `checkout` on a new branch from HEAD; the checkout itself never moves.
   * The repo's ignored env files come along, at any depth (git leaves them behind), so scripts such as
   * `train:adopt` find the same credentials and settings as in the checkout.
   */
  const worktree = (checkout: Checkout, branch: string): Checkout => {
    // A repo with its own worktree tooling (template, Kingdom, Tribe) forbids hand-made worktrees:
    // its `worktree:create <base> <branch>` allocates the slot's databases and env, under
    // `.worktrees/<branch with / as ->`.
    const tooling = !!checkout.pkg.scripts?.['worktree:create'];
    const path = tooling
      ? join(checkout.dir, '.worktrees', branch.replaceAll('/', '-'))
      : join(mkdtempSync(join(tmpdir(), 'inixiative-train-')), basename(checkout.dir));
    const created = tooling
      ? spawnSync('bun', ['run', 'worktree:create', defaultBranch(checkout.dir), branch], {
          cwd: checkout.dir,
          stdio: NON_INTERACTIVE_STDIO,
        }).status === 0 && existsSync(path)
      : git(checkout.dir, 'worktree', 'add', '--quiet', '-b', branch, path, 'HEAD').status === 0;
    if (!created) throw new Abort(`could not create ${branch} in ${checkout.name}`);
    worktrees.push({ repo: checkout.dir, path, tooling });
    const envFiles = git(
      checkout.dir,
      'ls-files',
      '--others',
      '--ignored',
      '--exclude-standard',
      '--',
      ':(glob)**/.env*',
    )
      .stdout.split('\n')
      .filter(
        (file) =>
          /(^|\/)\.env[^/]*$/.test(file) && !/(^|\/)(node_modules|\.worktrees)\//.test(file),
      );
    for (const file of envFiles) {
      if (existsSync(join(path, file))) continue;
      mkdirSync(dirname(join(path, file)), { recursive: true });
      writeFileSync(join(path, file), readFileSync(join(checkout.dir, file)));
    }
    return { ...checkout, dir: path };
  };

  /** Drop a branch whose commit failed, so no later train waits on a branch with nothing in it. */
  const dropBranch = (checkout: Checkout, branch: string) => {
    const entry = worktrees.find(
      (tree) => tree.repo === checkout.dir && currentBranch(tree.path) === branch,
    );
    if (entry) {
      removeWorktree(entry);
      worktrees.splice(worktrees.indexOf(entry), 1);
    }
    git(checkout.dir, 'branch', '-D', branch);
  };

  const defaultBranch = (cwd: string): string => offDefaultBranch(cwd)?.main ?? currentBranch(cwd);

  /**
   * What `train:adopt` wrote in `cwd`, as a tree: the index (the train's own staged writes) plus
   * every file the step changed, added or deleted since. Null when it wrote nothing.
   */
  const captureOutput = (cwd: string): string | null => {
    const changed = [
      ...git(cwd, 'diff', '--name-only', '-z').stdout.split('\0'),
      ...git(cwd, 'ls-files', '--others', '--exclude-standard', '-z').stdout.split('\0'),
    ].filter(Boolean);
    if (changed.length === 0) return null;
    const scratch = mkdtempSync(join(tmpdir(), 'inixiative-train-'));
    try {
      const env = { ...process.env, GIT_INDEX_FILE: join(scratch, 'index') };
      const step = (...args: string[]) => {
        const result = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
        if (result.status !== 0) {
          throw new Abort(`git ${args[0]} failed capturing train:adopt's output`);
        }
        return result.stdout.trim();
      };
      step('read-tree', git(cwd, 'write-tree').stdout.trim());
      step('add', '-A', '--', ...changed);
      return step('write-tree');
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  };

  /** How an adoption is decided, for the dry-run preview and the adoption's own step. */
  const adoptionPlan = (script: string | undefined, output: string) =>
    script
      ? `re-lock, run train:adopt, then the check — complete if both pass, else incomplete with the re-lock only and train:adopt's output saved on ${output}`
      : 're-lock and commit';

  /** A dry run never fails a check, so it says what an adoption would do if one did. */
  const previewAdoption = (checkout: Checkout, moving: string[]) => {
    if (!dryRun || moving.length === 0) return;
    const branch = adoptionBranch(moving);
    console.log(
      `  [dry-run] would, if its check fails against the candidates, open ${branch} in ${checkout.name}: ${adoptionPlan(checkout.pkg.scripts?.['train:adopt'], outputBranch(branch))}`,
    );
  };

  /**
   * A repo that fails against candidates adopts them on `train/adopt-<pkg>-<version>`: re-lock in
   * a worktree and run its `train:adopt` script if it declares one (Foundry re-records cassettes).
   * The train's own writes (package.json files, bun.lock) are staged before the step runs, and
   * what the step wrote is captured as it exits. Only if it passed and the repo's check then
   * passes (within `--adopt-check-timeout`) does the commit take that output; otherwise the
   * commit is the re-lock alone, marked incomplete by its `Train-Adopt` trailer so later trains
   * keep saying so, and the output is saved on `<branch>-output`. `--push` pushes both and opens
   * no PR. The candidates stay unblessed until the branch merges and a later train finds the repo
   * on them.
   */
  const adopt = (checkout: Checkout, moving: string[]) => {
    const branch = adoptionBranch(moving);
    const output = outputBranch(branch);
    const label = moving.map((name) => `${name}@${manifest.candidates?.[name]}`).join(', ');
    const script = checkout.pkg.scripts?.['train:adopt'];
    try {
      const outcome = effect(
        `open ${branch} in ${checkout.name}: ${adoptionPlan(script, output)}`,
        { reason: null as string | null, saved: false },
        () => {
          const branchCheckout = worktree(checkout, branch);
          let reason: string | null = null;
          let saved = false;
          try {
            const { inspection } = bumpRanges(branchCheckout);
            relockAndCheck(branchCheckout, false);
            const owned = [...inspection.packagePaths, 'bun.lock'].filter((path) =>
              existsSync(join(branchCheckout.dir, path)),
            );
            if (git(branchCheckout.dir, 'add', '--', ...owned).status !== 0) {
              throw new Abort(`git add failed on ${branch} in ${checkout.name}`);
            }
            let produced: string | null = null;
            if (script) {
              const adopted =
                spawnSync('bun', ['run', 'train:adopt'], {
                  cwd: branchCheckout.dir,
                  stdio: NON_INTERACTIVE_STDIO,
                }).status === 0;
              produced = captureOutput(branchCheckout.dir);
              const leftOut = `its output is left out; ${branch} carries the re-lock only and needs work before it merges`;
              if (!adopted) {
                reason = 'train:adopt failed';
                console.log(`⚠ train:adopt failed in ${checkout.name} — ${leftOut}`);
              } else if (!produced) {
                reason = 'check failed, and train:adopt changed nothing';
                console.log(
                  `⚠ train:adopt changed nothing in ${checkout.name}, so its check would fail again — ${branch} carries the re-lock only and needs work before it merges`,
                );
              } else {
                const check = runRepoCheck(branchCheckout.dir, adoptCheckTimeout);
                if (check !== 0) {
                  reason = 'check failed after train:adopt';
                  console.log(
                    check === TIME_LIMIT_EXIT_CODE
                      ? `⚠ check timed out after ${adoptCheckTimeout}s in ${checkout.name} after train:adopt — ${leftOut}`
                      : `⚠ check still fails in ${checkout.name} after train:adopt — ${leftOut}`,
                  );
                }
              }
              if (!reason && produced) git(branchCheckout.dir, 'read-tree', produced);
            }
            const message = reason
              ? [
                  '-m',
                  `chore: adopt ${label} (incomplete)`,
                  '-m',
                  `Train-Adopt: incomplete (${reason})`,
                ]
              : ['-m', `chore: adopt ${label}`];
            const commit = spawnSync('git', ['commit', ...message], {
              cwd: branchCheckout.dir,
              stdio: NON_INTERACTIVE_STDIO,
            });
            if (commit.status !== 0) {
              throw new Abort(
                `commit failed on ${branch} in ${checkout.name} (its hooks reject the adoption)`,
              );
            }
            if (reason && produced) {
              const saving = spawnSync(
                'git',
                [
                  'commit-tree',
                  produced,
                  '-p',
                  'HEAD',
                  '-m',
                  `train:adopt output for ${branch} (${reason}), not adopted`,
                ],
                { cwd: branchCheckout.dir, encoding: 'utf8' },
              );
              saved =
                saving.status === 0 &&
                git(branchCheckout.dir, 'branch', '-f', output, saving.stdout.trim()).status === 0;
              console.log(
                saved
                  ? `  its output is saved on ${output} (git -C ${checkout.dir} diff ${branch} ${output})`
                  : `✗ could not save train:adopt's output on ${output} in ${checkout.name}`,
              );
            }
            // What the commit left out goes now; nothing of a failed step outlives the commit.
            git(branchCheckout.dir, 'reset', '--quiet', '--hard', 'HEAD');
            git(branchCheckout.dir, 'clean', '--quiet', '-fd');
          } catch (error) {
            dropBranch(checkout, branch);
            git(checkout.dir, 'branch', '-D', output);
            throw error;
          }
          followers.push({ checkout: branchCheckout, onBranch: true });
          return { reason, saved };
        },
      );
      adoptionBranches.push({ dir: checkout.dir, branch, ...(outcome.saved ? { output } : {}) });
      waiting.push({
        name: checkout.name,
        dir: checkout.dir,
        moving,
        state: outcome.reason ? 'incomplete' : 'opened',
        branch,
        ...(outcome.reason ? { reason: outcome.reason } : {}),
      });
    } catch (error) {
      if (!(error instanceof Abort)) throw error;
      failed.push(checkout.name);
      waiting.push({ name: checkout.name, dir: checkout.dir, moving, state: 'failed' });
      console.error(`✗ ${error.message} — adopt ${label} in ${checkout.name} by hand`);
    }
  };

  // Stage exactly what the inspection owns — root package.json plus every workspace member —
  // so a bump written into packages/* cannot be left out of the commit and silently un-released.
  // A dry run wrote nothing, so `changes` (did this checkout bump or re-lock) stands in for git.
  const commitOwned = (
    checkout: Checkout,
    packagePaths: string[],
    changes: boolean,
    message = 'chore: sync ecosystem deps to blessed set',
  ): boolean => {
    if (dryRun && !changes) return false;
    return effect(`commit its package.json files + bun.lock in ${checkout.name}`, true, () => {
      const tracked = [...packagePaths, 'bun.lock'].filter((path) =>
        existsSync(join(checkout.dir, path)),
      );
      const mutated = git(checkout.dir, 'status', '--porcelain', '--', ...tracked);
      if (mutated.status !== 0 || mutated.stdout.trim().length === 0) return false;
      if (git(checkout.dir, 'add', '--', ...tracked).status !== 0) {
        throw new Abort(`git add failed in ${checkout.name} — is bun.lock ignored?`);
      }
      const commit = spawnSync('git', ['commit', '-m', message], {
        cwd: checkout.dir,
        stdio: NON_INTERACTIVE_STDIO,
      });
      if (commit.status !== 0) throw new Abort(`commit failed in ${checkout.name}`);
      return true;
    });
  };

  /**
   * A workspace member is packed by bun, which rewrites `workspace:` ranges to the versions
   * being released, then published by npm so auth and OTP prompts behave like a root publish.
   */
  const publish = (
    checkout: Checkout,
    entry: { name: string; path: string },
    version: string,
    remote: string | null,
  ) =>
    effect(`publish ${entry.name}@${version} to npm (npm has ${remote ?? 'none'})`, true, () => {
      console.log(`publishing ${entry.name}@${version} (npm has ${remote ?? 'none'})`);
      if (!publishToNpm(checkout, entry)) throw new Abort(`publish failed for ${entry.name}`);
      if (!servedByRegistry(entry.name, version)) {
        throw new Abort(`npm accepted ${entry.name}@${version} but the registry does not serve it`);
      }
      return true;
    });

  const publishToNpm = (checkout: Checkout, entry: { name: string; path: string }): boolean => {
    if (entry.path === 'package.json') {
      // `prepublishOnly` is the check that just passed on this tree, then the build: only the build
      // is left to run.
      if (
        checkout.pkg.scripts?.build &&
        spawnSync('bun', ['run', 'build'], { cwd: checkout.dir, stdio: NON_INTERACTIVE_STDIO })
          .status !== 0
      )
        return false;
      return (
        spawnSync('npm', ['publish', '--ignore-scripts'], { cwd: checkout.dir, stdio: 'inherit' })
          .status === 0
      );
    }
    const memberDir = join(checkout.dir, dirname(entry.path));
    const out = mkdtempSync(join(tmpdir(), 'inixiative-train-'));
    try {
      const pack = spawnSync('bun', ['pm', 'pack', '--destination', out], {
        cwd: memberDir,
        stdio: NON_INTERACTIVE_STDIO,
      });
      const tarball = readdirSync(out).find((name) => name.endsWith('.tgz'));
      if (pack.status !== 0 || !tarball) return false;
      return (
        spawnSync('npm', ['publish', join(out, tarball)], { cwd: memberDir, stdio: 'inherit' })
          .status === 0
      );
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  };

  const npmLatest = (name: string): string | null => {
    const remote = spawnSync('npm', ['view', `${name}@latest`, 'version'], { encoding: 'utf8' });
    return remote.status === 0 ? remote.stdout.trim() : null;
  };

  for (const { lane, checkouts, missing, ambiguous } of plan.lanes) {
    console.log(
      `\n═ ${lane} lane: ${checkouts.map((checkout) => checkout.name).join(' → ') || '(none)'}`,
    );
    const section = laneSection(manifest, lane);
    const laneRecorded: string[] = [];
    try {
      if (missing.length > 0) {
        throw new Abort(
          `no checkout under ${dir} for: ${missing.join(', ')} — a partial lane ships an incoherent set`,
        );
      }
      if (ambiguous.length > 0) {
        throw new Abort(
          ambiguous
            .map((entry) => `ambiguous checkouts for ${entry.key}: ${entry.dirs.join(', ')}`)
            .join('; '),
        );
      }
      for (const checkout of checkouts) {
        console.log(`\n▸ ${checkout.name} — ${checkout.dir}`);
        if (!ready(checkout)) {
          skipped.push(checkout.name);
          continue;
        }
        const releases = checkout.packages.map((entry) => {
          const local =
            (JSON.parse(readFileSync(join(checkout.dir, entry.path), 'utf8')).version as string) ??
            '0.0.0';
          const remote = npmLatest(entry.name);
          return { entry, local, remote, ahead: remote === null || compare(local, remote) > 0 };
        });
        const behind = releases.find(
          (release) => release.remote && compare(release.local, release.remote) < 0,
        );
        if (behind) {
          console.log(
            `⚠ ${behind.entry.name} local ${behind.local} is behind npm ${behind.remote} — pull first, skipping`,
          );
          skipped.push(checkout.name);
          continue;
        }
        const moving = movesOf(checkout);
        if (pendingAdoption(checkout, moving)) continue;
        const { inspection, bumped, staleLock } = bumpRanges(checkout);
        const relocked = bumped || staleLock || releases.some((release) => release.ahead);
        if (relocked) previewAdoption(checkout, moving);
        try {
          if (relocked) relockAndCheck(checkout);
          if (commitOwned(checkout, inspection.packagePaths, relocked)) committed.add(checkout.dir);
        } catch (error) {
          if (!(error instanceof Abort)) throw error;
          restore(checkout);
          if (!(error instanceof CheckFailed) || moving.length === 0) throw error;
          // It fails against the candidates: it adopts them on a branch, and the lane goes on.
          console.log(`✗ ${error.message} against the candidates — it adopts them on a branch`);
          walked.add(checkout.dir);
          adopt(checkout, moving);
          continue;
        }
        walked.add(checkout.dir);
        followers.push({ checkout, onBranch: false });

        for (const { entry, local, remote, ahead } of releases) {
          if (ahead) publish(checkout, entry, local, remote);
          // A held version ships to npm, but the ecosystem never hears of it.
          const hold = holdOf(manifest, entry.name, local);
          if (hold) {
            console.log(
              `⏸ ${entry.name}@${local} ${ahead ? 'published' : 'on npm'}, held below ${hold.below} (${hold.reason}) — not recorded`,
            );
            continue;
          }
          if (!ahead && section[entry.name] === local) {
            console.log(`✓ ${entry.name}@${local} already on npm and blessed`);
            continue;
          }
          if (!ahead && manifest.candidates?.[entry.name] === local) {
            console.log(`✓ ${entry.name}@${local} already on npm and a candidate`);
            continue;
          }
          // Published outside the train, or by a train whose lane later failed.
          if (!ahead) {
            console.log(`✓ ${entry.name}@${local} already on npm — recording it as a candidate`);
          }
          manifest.candidates = { ...manifest.candidates, [entry.name]: local };
          laneRecorded.push(`${entry.name}@${local}`);
        }
      }
      console.log(
        `${lane} lane candidates: ${laneRecorded.length === 0 ? 'nothing new' : laneRecorded.join(', ')}`,
      );
    } catch (error) {
      if (!(error instanceof Abort)) throw error;
      // What it published stays a candidate (repos may already be on it); nothing of this lane
      // is blessed this run.
      failedLanes.add(lane);
      failed.push(`${lane} lane`);
      console.error(`✗ ${error.message} — ${lane} lane stopped; none of its candidates is blessed`);
    }
    recorded.push(...laneRecorded);
  }

  // Consumers publish nothing. They follow every blessed set and its candidates, after all
  // lanes. A passing re-lock commits on the default branch, like a lane repo's; one that fails
  // against candidates adopts them on a branch.
  if (plan.consumers.length > 0 || plan.missingConsumers.length > 0) {
    console.log(
      `\n═ consumers: ${plan.consumers.map((checkout) => checkout.name).join(' → ') || '(none)'}`,
    );
  }
  for (const repo of plan.missingConsumers) {
    console.error(`✗ no checkout under ${dir} for consumer ${repo}`);
    failed.push(repo);
  }
  for (const entry of plan.ambiguousConsumers) {
    console.error(`✗ ambiguous checkouts for consumer ${entry.key}: ${entry.dirs.join(', ')}`);
    failed.push(entry.key);
  }
  for (const checkout of plan.consumers) {
    console.log(`\n▸ ${checkout.name} — ${checkout.dir} (${laneLabel(checkout)})`);
    if (!ready(checkout)) {
      skipped.push(checkout.name);
      continue;
    }
    const moving = movesOf(checkout);
    if (pendingAdoption(checkout, moving)) continue;
    const { inspection, bumped, staleLock } = bumpRanges(checkout);
    if (!bumped && !staleLock) {
      walked.add(checkout.dir);
      console.log('✓ already on the blessed set');
      continue;
    }
    previewAdoption(checkout, moving);
    try {
      relockAndCheck(checkout);
      const message =
        moving.length > 0
          ? `chore: adopt ${moving.map((name) => `${name}@${manifest.candidates?.[name]}`).join(', ')}`
          : undefined;
      if (commitOwned(checkout, inspection.packagePaths, true, message))
        committed.add(checkout.dir);
      followers.push({ checkout, onBranch: false });
      walked.add(checkout.dir);
    } catch (error) {
      if (!(error instanceof Abort)) throw error;
      restore(checkout);
      if (error instanceof CheckFailed && moving.length > 0) {
        console.log(`✗ ${error.message} against the candidates — it adopts them on a branch`);
        walked.add(checkout.dir);
        adopt(checkout, moving);
        continue;
      }
      failed.push(checkout.name);
      console.error(`✗ ${error.message} — its checkout is back on its default branch`);
    }
  }

  // Every repo of every lane that this run did not walk to an outcome — another lane, a lane
  // that stopped, a skipped or failed checkout, a consumer without a checkout — is unverified,
  // and holds back each candidate it declares (for a missing consumer, its lanes' candidates).
  const candidateNames = Object.keys(activeCandidates(manifest));
  if (candidateNames.length > 0) {
    const everything = trainPlan(dir, manifest, LANES);
    for (const checkout of [
      ...everything.lanes.flatMap((entry) => entry.checkouts),
      ...everything.consumers,
    ]) {
      if (walked.has(checkout.dir)) continue;
      const declared = declaredDependencies(checkout.dir);
      const moving = candidateNames.filter((name) => declared.has(name));
      if (moving.length > 0) {
        waiting.push({ name: checkout.name, dir: checkout.dir, moving, state: 'unverified' });
      }
    }
    for (const repo of [
      ...everything.missingConsumers,
      ...everything.ambiguousConsumers.map((entry) => entry.key),
    ]) {
      const consumed = manifest.consumers?.[repo]?.lanes ?? [];
      const moving = candidateNames.filter((name) => {
        const lane = laneOf(manifest, name);
        return !!lane && consumed.includes(lane);
      });
      if (moving.length > 0) waiting.push({ name: repo, dir, moving, state: 'unverified' });
    }
  }

  // A candidate is blessed once nothing holds it back: every repo that uses it is on it, or
  // passed its check against it, in this run or through an adoption PR that has since merged.
  const held = new Set(waiting.flatMap((entry) => entry.moving));
  const promotable = candidateNames.filter((name) => {
    const lane = laneOf(manifest, name);
    return !!lane && !failedLanes.has(lane) && !held.has(name);
  });
  const promoted = promoteCandidates(manifest, promotable);
  const bomDirty = recorded.length > 0 || promoted.length > 0;
  if (bomDirty) {
    effect('write the candidates and blessings to versions.json', undefined, () =>
      writeManifest(manifest),
    );
  }

  const why = {
    opened: 'opened this run',
    incomplete: 'incomplete',
    unmerged: 'waiting for its branch to merge',
    unpushed: 'committed but never pushed',
    failed: 'the train could not commit it — adopt by hand',
    unverified: 'not verified this run',
  };
  console.log(`\nblessed: ${promoted.length === 0 ? 'nothing' : promoted.join(', ')}`);
  const candidates = Object.entries(activeCandidates(manifest));
  if (candidates.length > 0) {
    console.log('candidates (check accepts them; not yet blessed):');
    for (const [name, version] of candidates) {
      const on = waiting
        .filter((entry) => entry.moving.includes(name))
        .map(
          (entry) =>
            `${entry.name} (${entry.branch ?? why[entry.state]}${entry.state === 'incomplete' ? ', incomplete' : ''})`,
        );
      console.log(`  ${name}@${version}${on.length === 0 ? '' : ` — waiting on ${on.join(', ')}`}`);
    }
  }
  for (const line of holdLines(manifest)) console.log(line);
  if (waiting.length > 0) {
    console.log('pending (merge each adoption branch, then run the train again to bless):');
    for (const entry of waiting) {
      console.log(
        `  ${entry.name}: ${entry.branch ? `${entry.branch} — ` : ''}${entry.state === 'incomplete' ? `incomplete (${entry.reason}) — finish it on the branch` : why[entry.state]}`,
      );
    }
  }
  if (skipped.length > 0) console.log(`skipped: ${skipped.join(', ')}`);
  if (failed.length > 0) console.log(`failed: ${failed.join(', ')}`);

  // The BOM names the new state, so this package ships last: its own version blessed in the
  // BOM, the fixtures following the blessed set, check and publish, commit. A version committed
  // ahead of npm ships even when nothing new was blessed.
  const remoteVersion = npmLatest('@inixiative/config');
  const unpublished = remoteVersion !== null && compare(ownVersion(), remoteVersion) > 0;
  if (bomDirty || unpublished) {
    const ownFiles = ['package.json', 'versions.json', 'test/fixtures'];
    let version = ownVersion();
    if (remoteVersion !== null && compare(version, remoteVersion) <= 0) {
      version = bumpPatch(remoteVersion);
      const bumped = version;
      effect(`bump @inixiative/config to ${bumped} in package.json`, undefined, () => {
        const pkgPath = join(packageRoot, 'package.json');
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
        pkg.version = bumped;
        writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
      });
    }
    manifest.ecosystem['@inixiative/config'] = version;
    effect(
      `bless @inixiative/config@${version} in versions.json and move test/fixtures onto the blessed set`,
      undefined,
      () => {
        writeManifest(manifest);
        for (const fixture of fixtureDirs()) {
          const inspection = inspect(fixture, manifest);
          for (const finding of inspection.findings)
            if (finding.kind === 'ecosystem-range') finding.fix?.();
          inspection.flush();
        }
      },
    );
    // Published before it is committed: `prepublishOnly` runs the one full check on this tree, and a
    // failed publish leaves no commit naming a version npm lacks, which would make every repo's lock
    // look stale to the next train. What it recorded, the next train finds on npm again.
    effect(`check and publish @inixiative/config@${version} to npm`, undefined, () => {
      const publish = spawnSync('npm', ['publish'], { cwd: packageRoot, stdio: 'inherit' });
      if (publish.status !== 0) {
        git(packageRoot, 'checkout', '--quiet', 'HEAD', '--', ...ownFiles);
        console.error('✗ publish failed for @inixiative/config — its files are back at HEAD');
        process.exit(1);
      }
    });
    const message = `chore: ${
      [
        promoted.length > 0 ? `bless ${promoted.join(', ')}` : '',
        recorded.length > 0 ? `candidate ${recorded.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('; ') || 'release'
    } — ${version}`;
    effect(`commit "${message}" in @inixiative/config`, undefined, () => {
      spawnSync('git', ['add', '--', ...ownFiles], { cwd: packageRoot });
      if (spawnSync('git', ['diff', '--cached', '--quiet'], { cwd: packageRoot }).status === 0)
        return;
      const commit = spawnSync('git', ['commit', '-m', message], {
        cwd: packageRoot,
        stdio: NON_INTERACTIVE_STDIO,
      });
      if (commit.status !== 0) {
        console.error(
          `✗ @inixiative/config@${version} is published but its commit failed — commit ${ownFiles.join(', ')} by hand`,
        );
        process.exit(1);
      }
    });
    effect(`wait for npm to serve @inixiative/config@${version}`, undefined, () => {
      if (!servedByRegistry('@inixiative/config', version)) {
        console.error(
          `✗ npm accepted @inixiative/config@${version} but the registry does not serve it`,
        );
        process.exit(1);
      }
      console.log(`published: @inixiative/config@${version} — the BOM names the new state`);
    });
    committed.add(packageRoot);

    // Every checkout and branch this train re-locked still pins the previous @inixiative/config,
    // which `check` now reports as stale: bring each onto the release it just made. An adoption
    // branch needs it most — its CI accepts the candidates only through this release.
    if (followers.length > 0) console.log(`\n═ re-lock onto @inixiative/config@${version}`);
    for (const { checkout, onBranch } of followers) {
      try {
        const { inspection, bumped, staleLock } = bumpRanges(checkout);
        if (!bumped && !staleLock) continue;
        relockAndCheck(checkout, false);
        if (commitOwned(checkout, inspection.packagePaths, true) && !onBranch)
          committed.add(checkout.dir);
        if (!dryRun) console.log(`✓ ${checkout.name} locked to @inixiative/config@${version}`);
      } catch (error) {
        if (!(error instanceof Abort)) throw error;
        failed.push(checkout.name);
        console.error(`✗ ${error.message} — re-lock onto @inixiative/config@${version} by hand`);
      }
    }
  }

  // A repo this run moved (main committed, or a fresh adoption) is on the whole target, so every
  // other train branch in it is superseded.
  const moved = [...new Set([...committed, ...adoptionBranches.map((entry) => entry.dir)])];
  const keepByRepo = new Map<string, Set<string>>();
  for (const entry of adoptionBranches) {
    let kept = keepByRepo.get(entry.dir);
    if (!kept) {
      kept = new Set();
      keepByRepo.set(entry.dir, kept);
    }
    kept.add(entry.branch);
    if (entry.output) kept.add(entry.output);
  }
  const superseded = (repoDir: string) => {
    const kept = keepByRepo.get(repoDir);
    const refs = (prefix: string) =>
      git(repoDir, 'for-each-ref', '--format=%(refname:short)', prefix)
        .stdout.split('\n')
        .map((ref) => ref.trim().replace(/^origin\//, ''))
        .filter((branch) => branch.startsWith('train/') && !kept?.has(branch));
    return { local: refs('refs/heads/train/'), remote: refs('refs/remotes/origin/train/') };
  };

  if (dryRun) {
    console.log(
      `\ndry run complete — a real train would commit in ${committed.size} repo(s) and open ${adoptionBranches.length} adoption branch(es)${commandLine.push ? ', then push them and delete the train branches they supersede' : ''}:`,
    );
    for (const repoDir of committed) console.log(`  ${repoDir}`);
    for (const { dir: repoDir, branch } of adoptionBranches)
      console.log(`  ${repoDir} (${branch})`);
  } else if (commandLine.push) {
    const unpushed = new Set<string>();
    const gitInRepo = async (repoDir: string, ...args: string[]): Promise<boolean> => {
      const [status] = await once(
        spawn('git', args, { cwd: repoDir, stdio: NON_INTERACTIVE_STDIO }),
        'exit',
      );
      return status === 0;
    };
    await Promise.all(
      [...committed].map(async (repoDir) => {
        if (await gitInRepo(repoDir, 'push')) return;
        unpushed.add(repoDir);
        failed.push(basename(repoDir));
        console.error(`✗ push failed in ${repoDir} — the other repos are still pushed`);
      }),
    );
    for (const { dir: repoDir, branch, output } of adoptionBranches) {
      for (const ref of output ? [branch, output] : [branch]) {
        const push = spawnSync('git', ['push', '-u', 'origin', ref], {
          cwd: repoDir,
          stdio: NON_INTERACTIVE_STDIO,
        });
        if (push.status !== 0) console.error(`✗ could not push ${ref} in ${repoDir}`);
      }
    }
    const pushed = moved.filter((repoDir) => !unpushed.has(repoDir));
    await Promise.all(
      pushed.map((repoDir) => gitInRepo(repoDir, 'fetch', '--quiet', '--prune', 'origin')),
    );
    for (const repoDir of pushed) {
      const { local, remote } = superseded(repoDir);
      const gone = new Set<string>();
      for (const branch of remote) {
        if (git(repoDir, 'push', '--quiet', 'origin', '--delete', branch).status === 0) {
          gone.add(branch);
        } else console.error(`✗ could not delete origin/${branch} in ${repoDir}`);
      }
      for (const branch of local) {
        if (git(repoDir, 'branch', '-D', branch).status === 0) gone.add(branch);
        else console.error(`✗ could not delete ${branch} in ${repoDir}`);
      }
      if (gone.size > 0) console.log(`🧹 ${repoDir}: deleted ${[...gone].join(', ')}`);
    }
    console.log(`pushed: ${committed.size - unpushed.size + adoptionBranches.length} repos`);
  } else if (committed.size > 0 || adoptionBranches.length > 0) {
    console.log('train does not push without --push — review its commits, then push:');
    for (const repoDir of committed) console.log(`  git -C ${repoDir} push`);
    for (const { dir: repoDir, branch, output } of adoptionBranches) {
      console.log(`  git -C ${repoDir} push -u origin ${branch}`);
      if (output) console.log(`  git -C ${repoDir} push -u origin ${output}`);
    }
    for (const repoDir of moved) {
      const { local, remote } = superseded(repoDir);
      for (const branch of remote)
        console.log(`  git -C ${repoDir} push origin --delete ${branch}`);
      if (local.length > 0) console.log(`  git -C ${repoDir} branch -D ${local.join(' ')}`);
    }
  }
  process.exit(failed.length > 0 ? 1 : 0);
}

function currentBranch(cwd: string): string {
  return git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim();
}

/** Wait while npm holds a version for processing; false when it still isn't served after 15 min. */
function servedByRegistry(name: string, version: string): boolean {
  const deadline = Date.now() + 15 * 60_000;
  while (!isServedByRegistry(name, version)) {
    if (Date.now() >= deadline) return false;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10_000);
  }
  return true;
}

function bumpPatch(version: string): string {
  const [major, minor, patch] = version.split('.').map(Number);
  return `${major}.${minor}.${(patch ?? 0) + 1}`;
}

/** Fixture packages under test/fixtures are consumers too; they follow the blessed set. */
function fixtureDirs(): string[] {
  const root = join(packageRoot, 'test', 'fixtures');
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .map((name) => join(root, name))
    .filter((dir) => existsSync(join(dir, 'package.json')));
}

if (existsSync(join(dir, '.git')) && !commandLine.force) {
  const status = spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' });
  if (status.status === 0 && status.stdout.trim().length > 0) {
    console.error('✗ working tree dirty — commit first or pass --force');
    process.exit(1);
  }
}

const first = inspect(dir, manifest, presetFlag);
const firstStandards = standardsFindingsFor(dir);
for (const finding of [...first.findings, ...firstStandards]) finding.fix?.();
first.flush();
const fixed = [...first.findings, ...firstStandards].filter((finding) => finding.fix).length;
if (fixed > 0) console.log(`applied ${fixed} fix${fixed === 1 ? '' : 'es'}`);

if (!commandLine.noInstall) {
  // A removed member toolchain range leaves its copy linked in the member's node_modules, and
  // neither `bun install` nor `--force` unlinks it; dropping the member's links makes bun relink.
  const relinked = new Set(
    first.findings.flatMap((finding) =>
      finding.kind === 'member-toolchain' && finding.path ? [dirname(finding.path)] : [],
    ),
  );
  for (const member of relinked) {
    rmSync(join(dir, member, 'node_modules'), { recursive: true, force: true });
  }
  const install = (...extra: string[]) => {
    if (
      spawnSync('bun', ['install', ...extra], { cwd: dir, stdio: NON_INTERACTIVE_STDIO }).status !==
      0
    ) {
      console.error('✗ bun install failed');
      process.exit(1);
    }
  };
  install();
  let installed = inspect(dir, manifest, presetFlag);
  if (installed.findings.some((finding) => finding.kind === 'toolchain-lock')) {
    install('--force');
    installed = inspect(dir, manifest, presetFlag);
  }
  for (const { cwd, names } of staleUpdates(dir, installed.findings)) {
    if (
      spawnSync('bun', ['update', ...names], { cwd, stdio: NON_INTERACTIVE_STDIO }).status !== 0
    ) {
      console.error(`✗ bun update failed in ${cwd}`);
      process.exit(1);
    }
  }
}

const final = inspect(dir, manifest, presetFlag);
const finalStandards = standardsFindingsFor(dir);
const remaining = [...final.findings, ...finalStandards].filter((finding) => finding.fix);
for (const finding of remaining) finding.fix?.();
final.flush();
const settled =
  remaining.length > 0
    ? [...inspect(dir, manifest, presetFlag).findings, ...standardsFindingsFor(dir)]
    : [...final.findings, ...finalStandards];
process.exit(report(settled) > 0 ? 1 : 0);
