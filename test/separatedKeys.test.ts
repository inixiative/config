import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseCommandLine, UsageError } from '../src/args';
import {
  checkSeparatedKeys,
  SEPARATED_KEYS_DIR,
  scanSeparatedKeys,
  writeSeparatedKeysBaseline,
} from '../src/separatedKeys';

const dirs: string[] = [];
const repo = (files: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), 'separated-keys-'));
  dirs.push(dir);
  for (const [path, body] of Object.entries(files)) {
    const full = join(dir, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  return dir;
};

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('separated keys: pass', () => {
  test('regex character-class literals and escaped pattern strings pass', () => {
    const dir = repo({
      'src/clean.ts': [
        'export const CTRL = /[\\u0000-\\u001f]/g;',
        'export const SAFE = /^[^\\r\\n\\0]+$/;',
        "export const POSIX = { ascii: '\\\\u0000-\\\\u007f', cntrl: '\\\\u0000-\\\\u001f\\\\u007f' };",
      ].join('\n'),
    });
    expect(scanSeparatedKeys(dir)).toEqual([]);
  });

  test('NUL-byte validation checks (.includes / .indexOf / .lastIndexOf) pass', () => {
    const dir = repo({
      'src/guard.ts': [
        "export const invalid = (s: string) => s.includes('\\0') || s.indexOf('\\u0000') >= 0 || s.lastIndexOf('\\x00') >= 0;",
      ].join('\n'),
    });
    expect(scanSeparatedKeys(dir)).toEqual([]);
  });

  test('cryptographic hash/HMAC .update() framing passes', () => {
    const dir = repo({
      'src/hash.ts': [
        'export const blob = (h: { update(s: string): void }, n: number) => {',
        "  h.update('blob ' + n + '\\0');",
        '  h.update(`prefix\\0$' + '{n}`);',
        "  h.update('\\u0000');",
        '};',
      ].join('\n'),
    });
    expect(scanSeparatedKeys(dir)).toEqual([]);
  });

  test('exempts @inixiative/field-map src/separatedKey.ts only', () => {
    const dir = repo({
      'package.json': JSON.stringify({ name: '@inixiative/field-map' }),
      'src/separatedKey.ts': "export const KEY_SEPARATOR = '\\u0000';\n",
      'src/other.ts': 'export const bad = (a: string, b: string) => `$' + '{a}\\u0000$' + '{b}`;\n',
    });
    expect(scanSeparatedKeys(dir).map((hit) => hit.path)).toEqual(['src/other.ts']);
  });

  test('skips tests, fixtures, generated code, and declaration files', () => {
    const dir = repo({
      'test/keys.test.ts': "export const k = 'a\\u0000b';\n",
      'src/foo.test.ts': "export const k = 'a\\0b';\n",
      'src/generated/out.ts': "export const k = 'a\\0b';\n",
      'src/types.d.ts': "export type Sep = '\\u0000';\n",
    });
    expect(scanSeparatedKeys(dir)).toEqual([]);
  });
});

describe('separated keys: fail', () => {
  test('flags raw \\u0000, \\x00, and \\0 in template literals, join, split, and constants', () => {
    const dir = repo({
      'src/keys.ts': [
        "const SEP = '\\u0000';",
        'export const a = (x: string, y: string) => `$' + '{x}\\u0000$' + '{y}`;',
        'export const b = (x: string, y: string) => `$' + '{x}\\0$' + '{y}`;',
        "export const c = (xs: string[]) => xs.join('\\x00');",
        "export const d = (k: string) => k.split('\\0');",
      ].join('\n'),
    });
    const hits = scanSeparatedKeys(dir);
    expect(hits.map((hit) => hit.line)).toEqual([1, 2, 3, 4, 5]);
    expect(hits.every((hit) => hit.rule === 'raw-nul-separator')).toBe(true);
  });

  test('flags plain JS browser modules too', () => {
    const dir = repo({
      'src/viewer/checklist.js': [
        'export const pair = (a, b) => `$' + '{a}\\u0000$' + '{b}`;',
        "export const split = (k) => k.split('\\u0000');",
      ].join('\n'),
    });
    expect(scanSeparatedKeys(dir).map((hit) => hit.line)).toEqual([1, 2]);
  });

  test('deduplicates multiple NUL spans inside one template literal to one hit', () => {
    const dir = repo({
      'src/multi.ts':
        'export const k = (a: string, b: string, c: string) => `$' +
        '{a}\\u0000$' +
        '{b}\\u0000$' +
        '{c}`;\n',
    });
    expect(scanSeparatedKeys(dir)).toHaveLength(1);
  });

  test('honors allow.txt and shrinking baseline.txt', () => {
    const dir = repo({
      'src/git.ts': "export const parse = (out: string) => out.split('\\0');\n",
      'src/legacy.ts': 'export const k = (a: string, b: string) => `$' + '{a}\\0$' + '{b}`;\n',
      [`${SEPARATED_KEYS_DIR}/allow.txt`]: 'src/git.ts\traw-nul-separator\n',
    });
    expect(checkSeparatedKeys(dir).findings.filter((f) => f.level === 'error')).toHaveLength(1);

    const written = writeSeparatedKeysBaseline(dir);
    expect(written).toEqual({ written: 1, refused: [] });
    expect(readFileSync(join(dir, SEPARATED_KEYS_DIR, 'baseline.txt'), 'utf8')).toContain(
      'src/legacy.ts\traw-nul-separator\t1',
    );
    const afterBaseline = checkSeparatedKeys(dir).findings;
    expect(afterBaseline.filter((f) => f.level === 'error')).toHaveLength(0);
    expect(afterBaseline.filter((f) => f.level === 'warn')).toHaveLength(1);
  });
});

describe('separated-keys command line', () => {
  test('parses separated-keys and --write-baseline', () => {
    expect(parseCommandLine(['separated-keys', '/repo', '--write-baseline'])).toMatchObject({
      command: 'separated-keys',
      positionals: ['/repo'],
      writeBaseline: true,
    });
    expect(() => parseCommandLine(['separated-keys', '--preset=base'])).toThrow(UsageError);
  });
});
