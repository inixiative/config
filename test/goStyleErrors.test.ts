import { afterEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseCommandLine, UsageError } from '../src/args';
import {
  checkGoStyleErrors,
  GO_STYLE_ERRORS_DIR,
  scanGoStyleErrors,
  writeGoStyleErrorsBaseline,
} from '../src/goStyleErrors';

const temps: string[] = [];

const createTempRepo = (files: Record<string, string>): string => {
  const dir = mkdtempSync(join(tmpdir(), 'go-style-errors-'));
  temps.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  return dir;
};

afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const errors = (dir: string): string[] =>
  checkGoStyleErrors(dir)
    .findings.filter((finding) => finding.level === 'error')
    .map((finding) => finding.message);

describe('go-style errors: pass', () => {
  test('clean throwing code, error factories, non-error ok unions, caught rethrows, and test files pass', () => {
    const dir = createTempRepo({
      'src/clean.ts': `
        export class DomainError extends Error {}

        export const makeDomainError = (msg: string): DomainError => new DomainError(msg);

        export const assertPositive = (n: number): number => {
          if (n <= 0) throw makeDomainError('must be positive');
          return n;
        };

        export type Presence<T> = { ok: true; value: T } | { ok: false };
        export type LockResult = { ok: true; release: () => void } | { ok: false; heldBy: number };

        export const runWithSignal = (fn: () => void): void => {
          let waitSignal: unknown;
          try {
            fn();
          } catch (error) {
            waitSignal = error;
          }
          if (waitSignal) throw waitSignal;
        };

        export const callThirdParty = (sdk: () => { error?: string }): void => {
          const { error } = sdk();
          if (error) throw new DomainError(error);
        };
      `,
      'src/clean.test.ts': `
        export const helper = (): Error | null => null;
      `,
      'test/fixtures.ts': `
        export const helper = (): Error | null => new Error('test');
      `,
      'src/types.d.ts': `
        export declare function external(): Error | null;
      `,
    });

    expect(scanGoStyleErrors(dir)).toEqual([]);
    expect(checkGoStyleErrors(dir).findings).toEqual([]);
  });

  test('shadowed catch, destructuring, for-loop variables, non-call catch reassignment, and nested getters/setters/constructors do not false-positive', () => {
    const dir = createTempRepo({
      'src/scopes.ts': `
        declare function makeInitial(): unknown;
        declare function work(): void;

        export const shadowedCases = (res: { err?: unknown }, list: unknown[]): void => {
          const err = makeInitial();
          try {
            work();
          } catch (err) {
            if (err) throw err;
          }
          {
            const { err } = res;
            if (err) throw err;
          }
          for (const err of list) {
            if (err) throw err;
          }
          void err;
        };

        export const reassignedInCatch = (): void => {
          let err: unknown = makeInitial();
          try {
            work();
          } catch (caught) {
            err = caught;
          }
          if (err) throw err;
        };

        export const makeHandle = (enabled: boolean) => {
          if (!enabled) return null;
          return {
            get error() {
              return new Error('idle');
            },
          };
        };

        export const outerLeakGuard = (): void => {
          const err = makeInitial();
          class Inner {
            constructor(err: unknown) {
              if (err) throw err;
            }
            set value(err: unknown) {
              if (err) throw err;
            }
          }
          void err;
          void Inner;
        };
      `,
    });

    expect(scanGoStyleErrors(dir)).toEqual([]);
  });

  test('falls back to config typescript when target repo has a typescript package without compiler API (e.g. TS 7)', () => {
    const dir = createTempRepo({
      'package.json': JSON.stringify({ name: 'stub-ts7-repo' }),
      'node_modules/typescript/package.json': JSON.stringify({
        name: 'typescript',
        version: '7.0.2',
        main: 'index.js',
      }),
      'node_modules/typescript/index.js': 'module.exports = {};\n',
      'src/a.ts': 'export const f = (): Error | null => null;\n',
    });

    expect(errors(dir)).toEqual([
      expect.stringContaining('src/a.ts:1: f returns Error | null (error-return)'),
    ]);
  });

  test('allow list covers a file and a directory', () => {
    const dir = createTempRepo({
      'src/a.ts': 'export const f = (): Error | null => null;\n',
      'src/legacy/b.ts': 'export type Res = { ok: true } | { ok: false; error: string };\n',
      [`${GO_STYLE_ERRORS_DIR}/allow.txt`]: 'src/a.ts\terror-return\nsrc/legacy/\tok-error-union\n',
    });

    expect(scanGoStyleErrors(dir).length).toBe(2);
    expect(checkGoStyleErrors(dir).findings).toEqual([]);
  });

  test('baselined hits warn without failing', () => {
    const dir = createTempRepo({
      'src/a.ts': 'export const f = (): Error | null => null;\n',
      [`${GO_STYLE_ERRORS_DIR}/baseline.txt`]: 'src/a.ts\terror-return\t1\n',
    });

    const { findings } = checkGoStyleErrors(dir);
    expect(findings.map((finding) => finding.level)).toEqual(['warn']);
    expect(findings[0]?.message).toContain('1 go-style-error hit');
  });
});

