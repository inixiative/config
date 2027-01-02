import { describe, expect, test } from 'bun:test';
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseCommandLine, UsageError } from '../src/args';
import { loadManifest, packageRoot } from '../src/lib';

const manifest = loadManifest();
const cli = join(import.meta.dir, '..', 'src', 'cli.ts');

const write = (path: string, body: unknown) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof body === 'string' ? body : `${JSON.stringify(body, null, 2)}\n`);
};

const run = (cwd: string, ...command: string[]) => {
  const result = Bun.spawnSync(command, { cwd, stdout: 'pipe', stderr: 'pipe' });
  return { status: result.exitCode, stdout: result.stdout.toString().trim() };
};

const realGit = Bun.which('git') ?? 'git';

/** A committed repo on `main`; `repo` adds a GitHub origin, as consumers are found by it. */
const repo = (dir: string, files: Record<string, unknown>, origin?: string) => {
  for (const [path, body] of Object.entries(files)) write(join(dir, path), body);
  run(dir, realGit, 'init', '-q', '-b', 'main');
  if (origin) run(dir, realGit, 'remote', 'add', 'origin', `git@github.com:${origin}.git`);
  run(dir, realGit, 'add', '-A');
  run(dir, realGit, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
};

/**
 * The agentic lane plus its consumers, every package ahead of npm and every consumer pinned to
 * an old range: a real train would publish, bump, re-lock, commit and branch in each.
 */
const agenticRoot = (): string => {
  const root = mkdtempSync(join(tmpdir(), 'inixiative-train-'));
  const next = (name: string) => {
    const [major, minor] = (manifest.agentic?.[name] ?? '0.0.0').split('.');
    return `${major}.${Number(minor) + 1}.0`;
  };
  const pkg = (name: string, extra: Record<string, unknown> = {}) => ({
    name,
    version: next(name),
    ...extra,
  });
  repo(join(root, 'daemon'), { 'package.json': pkg('@inixiative/daemon') });
  repo(join(root, 'signet'), { 'package.json': pkg('@inixiative/signet') });
  repo(join(root, 'kcp'), {
    'package.json': pkg('@inixiative/kcp', {
      dependencies: { '@inixiative/signet': `^${next('@inixiative/signet')}` },
    }),
  });
  repo(join(root, 'integrations'), {
    'package.json': pkg('@inixiative/integrations', {
      dependencies: { '@inixiative/signet': `^${next('@inixiative/signet')}` },
    }),
  });
  repo(join(root, 'infra'), { 'package.json': pkg('@inixiative/infra') });
  repo(join(root, 'archive'), { 'package.json': pkg('@inixiative/archive') });
  repo(join(root, 'secret-scratch'), { 'package.json': pkg('@inixiative/secret-scratch') });
  repo(join(root, 'agent-session'), {
    'package.json': pkg('@inixiative/agent-session', {
      dependencies: { '@inixiative/secret-scratch': `^${next('@inixiative/secret-scratch')}` },
    }),
  });
  repo(join(root, 'foundry'), {
    'package.json': {
      name: '@inixiative/foundry-monorepo',
      private: true,
      workspaces: ['packages/*'],
    },
    'packages/core/package.json': pkg('@inixiative/foundry-core'),
    'packages/foundry/package.json': pkg('@inixiative/foundry', {
      dependencies: { '@inixiative/foundry-core': 'workspace:*' },
    }),
    'packages/acp/package.json': pkg('@inixiative/foundry-acp', {
      dependencies: { '@inixiative/foundry': 'workspace:*' },
    }),
  });
  const consumer = { dependencies: { '@inixiative/signet': '^0.0.1' } };
  repo(
    join(root, 'kingdom'),
    { 'package.json': { name: 'kingdom', private: true, ...consumer } },
    'inixiative/kingdom',
  );
  repo(
    join(root, 'oracle'),
    { 'package.json': { name: 'oracle', private: true, ...consumer } },
    'inixiative/oracle',
  );
  repo(
    join(root, 'template'),
    { 'package.json': { name: 'template', private: true } },
    'inixiative/template',
  );
  return root;
};

/**
 * Every process the train can reach for side effects — npm, bun, git, gh — is shimmed on PATH
 * and logged. git's read-only calls pass through to the real binary; fetch is a no-op so the
 * test never touches the network.
 */
const shimmedPath = (): { path: string; log: string } => {
  const bin = mkdtempSync(join(tmpdir(), 'inixiative-train-bin-'));
  const log = join(bin, 'calls.log');
  writeFileSync(log, '');
  const shim = (name: string, body: string) => {
    write(join(bin, name), `#!/bin/sh\necho "${name} $*" >> "${log}"\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  shim('npm', 'exit 1');
  shim('gh', 'exit 1');
  shim('bun', 'exit 1');
  shim('git', `if [ "$1" = fetch ]; then exit 0; fi\nexec "${realGit}" "$@"`);
  return { path: `${bin}:${process.env.PATH}`, log };
};

const train = (...args: string[]) => {
  const { path, log } = shimmedPath();
  const result = Bun.spawnSync([process.execPath, cli, 'train', ...args], {
    env: { ...process.env, PATH: path },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    status: result.exitCode,
    out: `${result.stdout.toString()}${result.stderr.toString()}`,
    calls: readFileSync(log, 'utf8').split('\n').filter(Boolean),
  };
};

const snapshot = (dirs: string[]) =>
  dirs.map((dir) => ({
    dir,
    head: run(dir, realGit, 'rev-parse', 'HEAD').stdout,
    branch: run(dir, realGit, 'rev-parse', '--abbrev-ref', 'HEAD').stdout,
    status: run(dir, realGit, 'status', '--porcelain').stdout,
  }));

describe('train --dry-run', () => {
  test('plans the release without installing, writing, committing, publishing or pushing', () => {
    const root = agenticRoot();
    const repos = [
      'daemon',
      'signet',
      'kcp',
      'integrations',
      'infra',
      'archive',
      'secret-scratch',
      'agent-session',
      'foundry',
      'kingdom',
      'oracle',
    ].map((name) => join(root, name));
    const own = ['versions.json', 'package.json'].map((file) => join(packageRoot, file));
    const before = snapshot(repos);
    const ownBefore = own.map((file) => readFileSync(file, 'utf8'));

    const { out, calls } = train(root, '--lane=agentic', '--dry-run', '--push');

    expect(out).toContain('dry run: nothing is installed, written, committed, published or pushed');
    expect(out).toContain(`would publish @inixiative/signet@`);
    expect(out).toContain(`would publish @inixiative/kcp@`);
    expect(out).toContain(`would publish @inixiative/foundry@`);
    expect(out).toContain('would re-lock oracle and run its check');
    expect(out).toContain('would commit its package.json files + bun.lock in oracle');
    expect(out).not.toContain('kingdom');
    expect(out).not.toContain('branch train/');
    expect(out).toContain('would check and publish @inixiative/config@');
    expect(out).toContain('dry run complete');

    const mutating = calls.filter((call) =>
      /^(npm publish|npm pack|bun |gh |git (commit|add|push|merge|switch|checkout|reset|stash))/.test(
        call,
      ),
    );
    expect(mutating).toEqual([]);
    expect(snapshot(repos)).toEqual(before);
    expect(own.map((file) => readFileSync(file, 'utf8'))).toEqual(ownBefore);
  }, 30_000);

  test('an unknown flag stops the train before it touches anything', () => {
    const root = agenticRoot();
    const { status, out, calls } = train(root, '--lane=agentic', '--dryrun');
    expect(status).toBe(2);
    expect(out).toContain("Unknown option '--dryrun'");
    expect(calls).toEqual([]);
  });
});

/**
 * A whole train, for real but offline: a throwaway config clone (its own versions.json, its own
 * lock under a throwaway HOME), npm shimmed onto a registry directory, bun shimmed so a repo's
 * check fails while it carries `needs-adopt` and lacks `adopted` (which its `train:adopt` writes,
 * beside a `drift.pending.json` recording). Marker files committed in a repo change that:
 * `adopt-fails` makes `train:adopt` exit 1 after writing the recording, `adopt-touches-pkg` makes
 * it edit package.json, `adopt-writes-nothing` makes it pass and write nothing, `check-always-fails` fails the check whatever `train:adopt` wrote,
 * `check-writes` makes the check leave an artifact, `check-hangs` makes it hang in a worktree.
 */
const offlineTrain = () => {
  const base = mkdtempSync(join(tmpdir(), 'inixiative-two-phase-'));
  const config = join(base, 'config');
  for (const file of readdirSync(join(packageRoot, 'src')))
    write(join(config, 'src', file), readFileSync(join(packageRoot, 'src', file), 'utf8'));
  copyFileSync(join(packageRoot, 'ports.json'), join(config, 'ports.json'));
  write(join(config, 'test', 'fixtures', '.gitkeep'), '');
  write(join(config, 'package.json'), { name: '@inixiative/config', version: '1.0.0' });
  write(join(config, 'versions.json'), {
    bun: manifest.bun,
    toolchain: manifest.toolchain,
    required: manifest.required,
    ecosystem: { '@inixiative/config': '1.0.0' },
    agentic: { '@inixiative/archive': '0.18.0', '@inixiative/foundry': '0.5.0' },
    consumers: { 'inixiative/oracle': { lanes: ['agentic'] } },
  });
  repo(config, {}, 'inixiative/config');

  const root = join(base, 'repos');
  const archive = { name: '@inixiative/archive', version: '0.19.0' };
  repo(join(root, 'archive'), { 'package.json': archive });
  repo(join(root, 'foundry'), {
    'package.json': {
      name: '@inixiative/foundry',
      version: '0.5.0',
      // Its own worktree tooling, as template-based repos have; the shimmed bun stands in for it.
      scripts: {
        'train:adopt': 'bun run test:live',
        'worktree:create': './scripts/worktree/create.sh',
        'worktree:destroy': './scripts/worktree/destroy.sh',
      },
      dependencies: { '@inixiative/archive': '^0.18.0' },
    },
    'needs-adopt': '',
    '.gitignore': '.env*\n.worktrees/\n',
    // Ignored, so git leaves it out of a worktree; the adoption still needs it.
    'apps/api/.env.local': 'SECRET=1\n',
  });
  repo(
    join(root, 'oracle'),
    {
      'package.json': {
        name: 'oracle',
        private: true,
        dependencies: { '@inixiative/archive': '^0.18.0' },
      },
    },
    'inixiative/oracle',
  );

  const registry = join(base, 'registry');
  const published = (name: string, ...versions: string[]) =>
    write(join(registry, name.replace('/', '_')), `${versions.join('\n')}\n`);
  published('@inixiative/config', '1.0.0');
  published('@inixiative/archive', '0.18.0');
  published('@inixiative/foundry', '0.5.0');

  const bin = join(base, 'bin');
  const log = join(base, 'calls.log');
  writeFileSync(log, '');
  const shim = (name: string, body: string) => {
    write(join(bin, name), `#!/bin/sh\necho "${name} $* (in $PWD)" >> "${log}"\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  shim(
    'npm',
    `case "$1" in
view) spec="$2"; name="\${spec%@*}"; version="\${spec##*@}"; file="${registry}/$(echo "$name" | tr / _)"
  [ -f "$file" ] || exit 1
  if [ "$version" = latest ]; then tail -n 1 "$file"; else grep -qx "$version" "$file" && echo "$version" || exit 1; fi ;;
publish) case "$PWD" in */config) [ -f "${registry}/refuses-config" ] && exit 1 ;; esac
  set -- $("${process.execPath}" -e 'const p = require(process.cwd() + "/package.json"); console.log(p.name, p.version)')
  echo "$2" >> "${registry}/$(echo "$1" | tr / _)" ;;
*) exit 1 ;;
esac`,
  );
  shim(
    'bun',
    `case "$1 $2" in
"run check") [ -n "$INIXIATIVE_BOUNDED" ] && echo "check runs under bounded (in $PWD)" >> "${log}"
  [ -f check-writes ] && touch check-artifact.txt
  case "$PWD" in *.worktrees*) [ -f check-hangs ] && exec sleep 30 ;; esac
  [ -f check-always-fails ] && exit 1; [ -f needs-adopt ] && [ ! -f adopted ] && { touch generated.txt; exit 1; }; exit 0 ;;
"run train:adopt") [ -f adopt-writes-nothing ] && exit 0
  touch drift.pending.json
  [ -f adopt-touches-pkg ] && sed -i.bak 's/"version": "0.5.0"/"version": "0.5.0-adopt"/' package.json && rm -f package.json.bak
  [ -f adopt-fails ] && exit 1; [ -f apps/api/.env.local ] && touch adopted ;;
"run worktree:create") exec "${realGit}" worktree add -q -b "$4" ".worktrees/$(echo "$4" | tr / -)" "$3" ;;
"run worktree:destroy") exec "${realGit}" worktree remove --force ".worktrees/$3" ;;
esac
exit 0`,
  );
  // The registry's install document: every published version of the package the URL names.
  shim(
    'curl',
    `for url; do :; done; name="\${url#https://registry.npmjs.org/}"; file="${registry}/$(echo "$name" | tr / _)"
[ -f "$file" ] || exit 22
[ -f "$file.lags" ] && { rm "$file.lags"; echo '<html>busy</html>'; exit 0; }
printf '{"versions":{%s}}' "$(sed 's/.*/"&":{}/' "$file" | paste -s -d , -)"`,
  );
  shim('gh', 'exit 1');
  shim('git', `if [ "$1" = fetch ]; then exit 0; fi\nexec "${realGit}" "$@"`);

  const train = (...extra: string[]) => {
    const result = Bun.spawnSync(
      [process.execPath, join(config, 'src', 'cli.ts'), 'train', root, '--lane=agentic', ...extra],
      {
        env: {
          ...process.env,
          // A train runs on a developer's machine, under no other check: under CI, or under a
          // `bounded` (this suite's own check), `bounded` runs a check as it is.
          CI: '',
          INIXIATIVE_BOUNDED: '',
          HOME: base,
          PATH: `${bin}:${process.env.PATH}`,
          GIT_AUTHOR_NAME: 't',
          GIT_AUTHOR_EMAIL: 't@t',
          GIT_COMMITTER_NAME: 't',
          GIT_COMMITTER_EMAIL: 't@t',
        },
        stdout: 'pipe',
        stderr: 'pipe',
      },
    );
    return { status: result.exitCode, out: `${result.stdout}${result.stderr}` };
  };
  const bom = () => JSON.parse(readFileSync(join(config, 'versions.json'), 'utf8'));
  const at = (name: string) => join(root, name);
  const calls = () => readFileSync(log, 'utf8');
  return { train, bom, at, config, registry, log, calls };
};

const gitOut = (dir: string, ...args: string[]) => run(dir, realGit, ...args).stdout;

describe('two-phase blessing', () => {
  test('candidate → adoption branch → promoted once it merges', () => {
    const { train, bom, at, config, registry, calls } = offlineTrain();

    // Run 1: archive 0.19.0 publishes and becomes a candidate. Foundry's check fails against it
    // (and litters its tree), so the train opens an adoption branch instead of stopping. Oracle
    // passes, so it commits the move on its main. Nothing is blessed yet: foundry's branch holds
    // the candidate. Config ships a release that carries it.
    const first = train();
    expect(first.status).toBe(0);
    expect(first.out).toContain('against the candidates — it adopts them on a branch');
    expect(first.out).toContain('blessed: nothing');
    expect(first.out).toContain(
      '@inixiative/archive@0.19.0 — waiting on @inixiative/foundry (train/adopt-archive-0.19.0)',
    );
    expect(first.out).toContain(
      '@inixiative/foundry: train/adopt-archive-0.19.0 — opened this run',
    );
    expect(bom().agentic['@inixiative/archive']).toBe('0.18.0');
    expect(bom().candidates).toEqual({ '@inixiative/archive': '0.19.0' });
    expect(bom().ecosystem['@inixiative/config']).toBe('1.0.1');
    expect(readFileSync(join(registry, '@inixiative_config'), 'utf8')).toContain('1.0.1');
    expect(gitOut(config, 'log', '-1', '--format=%s')).toBe(
      'chore: candidate @inixiative/archive@0.19.0 — 1.0.1',
    );

    // Every checkout is left on main and clean. Foundry's work sits on its branch; oracle's is on
    // its main, with no branch.
    for (const name of ['archive', 'foundry', 'oracle']) {
      expect(gitOut(at(name), 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
      expect(gitOut(at(name), 'status', '--porcelain')).toBe('');
      expect(gitOut(at(name), 'worktree', 'list').split('\n')).toHaveLength(1);
    }
    const foundryMain = JSON.parse(readFileSync(join(at('foundry'), 'package.json'), 'utf8'));
    expect(foundryMain.dependencies['@inixiative/archive']).toBe('^0.18.0');
    const adoption = 'train/adopt-archive-0.19.0';
    expect(gitOut(at('foundry'), 'show', `${adoption}:package.json`)).toContain('"^0.19.0"');
    expect(gitOut(at('foundry'), 'log', '-1', '--format=%s', adoption)).toBe(
      'chore: adopt @inixiative/archive@0.19.0',
    );
    const oracleMain = JSON.parse(readFileSync(join(at('oracle'), 'package.json'), 'utf8'));
    expect(oracleMain.dependencies['@inixiative/archive']).toBe('^0.19.0');
    expect(gitOut(at('oracle'), 'log', '-1', '--format=%s')).toBe(
      'chore: adopt @inixiative/archive@0.19.0',
    );
    expect(gitOut(at('oracle'), 'branch', '--list', 'train/*')).toBe('');
    // Foundry's adoption came from its own worktree tooling, destroyed the same way; oracle has
    // none, so it got a plain linked worktree.
    expect(calls()).toContain('bun run worktree:create main train/adopt-archive-0.19.0');
    expect(calls()).toContain('bun run worktree:destroy train-adopt-archive-0.19.0 --force');
    // train:adopt ran with the checkout's nested, ignored env file in place; it passed and the
    // check passed after it, so its output is on the branch.
    expect(gitOut(at('foundry'), 'ls-tree', '--name-only', adoption)).toContain('adopted');
    expect(gitOut(at('foundry'), 'ls-tree', '--name-only', adoption)).toContain(
      'drift.pending.json',
    );

    // Run 2, not merged and never pushed: the train waits on it, says so, and opens nothing new.
    const unpushed = train();
    expect(unpushed.out).toContain(
      '@inixiative/foundry: train/adopt-archive-0.19.0 — committed but never pushed',
    );
    // Run 3, pushed but not merged: still waiting.
    run(at('foundry'), realGit, 'update-ref', `refs/remotes/origin/${adoption}`, adoption);
    const waiting = train();
    expect(waiting.out).toContain(
      '@inixiative/foundry: train/adopt-archive-0.19.0 — waiting for its branch to merge',
    );
    expect(waiting.out).toContain('blessed: nothing');
    expect(bom().candidates).toEqual({ '@inixiative/archive': '0.19.0' });
    expect(gitOut(at('foundry'), 'branch', '--list', 'train/*').trim().split('\n')).toHaveLength(1);

    // Foundry's adoption merges, but oracle is dirty, so this run cannot verify it: the candidate
    // holds.
    run(at('foundry'), realGit, 'merge', '-q', '--ff-only', adoption);
    write(join(at('oracle'), 'scratch.txt'), 'work in progress');
    const held = train();
    expect(held.out).toContain('dirty working tree — commit your work first, skipping');
    expect(held.out).toContain(
      '@inixiative/archive@0.19.0 — waiting on oracle (not verified this run)',
    );
    expect(bom().candidates).toEqual({ '@inixiative/archive': '0.19.0' });

    // Oracle is clean again; the next train promotes the candidate.
    rmSync(join(at('oracle'), 'scratch.txt'));
    const promoted = train();
    expect(promoted.status).toBe(0);
    expect(promoted.out).toContain('blessed: @inixiative/archive@0.19.0');
    expect(bom().agentic['@inixiative/archive']).toBe('0.19.0');
    expect(bom().candidates).toBeUndefined();
    expect(gitOut(config, 'log', '-1', '--format=%s')).toMatch(
      /^chore: bless @inixiative\/archive@0\.19\.0 — 1\.0\.\d+$/,
    );
  }, 90_000);

  test('--push pushes the adoption branch, opens no PR, and deletes the train branches it supersedes', () => {
    const { train, at, config, calls } = offlineTrain();
    const base = dirname(config);
    // Each repo pushes to a local bare repo; oracle keeps its GitHub fetch url, which is how the
    // train finds it as a consumer.
    const origin = (name: string, dir: string) => {
      const bare = join(base, 'origins', `${name}.git`);
      run(base, realGit, 'init', '-q', '--bare', '-b', 'main', bare);
      if (gitOut(dir, 'remote') === 'origin')
        run(dir, realGit, 'remote', 'set-url', '--push', 'origin', bare);
      else run(dir, realGit, 'remote', 'add', 'origin', bare);
      run(dir, realGit, 'push', '-q', '-u', 'origin', 'main');
      return bare;
    };
    origin('config', config);
    origin('archive', at('archive'));
    const foundry = origin('foundry', at('foundry'));
    const oracle = origin('oracle', at('oracle'));
    // Leftovers from earlier trains: an older adoption in foundry, an old sync branch in oracle.
    for (const [dir, branch] of [
      [at('foundry'), 'train/adopt-archive-0.18.5'],
      [at('oracle'), 'train/ecosystem-sync-2026-11-03'],
    ] as const) {
      run(dir, realGit, 'branch', branch);
      run(dir, realGit, 'push', '-q', 'origin', branch);
    }

    const { status, out } = train('--push');
    expect(status).toBe(0);
    expect(calls()).not.toContain('gh ');
    const branches = (bare: string) =>
      gitOut(bare, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/').split('\n');
    expect(branches(foundry).sort()).toEqual(['main', 'train/adopt-archive-0.19.0']);
    expect(branches(oracle)).toEqual(['main']);
    expect(gitOut(oracle, 'log', '-1', '--format=%s', 'main')).toBe(
      'chore: adopt @inixiative/archive@0.19.0',
    );
    expect(gitOut(at('foundry'), 'branch', '--list', 'train/*').trim()).toBe(
      'train/adopt-archive-0.19.0',
    );
    expect(gitOut(at('oracle'), 'branch', '--list', 'train/*')).toBe('');
    expect(out).toContain('deleted train/adopt-archive-0.18.5');
  }, 60_000);

  test('a push one repo refuses does not hold back the others', () => {
    const { train, at, config } = offlineTrain();
    const origins = join(dirname(config), 'origins');
    for (const [name, dir] of [
      ['config', config],
      ['archive', at('archive')],
      ['foundry', at('foundry')],
      ['oracle', at('oracle')],
    ] as const) {
      const bare = join(origins, `${name}.git`);
      run(dir, realGit, 'init', '-q', '--bare', '-b', 'main', bare);
      if (gitOut(dir, 'remote') === 'origin')
        run(dir, realGit, 'remote', 'set-url', '--push', 'origin', bare);
      else run(dir, realGit, 'remote', 'add', 'origin', bare);
      run(dir, realGit, 'push', '-q', '-u', 'origin', 'main');
    }
    const refuse = join(origins, 'oracle.git', 'hooks', 'pre-receive');
    write(refuse, '#!/bin/sh\nexit 1\n');
    chmodSync(refuse, 0o755);
    const { status, out } = train('--push');
    expect(status).toBe(1);
    expect(out).toContain('the other repos are still pushed');
    expect(gitOut(join(origins, 'config.git'), 'log', '-1', '--format=%s', 'main')).toBe(
      'chore: candidate @inixiative/archive@0.19.0 — 1.0.1',
    );
    expect(gitOut(join(origins, 'foundry.git'), 'branch', '--list', adoption)).not.toBe('');
  }, 60_000);

  /** Commit a marker file on foundry's main, as the repo's own state before the train runs. */
  const mark = (dir: string, file: string) => {
    write(join(dir, file), '');
    run(dir, realGit, 'add', '--', file);
    run(dir, realGit, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', file);
  };

  const adoption = 'train/adopt-archive-0.19.0';
  const output = `${adoption}-output`;

  for (const [marker, warning, reason, saved] of [
    [
      'adopt-fails',
      '⚠ train:adopt failed in @inixiative/foundry — its output is left out',
      'train:adopt failed',
      ['drift.pending.json'],
    ],
    [
      'check-always-fails',
      '⚠ check still fails in @inixiative/foundry after train:adopt — its output is left out',
      'check failed after train:adopt',
      ['adopted', 'drift.pending.json'],
    ],
  ] as const) {
    test(`${marker}: the adoption commits the re-lock only, holds the candidate and leaves nothing behind`, () => {
      const { train, bom, at } = offlineTrain();
      mark(at('foundry'), marker);
      const { status, out } = train();
      expect(status).toBe(0);
      expect(out).toContain(warning);
      expect(out).toContain('blessed: nothing');
      expect(bom().candidates).toEqual({ '@inixiative/archive': '0.19.0' });
      expect(out).toContain(
        `@inixiative/foundry: train/adopt-archive-0.19.0 — incomplete (${reason})`,
      );
      expect(out).toContain(
        '@inixiative/archive@0.19.0 — waiting on @inixiative/foundry (train/adopt-archive-0.19.0, incomplete)',
      );
      expect(gitOut(at('foundry'), 'log', '-1', '--format=%s', adoption)).toBe(
        'chore: adopt @inixiative/archive@0.19.0 (incomplete)',
      );

      // What the step produced is kept on a side branch, on top of the adoption commit, and the
      // run says where.
      expect(out).toContain(`its output is saved on ${output}`);
      expect(gitOut(at('foundry'), 'rev-parse', `${output}~1`)).toBe(
        gitOut(at('foundry'), 'rev-parse', adoption),
      );
      expect(
        gitOut(at('foundry'), 'diff', '--name-only', `${output}~1`, output).split('\n').sort(),
      ).toEqual([...saved]);

      // The branch carries what the train wrote and nothing the failed step produced.
      expect(gitOut(at('foundry'), 'show', `${adoption}:package.json`)).toContain('"^0.19.0"');
      expect(
        gitOut(at('foundry'), 'diff', '--name-only', `${adoption}~1`, adoption).split('\n'),
      ).toEqual(['package.json']);
      const tree = gitOut(at('foundry'), 'ls-tree', '-r', '--name-only', adoption);
      expect(tree).not.toContain('drift.pending.json');
      expect(tree).not.toContain('adopted');

      // The checkout is back on a clean main, with no worktree and no stray recording.
      expect(gitOut(at('foundry'), 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
      expect(gitOut(at('foundry'), 'status', '--porcelain', '--ignored')).not.toContain('pending');
      expect(gitOut(at('foundry'), 'status', '--porcelain')).toBe('');
      expect(gitOut(at('foundry'), 'worktree', 'list').split('\n')).toHaveLength(1);
    }, 60_000);
  }

  test('a later run still reports an incomplete adoption and says exactly what to run', () => {
    const { train, at } = offlineTrain();
    mark(at('foundry'), 'adopt-fails');
    train();
    const second = train();
    expect(second.out).toContain(
      `⏳ adopting @inixiative/archive on ${adoption} — incomplete (train:adopt failed)`,
    );
    expect(second.out).not.toContain('never pushed: push it');
    expect(second.out).toContain('bun run train:adopt && bun run check');
    expect(second.out).toContain("--trailer 'Train-Adopt: complete'");
    expect(second.out).toContain(
      `@inixiative/foundry: ${adoption} — incomplete (train:adopt failed)`,
    );
    expect(second.out).toContain('blessed: nothing');

    // Finished by hand with the trailer, the branch is an ordinary pending adoption again.
    run(
      at('foundry'),
      realGit,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'finish',
      '--trailer',
      'Train-Adopt: complete',
    );
    const branchTip = gitOut(at('foundry'), 'rev-parse', 'HEAD');
    run(at('foundry'), realGit, 'reset', '-q', '--hard', 'HEAD~1');
    run(at('foundry'), realGit, 'update-ref', `refs/heads/${adoption}`, branchTip);
    const third = train();
    expect(third.out).toContain(`${adoption} — never pushed: push it`);
    expect(third.out).not.toContain('incomplete (');
  }, 90_000);

  test('a failed train:adopt that edits a package.json leaves that edit out of the adoption', () => {
    const { train, at } = offlineTrain();
    mark(at('foundry'), 'adopt-fails');
    mark(at('foundry'), 'adopt-touches-pkg');
    train();
    const onBranch = gitOut(at('foundry'), 'show', `${adoption}:package.json`);
    expect(onBranch).toContain('"^0.19.0"');
    expect(onBranch).not.toContain('0.5.0-adopt');
    expect(gitOut(at('foundry'), 'show', `${output}:package.json`)).toContain('0.5.0-adopt');
  }, 60_000);

  test('a passing adoption commits what train:adopt produced, never what the check left', () => {
    const { train, at } = offlineTrain();
    mark(at('foundry'), 'check-writes');
    const { out } = train();
    expect(out).toContain(`@inixiative/foundry: ${adoption} — opened this run`);
    const tree = gitOut(at('foundry'), 'ls-tree', '-r', '--name-only', adoption);
    expect(tree).toContain('adopted');
    expect(tree).toContain('drift.pending.json');
    expect(tree).not.toContain('check-artifact.txt');
    expect(gitOut(at('foundry'), 'branch', '--list', output)).toBe('');
  }, 60_000);

  test('the check after train:adopt times out as a failure', () => {
    const { train, at } = offlineTrain();
    mark(at('foundry'), 'check-hangs');
    const { out } = train('--adopt-check-timeout=1');
    expect(out).toContain('check timed out after 1s in @inixiative/foundry after train:adopt');
    expect(out).toContain(
      `@inixiative/foundry: ${adoption} — incomplete (check failed after train:adopt)`,
    );
  }, 60_000);

  test("every check the train runs is the machine's one full check", () => {
    const { train, at, config, calls } = offlineTrain();
    train();
    for (const dir of [at('archive'), at('foundry'), at('oracle')])
      expect(calls()).toContain(`check runs under bounded (in ${realpathSync(dir)})`);
    expect(calls()).toMatch(/check runs under bounded \(in .*\.worktrees/);
    // Config's own check is `npm publish`'s prepublishOnly, so the train doesn't run it as well.
    expect(calls()).not.toContain(`check runs under bounded (in ${realpathSync(config)})`);
    expect(calls()).toContain(`npm publish (in ${realpathSync(config)})`);
  }, 60_000);

  test('a check that failed is not run again when train:adopt changed nothing', () => {
    const { train, at, calls } = offlineTrain();
    mark(at('foundry'), 'adopt-writes-nothing');
    const { out } = train();
    expect(out).toContain(
      `@inixiative/foundry: ${adoption} — incomplete (check failed, and train:adopt changed nothing)`,
    );
    expect(calls()).not.toMatch(/check runs under bounded \(in .*\.worktrees/);
  }, 60_000);

  test('a publish waits for the document installs read, not the one npm view reads', () => {
    const { train, registry, calls } = offlineTrain();
    write(join(registry, '@inixiative_archive.lags'), '');
    const { status, out } = train();
    expect(status).toBe(0);
    expect(out).toContain('candidate @inixiative/archive@0.19.0');
    const asked = calls().match(/curl .*@inixiative\/archive /g) ?? [];
    expect(asked.length).toBe(2);
  }, 60_000);

  test('a package is checked once: its publish only builds', () => {
    const { train, at, calls } = offlineTrain();
    const pkg = JSON.parse(readFileSync(join(at('archive'), 'package.json'), 'utf8'));
    write(join(at('archive'), 'package.json'), {
      ...pkg,
      scripts: { build: 'tsup', prepublishOnly: 'bun run check && bun run build' },
    });
    run(at('archive'), realGit, 'add', '-A');
    run(
      at('archive'),
      realGit,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      'commit',
      '-qm',
      'scripts',
    );
    expect(train().status).toBe(0);
    const archive = realpathSync(at('archive'));
    const inArchive = calls()
      .split('\n')
      .filter((call) => call.endsWith(`(in ${archive})`) && /^(npm publish|bun run)/.test(call));
    expect(inArchive).toEqual([
      `bun run check (in ${archive})`,
      `bun run build (in ${archive})`,
      `npm publish --ignore-scripts (in ${archive})`,
    ]);
  }, 60_000);

  test('publishing config runs its full check', () => {
    const { scripts } = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8'));
    expect(scripts.prepublishOnly).toStartWith('bun run check && ');
  });

  test('a config checkout with uncommitted changes stops the train before it starts', () => {
    const { train, bom, config, calls } = offlineTrain();
    const hold = { ...bom(), holds: { '@inixiative/archive': { below: '0.19.0', reason: 'x' } } };
    write(join(config, 'versions.json'), hold);
    const { status, out } = train();
    expect(status).toBe(1);
    expect(out).toContain('uncommitted changes');
    expect(bom()).toEqual(hold);
    expect(calls()).not.toContain('npm publish');
  }, 60_000);

  test('a config publish that fails leaves its checkout as it was, and the next train ships it', () => {
    const { train, bom, config, registry } = offlineTrain();
    const head = gitOut(config, 'rev-parse', 'HEAD');
    write(join(registry, 'refuses-config'), '');
    const failed = train();
    expect(failed.status).toBe(1);
    expect(failed.out).toContain('publish failed for @inixiative/config');
    expect(gitOut(config, 'rev-parse', 'HEAD')).toBe(head);
    expect(gitOut(config, 'status', '--porcelain')).toBe('');

    rmSync(join(registry, 'refuses-config'));
    const second = train();
    expect(second.out).toContain('published: @inixiative/config@1.0.1');
    expect(bom().candidates).toEqual({ '@inixiative/archive': '0.19.0' });
  }, 60_000);

  test('a dry run says how an adoption would be decided', () => {
    const { train } = offlineTrain();
    const { out } = train('--dry-run');
    expect(out).toContain(
      `[dry-run] would, if its check fails against the candidates, open ${adoption} in @inixiative/foundry: re-lock, run train:adopt, then the check — complete if both pass, else incomplete with the re-lock only and train:adopt's output saved on ${output}`,
    );
  }, 60_000);

  test('an adoption its hooks reject leaves no branch behind and holds the candidate', () => {
    const { train, bom, at } = offlineTrain();
    write(join(at('foundry'), '.git', 'hooks', 'pre-commit'), '#!/bin/sh\nexit 1\n');
    chmodSync(join(at('foundry'), '.git', 'hooks', 'pre-commit'), 0o755);
    const { out } = train();
    expect(out).toContain('its hooks reject the adoption');
    expect(out).toContain('@inixiative/foundry: the train could not commit it — adopt by hand');
    expect(bom().candidates).toEqual({ '@inixiative/archive': '0.19.0' });
    expect(gitOut(at('foundry'), 'branch', '--list', 'train/*')).toBe('');
    expect(gitOut(at('foundry'), 'status', '--porcelain')).toBe('');
    expect(gitOut(at('foundry'), 'worktree', 'list').split('\n')).toHaveLength(1);
  }, 30_000);
});

describe('holds', () => {
  test('a held package publishes but is never recorded, applied or blessed until the hold lifts', () => {
    const { train, bom, at, config, registry } = offlineTrain();
    const commitBom = (next: Record<string, unknown>) => {
      write(join(config, 'versions.json'), next);
      run(config, realGit, 'add', 'versions.json');
      run(
        config,
        realGit,
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t',
        'commit',
        '-q',
        '-m',
        'bom',
      );
    };
    const hold = {
      below: '0.19.0',
      reason: 'breaking grants contract',
      until: 'the Kingdom cutover',
      owner: 'inixiative-bf',
    };
    commitBom({ ...bom(), holds: { '@inixiative/archive': hold } });
    const adoptions = () => gitOut(at('foundry'), 'branch', '--list', 'train/*');

    // Run 1: archive 0.19.0 is ahead of npm. It publishes, but the hold keeps it out of the BOM,
    // so no repo moves onto it and config has nothing to release.
    const first = train();
    expect(first.status).toBe(0);
    expect(readFileSync(join(registry, '@inixiative_archive'), 'utf8')).toContain('0.19.0');
    expect(first.out).toContain(
      '@inixiative/archive@0.19.0 published, held below 0.19.0 (breaking grants contract) — not recorded',
    );
    expect(first.out).toContain(
      'held: @inixiative/archive below 0.19.0 — breaking grants contract (until the Kingdom cutover; owner inixiative-bf)',
    );
    expect(bom().candidates).toBeUndefined();
    expect(bom().ecosystem['@inixiative/config']).toBe('1.0.0');
    expect(adoptions()).toBe('');

    // Run 2: 0.19.0 is on npm at archive's local version, neither blessed nor a candidate. A hold
    // keeps it from being rediscovered.
    const second = train();
    expect(second.out).toContain(
      '@inixiative/archive@0.19.0 on npm, held below 0.19.0 (breaking grants contract) — not recorded',
    );
    expect(bom().candidates).toBeUndefined();

    // A held version already recorded as a candidate is neither applied nor blessed.
    commitBom({ ...bom(), candidates: { '@inixiative/archive': '0.19.0' } });
    const third = train();
    expect(third.out).toContain('blessed: nothing');
    expect(third.out).toContain(
      'held: @inixiative/archive below 0.19.0 — breaking grants contract (until the Kingdom cutover; owner inixiative-bf); candidate 0.19.0 not applied',
    );
    expect(bom().agentic['@inixiative/archive']).toBe('0.18.0');
    expect(bom().candidates).toEqual({ '@inixiative/archive': '0.19.0' });
    expect(adoptions()).toBe('');

    // Lifting is deleting the entry: the next train moves repos onto the candidate as usual.
    const { holds: _lifted, ...lifted } = bom();
    commitBom(lifted);
    const fourth = train();
    expect(fourth.out).not.toContain('held:');
    expect(fourth.out).toContain('against the candidates — it adopts them on a branch');
    expect(adoptions()).toContain('train/adopt-archive-0.19.0');
  }, 90_000);
});

describe('parseCommandLine', () => {
  test('reads train flags', () => {
    expect(parseCommandLine(['train', '/root', '--lane=agentic', '--dry-run'])).toMatchObject({
      command: 'train',
      positionals: ['/root'],
      lane: 'agentic',
      dryRun: true,
      push: false,
      adoptCheckTimeout: 1800,
    });
    expect(parseCommandLine(['train', '/root', '--adopt-check-timeout=90']).adoptCheckTimeout).toBe(
      90,
    );
    expect(() => parseCommandLine(['train', '/root', '--adopt-check-timeout=soon'])).toThrow(
      UsageError,
    );
    expect(() => parseCommandLine(['check', '--adopt-check-timeout=90'])).toThrow(UsageError);
  });

  test('a flag belongs to its command only', () => {
    expect(() => parseCommandLine(['sync', '--push'])).toThrow(UsageError);
    expect(() => parseCommandLine(['check', '--dry-run'])).toThrow(UsageError);
    expect(() => parseCommandLine(['scan', '--force'])).toThrow(UsageError);
    expect(parseCommandLine(['sync', '--force', '--no-install'])).toMatchObject({
      force: true,
      noInstall: true,
    });
  });

  test('rejects unknown commands, lanes and presets', () => {
    expect(() => parseCommandLine(['publish'])).toThrow(UsageError);
    expect(() => parseCommandLine(['train', '--lane=everything'])).toThrow(UsageError);
    expect(() => parseCommandLine(['check', '--preset=vue'])).toThrow(UsageError);
  });

  test('a forgotten dash is an error, not a real train', () => {
    expect(() => parseCommandLine(['train', '/root', 'dry-run'])).toThrow(
      'unexpected argument dry-run — did you mean --dry-run?',
    );
    expect(() => parseCommandLine(['ports', 'a', 'b'])).toThrow(UsageError);
  });

  test('a flag given twice is an error', () => {
    expect(() =>
      parseCommandLine(['train', '/root', '--lane=agentic', '--lane=primitives']),
    ).toThrow('--lane given more than once');
  });
});
