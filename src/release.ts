import { setTimeout as sleep } from 'node:timers/promises';
import { blessedVersions, compare, isTrainRunning, loadManifest, ownVersion } from './lib';
import { portsFor } from './ports';
import { isServedByRegistry } from './registry';

const CONDUCTOR = 'release-train';
const schedules = `http://localhost:${portsFor('foundry').http}/api/schedules`;

type ConductorRun = { threadId: string; outcome: string; text?: string };

const askFoundry = async <Answer>(path = '', init?: RequestInit): Promise<Answer> => {
  const answer = await fetch(`${schedules}${path}`, init).catch(() => {
    throw new Error(`Foundry, which runs the conductor, isn't answering at ${schedules}`);
  });
  return answer.json() as Promise<Answer>;
};

const latestRun = async (): Promise<ConductorRun | undefined> => {
  const { schedules: all } = await askFoundry<{
    schedules: { schedule: { id: string }; latest?: ConductorRun }[];
  }>();
  return all.find(({ schedule }) => schedule.id === CONDUCTOR)?.latest;
};

/** Starts a conductor run; its thread, or null when one was already going. */
const startRun = async (): Promise<string | null> => {
  const { run, error } = await askFoundry<{
    run?: { outcome: string; threadId?: string; reason?: string };
    error?: string;
  }>(`/${CONDUCTOR}/run`, { method: 'POST' });
  if (run?.outcome === 'skipped') return null;
  if (run?.outcome === 'started' && run.threadId) return run.threadId;
  throw new Error(`the conductor did not start: ${error ?? run?.reason}`);
};

/**
 * Whether repos can move onto this version: the config npm serves lists it, blessed or a candidate.
 * npm serving the package alone is not enough, since `check` refuses a version config doesn't list.
 */
export const isReleased = (name: string, version: string, manifest = loadManifest()): boolean =>
  [blessedVersions(manifest)[name], manifest.candidates?.[name]].some(
    (listed) => listed && compare(listed, version) >= 0,
  ) && isServedByRegistry('@inixiative/config', ownVersion());

/**
 * Get a queued release out: start the conductor as soon as it is free, and again after a run that
 * was already going. Null once `released`, or why the run started for it ended without releasing it.
 */
export const whyNotReleased = async (
  released: () => boolean,
  { pollMs = 10_000, lockPath }: { pollMs?: number; lockPath?: string } = {},
): Promise<string | null> => {
  let started: string | null = null;
  for (;;) {
    // Read before `released`, so a run that has ended has already released what it was going to.
    const run = await latestRun();
    const working = run?.outcome === 'working' || isTrainRunning(lockPath);
    if (released()) return null;
    if (!working && started && run?.threadId === started)
      return `the conductor's run ended (${run.outcome}): ${run.text ?? 'it left no message'}`;
    if (!working) started = await startRun();
    await sleep(pollMs);
  }
};