describe('go-style errors: fail', () => {
  test('flags explicit Error | null, CustomError | undefined, Promise<Error | null>, getter, and overloads once', () => {
    const dir = createTempRepo({
      'src/a.ts': `
        class CustomError extends Error {}
        export function checkA(x: string): Error | null;
        export function checkA(x: number): Error | null;
        export function checkA(_x: string | number): Error | null { return null; }
        export const checkB = (): CustomError | undefined => undefined;
        export const checkC = async (): Promise<Error | null> => null;
        export class Service {
          checkD(): Error | null { return null; }
          get lastError(): Error | null { return null; }
        }
      `,
    });

    const found = errors(dir);
    expect(found).toHaveLength(5);
    expect(found[0]).toContain('checkA returns Error | null (error-return)');
    expect(found[1]).toContain('checkB returns CustomError | undefined (error-return)');
    expect(found[2]).toContain('checkC returns Promise<Error | null> (error-return)');
    expect(found[3]).toContain('checkD returns Error | null (error-return)');
    expect(found[4]).toContain('lastError returns Error | null (error-return)');
  });

  test('flags unannotated and type-aliased functions returning new Error alongside null/undefined', () => {
    const dir = createTempRepo({
      'src/a.ts': `
        type MaybeProblem = Error | null;
        export const blockFn = (ok: boolean) => {
          if (!ok) return new Error('bad');
          return null;
        };
        export const ternaryFn = (ok: boolean) => (ok ? null : new TypeError('bad'));
        export const aliasedFn = (ok: boolean): MaybeProblem => (ok ? null : new Error('bad'));
      `,
    });

    const found = errors(dir);
    expect(found).toHaveLength(3);
    expect(found[0]).toContain(
      'blockFn returns an Error instance alongside null/undefined (error-return)',
    );
    expect(found[1]).toContain(
      'ternaryFn returns an Error instance alongside null/undefined (error-return)',
    );
    expect(found[2]).toContain(
      'aliasedFn returns an Error instance alongside null/undefined (error-return)',
    );
  });

  test('flags Go-style call-then-rethrow (sync, async, !== null, nested, else branch, call reassignment)', () => {
    const dir = createTempRepo({
      'src/a.ts': `
        declare function checkOne(): unknown;
        declare function checkTwo(): Promise<unknown>;
        declare function proceed(): void;
        export async function run(flag: boolean): Promise<void> {
          const err = checkOne();
          if (err) throw err;
          const asyncErr = await checkTwo();
          if (asyncErr !== null) {
            throw asyncErr;
          } else {
            proceed();
          }
          if (flag) {
            let nested: unknown = null;
            nested = checkOne();
            if (nested !== undefined) throw nested;
          }
        }
      `,
    });

    const found = errors(dir);
    expect(found).toHaveLength(3);
    expect(found[0]).toContain('if (err) throw err (error-rethrow)');
    expect(found[1]).toContain('if (asyncErr) throw asyncErr (error-rethrow)');
    expect(found[2]).toContain('if (nested) throw nested (error-rethrow)');
  });

  test('flags { ok: true } | { ok: false, error } functions, Readonly, and intersection arms', () => {
    const dir = createTempRepo({
      'src/a.ts': `
        export type ActionResult = { ok: true; id: string } | { ok: false; error: string };
        export type IntersectedResult =
          | ({ ok: true } & { id: string })
          | Readonly<{ ok: false; error: string }>;
        export const doWork = async (): Promise<{ ok: true } | { ok: false; errors: string[] }> => ({
          ok: true,
        });
      `,
    });

    const found = errors(dir);
    expect(found).toHaveLength(3);
    expect(found[0]).toContain('type ActionResult');
    expect(found[0]).toContain('(ok-error-union)');
    expect(found[1]).toContain('type IntersectedResult');
    expect(found[2]).toContain('doWork returns an { ok: true } | { ok: false, error } union');
  });

  test('flags validators like any other function', () => {
    const dir = createTempRepo({
      'src/a.ts': `
        export type RuleValidationResult = { ok: true } | { ok: false; errors: string[] };
        export const validateInput = (x: string): { ok: true } | { ok: false; error: string } =>
          x ? { ok: true } : { ok: false, error: 'empty' };
      `,
    });

    const found = errors(dir);
    expect(found).toHaveLength(2);
    expect(found[0]).toContain('type RuleValidationResult');
    expect(found[1]).toContain(
      'validateInput returns an { ok: true } | { ok: false, error } union',
    );
  });

  test('fails on stale, zero-count, duplicate, malformed, or exceeded baseline', () => {
    const dir = createTempRepo({
      'src/a.ts': `
        export const f = (): Error | null => null;
        export const g = (): Error | null => null;
      `,
      [`${GO_STYLE_ERRORS_DIR}/baseline.txt`]: [
        'src/a.ts\terror-return\t1',
        'src/a.ts\terror-return\t2',
        'src/zero.ts\terror-return\t0',
        'src/gone.ts\terror-return\t1',
        'bad-line-without-count',
      ].join('\n'),
    });

    const found = errors(dir);
    expect(found).toEqual([
      expect.stringContaining('"src/a.ts\terror-return\t2" is not'),
      expect.stringContaining('"src/zero.ts\terror-return\t0" is not'),
      expect.stringContaining('"bad-line-without-count" is not <path>\\t<rule>\\t<count>'),
      expect.stringContaining('src/a.ts:3: g returns Error | null (error-return)'),
      `${GO_STYLE_ERRORS_DIR}/baseline.txt: src/gone.ts no longer triggers error-return → delete its line`,
    ]);
  });
});

