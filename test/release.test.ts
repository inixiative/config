import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadManifest, ownVersion } from '../src/lib';
import { isReleased, releaseThroughConductor } from '../src/release';

/**
 * A Foundry whose conductor starts a run when asked. `polls` says how each poll finds the newest
 * run; the version is out once a poll sets `out`.
 */
let home: string;
let out: boolean;
const { PATH } = process.env;
beforeEach(() => {
  out = false;
  home = mkdtempSync(join(tmpdir(), 'inixiative-release-'));
});
afterEach(() => {
  process.env.PATH = PATH;
  rmSync(home, { recursive: true, force: true });
});

type Run = { threadId: string; outcome: string; text?: string };
/** `polls[i]` is the newest run at poll i, the last one from then on; `starts` answer each start. */
const foundry = (polls: (Run | (() => Run))[], starts: Record<string, string>[]) => {
  let polled = 0;
  let started = 0;
  const calls = spyOn(globalThis, 'fetch').mockImplementation((async (
    _url: string,
    init?: RequestInit,
  ) => {
    if (init?.method === 'POST') return Response.json({ run: starts[started++] });
    const poll = polls[Math.min(polled++, polls.length - 1)];
    const { outcome, ...latest } = typeof poll === 'function' ? poll() : poll;
    const { threadId } = latest;
    // As Foundry answers when a start was refused because this run is going.
    const health = [
      { threadId, outcome: 'skipped' },
      { threadId, outcome },
    ];
    const conductor = { schedule: { id: 'release-train' }, health, latest };
    return Response.json({ schedules: [conductor] });
  }) as typeof fetch);
  return { started: () => started, [Symbol.dispose]: () => calls.mockRestore() };
};
const old: Run = { threadId: 'old', outcome: 'clean' };
const release = () =>
  releaseThroughConductor(() => out, {
    pollMs: 1,
    restartMs: 20,
    lockPath: join(home, 'train.lock'),
  });

describe('release', () => {
  test('starts nothing when the version is already out', async () => {
    out = true;
    using conductor = foundry([old], []);
    expect(await release()).toBeNull();
    expect(conductor.started()).toBe(0);
  });

  test('starts the conductor at once and ends when the version is out', async () => {
    using conductor = foundry(
      [
        old,
        { threadId: 'mine', outcome: 'working' },
        () => {
          out = true;
          return { threadId: 'mine', outcome: 'working' };
        },
      ],
      [{ outcome: 'started', threadId: 'mine' }],
    );
    expect(await release()).toBeNull();
    expect(conductor.started()).toBe(1);
  });

  test('starts the next run when one already going ends without the version', async () => {
    using conductor = foundry(
      [
        { threadId: 'other', outcome: 'working' },
        { threadId: 'other', outcome: 'clean' },
        () => {
          out = true;
          return { threadId: 'mine', outcome: 'working' };
        },
      ],
      [{ outcome: 'started', threadId: 'mine' }],
    );
    expect(await release()).toBeNull();
    expect(conductor.started()).toBe(1);
  });

  test("ends with the conductor's reason when its own run ends without the version", async () => {
    using conductor = foundry(
      [old, { threadId: 'mine', outcome: 'asked', text: 'signet fails its check' }],
      [{ outcome: 'started', threadId: 'mine' }],
    );
    expect(await release()).toBe("the conductor's run ended (asked): signet fails its check");
    expect(conductor.started()).toBe(1);
  });

  test("another session's run, begun since, answers for this release too", async () => {
    using conductor = foundry(
      [
        old,
        { threadId: 'other', outcome: 'working' },
        { threadId: 'other', outcome: 'asked', text: 'signet fails its check' },
      ],
      [{ outcome: 'skipped', threadId: 'other' }],
    );
    expect(await release()).toBe("the conductor's run ended (asked): signet fails its check");
    expect(conductor.started()).toBe(1);
  });

  test('waits while Foundry restarts', async () => {
    using _ = foundry(
      [
        { threadId: 'other', outcome: 'working' },
        () => {
          throw new Error('refused');
        },
        () => {
          out = true;
          return { threadId: 'other', outcome: 'working' };
        },
      ],
      [],
    );
    expect(await release()).toBeNull();
  });

  test('starts nothing while a train outlives the run that started it', async () => {
    writeFileSync(
      join(home, 'train.lock'),
      JSON.stringify({ pid: process.pid, hostname: hostname(), processStart: null }),
    );
    using conductor = foundry(
      [
        old,
        () => {
          out = true;
          return old;
        },
      ],
      [],
    );
    expect(await release()).toBeNull();
    expect(conductor.started()).toBe(0);
  });

  test('says so when Foundry is off or refuses', async () => {
    const off = spyOn(globalThis, 'fetch').mockRejectedValue(new Error('refused'));
    await expect(release()).rejects.toThrow(
      "isn't answering at http://localhost:4500/api/schedules",
    );
    off.mockRestore();
    using _ = foundry([old], [{ outcome: 'failed', reason: 'no login' }]);
    await expect(release()).rejects.toThrow('the conductor did not start: no login');
  });
});

test('a version is released once the config npm serves lists it', () => {
  const npmServes = (version: string) => {
    writeFileSync(join(home, 'curl'), `#!/bin/sh\nprintf '{"versions":{"${version}":{}}}'\n`);
    chmodSync(join(home, 'curl'), 0o755);
    process.env.PATH = `${home}:${PATH}`;
  };
  const signet = '@inixiative/signet';
  const listed = (agentic: string, candidate?: string) => ({
    ...loadManifest(),
    agentic: { [signet]: agentic },
    candidates: candidate ? { [signet]: candidate } : undefined,
  });
  npmServes(ownVersion());
  expect(isReleased(signet, '1.2.0', listed('1.1.0'))).toBe(false);
  expect(isReleased(signet, '1.2.0', listed('1.1.0', '1.2.0'))).toBe(true);
  expect(isReleased(signet, '1.2.0', listed('1.3.0'))).toBe(true);
  npmServes('0.0.1');
  expect(isReleased(signet, '1.2.0', listed('1.2.0'))).toBe(false);
});
