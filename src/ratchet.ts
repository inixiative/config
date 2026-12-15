import { spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { Finding } from './lib';

const GIT_MAX_BUFFER = 64 * 1024 * 1024;

const walk = (root: string, skipped: RegExp, dir = '', out: string[] = []): string[] => {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory() && !skipped.test(`${rel}/`)) walk(root, skipped, rel, out);
    else if (entry.isFile() && !skipped.test(rel)) out.push(rel);
  }
  return out;
};

/** Tracked files in a git checkout (ignored and generated files never ship); every file otherwise. */
export const fetchRepoFiles = (root: string, skipped: RegExp): string[] => {
  if (existsSync(join(root, '.git'))) {
    const listed = spawnSync(
      'git',
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      { cwd: root, encoding: 'utf8', maxBuffer: GIT_MAX_BUFFER },
    );
    if (listed.status === 0) {
      return listed.stdout
        .split('\0')
        .filter((path) => path.length > 0 && !skipped.test(path))
        .sort();
    }
  }
  return walk(root, skipped).sort();
};

/** A regular file's text; a symlink, directory or vanished path reads as nothing. */
export const fetchTextFile = (filePath: string): string | null => {
  try {
    return lstatSync(filePath).isFile() ? readFileSync(filePath, 'utf8') : null;
  } catch {
    return null;
  }
};

const fetchList = (root: string, file: string): string[] => {
  const filePath = join(root, file);
  if (!existsSync(filePath)) return [];
  return readFileSync(filePath, 'utf8')
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '' && !line.trimStart().startsWith('#'));
};

/**
 * `<rule>` allows a rule everywhere; `<path>\t<rule>` in one file, or under a directory when the
 * path ends in `/`.
 */
const allowedBy = (lines: string[]) => {
  const rules = lines.map((line) => {
    const [first, second] = line.split('\t');
    return second === undefined
      ? { path: '', rule: first.trim() }
      : { path: first.trim(), rule: second.trim() };
  });
  return (path: string, rule: string) =>
    rules.some(
      (entry) =>
        entry.rule === rule &&
        (entry.path === '' ||
          entry.path === path ||
          (entry.path.endsWith('/') && path.startsWith(entry.path))),
    );
};

const BASELINE_LINE = /^([^\t]+)\t([^\t]+)\t([1-9]\d*)$/;

const fetchBaseline = (
  root: string,
  baselineFile: string,
): { counts: Map<string, number>; malformed: string[] } => {
  const counts = new Map<string, number>();
  const malformed: string[] = [];
  for (const line of fetchList(root, baselineFile)) {
    const match = BASELINE_LINE.exec(line);
    if (!match) {
      malformed.push(line);
      continue;
    }
    const key = `${match[1]}\t${match[2]}`;
    if (counts.has(key)) {
      malformed.push(line);
      continue;
    }
    counts.set(key, Number(match[3]));
  }
  return { counts, malformed };
};

type RatchetSpec<H extends { path: string }> = {
  dir: string;
  command: string;
  ruleLabel: string;
  hitLabel: string;
  staleVerb: string;
  fixHint: string;
  baselineIntro: string;
  scan: (root: string) => H[];
  ruleOf: (hit: H) => string;
  formatHit: (hit: H) => string;
};

export const makeRatchet = <H extends { path: string }>(spec: RatchetSpec<H>) => {
  const allowFile = `${spec.dir}/allow.txt`;
  const baselineFile = `${spec.dir}/baseline.txt`;

  const unallowedHits = (root: string): { hits: H[]; counts: Map<string, number> } => {
    const allowed = allowedBy(fetchList(root, allowFile));
    const hits = spec.scan(root).filter((hit) => !allowed(hit.path, spec.ruleOf(hit)));
    const counts = new Map<string, number>();
    for (const hit of hits) {
      const key = `${hit.path}\t${spec.ruleOf(hit)}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return { hits, counts };
  };

  const check = (root: string): { findings: Finding[]; hits: H[] } => {
    const { hits, counts } = unallowedHits(root);
    const { counts: baseline, malformed } = fetchBaseline(root, baselineFile);
    const findings: Finding[] = malformed.map((line) => ({
      level: 'error',
      message: `${baselineFile}: "${line}" is not <path>\\t<${spec.ruleLabel}>\\t<count> → rewrite it with ${spec.command} --write-baseline`,
    }));

    for (const [key, count] of counts) {
      const known = baseline.get(key) ?? 0;
      if (count <= known) continue;
      const fresh = hits.filter((hit) => `${hit.path}\t${spec.ruleOf(hit)}` === key).slice(known);
      for (const hit of fresh) {
        findings.push({ level: 'error', message: spec.formatHit(hit) });
      }
    }
    for (const [key, known] of baseline) {
      const count = counts.get(key) ?? 0;
      if (count >= known) continue;
      const [path, rule] = key.split('\t');
      findings.push({
        level: 'error',
        message:
          count === 0
            ? `${baselineFile}: ${path} no longer ${spec.staleVerb} ${rule} → delete its line`
            : `${baselineFile}: ${path} ${spec.staleVerb} ${rule} ${count}× now, not ${known} → lower its count`,
      });
    }
    const baselined = [...counts].reduce(
      (sum, [key, count]) => sum + Math.min(count, baseline.get(key) ?? 0),
      0,
    );
    if (baselined > 0) {
      findings.push({
        level: 'warn',
        message: `${baselined} ${spec.hitLabel}${baselined === 1 ? '' : 's'} in ${baselineFile} (not blocking; ${spec.fixHint})`,
      });
    }
    return { findings, hits };
  };

  const writeBaseline = (root: string): { written: number; refused: string[] } => {
    const { counts } = unallowedHits(root);
    const path = join(root, baselineFile);
    if (existsSync(path)) {
      const { counts: baseline } = fetchBaseline(root, baselineFile);
      const refused = [...counts]
        .filter(([key, count]) => count > (baseline.get(key) ?? 0))
        .map(
          ([key, count]) =>
            `${key.replace('\t', ' ')} ${count}× (baseline ${baseline.get(key) ?? 0})`,
        );
      if (refused.length > 0) return { written: 0, refused };
    }
    const lines = [...counts]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, n]) => `${key}\t${n}`);
    if (lines.length === 0) {
      rmSync(path, { force: true });
      return { written: 0, refused: [] };
    }
    const header = [
      `# ${spec.baselineIntro} (@inixiative/config check).`,
      `# One per line: <path>\\t<${spec.ruleLabel}>\\t<count>. Fix and lower or delete its line.`,
      `# Rewrite after fixing: inixiative-config ${spec.command} --write-baseline (it refuses to grow).`,
    ];
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${[...header, ...lines].join('\n')}\n`);
    return { written: lines.length, refused: [] };
  };

  return { check, writeBaseline };
};