describe('writing the go-style baseline', () => {
  test('writes when absent, refuses to grow, shrinks, and deletes when empty', () => {
    const dir = createTempRepo({
      'src/a.ts': 'export const f = (): Error | null => null;\n',
    });

    expect(writeGoStyleErrorsBaseline(dir)).toEqual({ written: 1, refused: [] });
    expect(readFileSync(join(dir, GO_STYLE_ERRORS_DIR, 'baseline.txt'), 'utf8')).toContain(
      'src/a.ts\terror-return\t1',
    );
    expect(checkGoStyleErrors(dir).findings.map((finding) => finding.level)).toEqual(['warn']);

    writeFileSync(
      join(dir, 'src/a.ts'),
      'export const f = (): Error | null => null;\nexport const g = (): Error | null => null;\n',
    );
    expect(writeGoStyleErrorsBaseline(dir)).toEqual({
      written: 0,
      refused: ['src/a.ts error-return 2× (baseline 1)'],
    });

    writeFileSync(join(dir, 'src/a.ts'), 'export const f = (): void => {};\n');
    expect(writeGoStyleErrorsBaseline(dir)).toEqual({ written: 0, refused: [] });
    expect(existsSync(join(dir, GO_STYLE_ERRORS_DIR, 'baseline.txt'))).toBe(false);
  });
});

describe('go-style command line', () => {
  test('takes a dir and --write-baseline, nothing else', () => {
    expect(parseCommandLine(['go-style', '/repo', '--write-baseline'])).toMatchObject({
      command: 'go-style',
      positionals: ['/repo'],
      writeBaseline: true,
    });
    expect(() => parseCommandLine(['go-style', '--preset=base'])).toThrow(UsageError);
  });
});
