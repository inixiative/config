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

const fetchLatestRun = async (): Promise<ConductorRun | null> => {
  const { schedules: all } = await askFoundry<{
    schedules: {
      schedule: { id: string };
      health: { threadId?: string; outcome: string }[];
      latest?: { threadId: string; text?: string };
    }[];
  }>();
  const conductor = all.find(({ schedule }) => schedule.id === CONDUCTOR);
  if (!conductor?.latest) return null;
  const { threadId, text } = conductor.latest;
  // A start refused because this run is going is recorded as a skipped run of the same thread.
  const run = conductor.health.find(
    (entry) => entry.threadId === threadId && entry.outcome !== 'skipped',
  );
  return { threadId, text, outcome: run?.outcome ?? 'clean' };
};

/** Starts a conductor run, or nothing when one is already going. */
const startRun = async (): Promise<void> => {
  const { run, error } = await askFoundry<{
    run?: { outcome: string; reason?: string };
    error?: string;
  }>(`/${CONDUCTOR}/run`, { method: 'POST' });
  if (run?.outcome !== 'started' && run?.outcome !== 'skipped')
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

/** The latest run, asked again while Foundry restarts, which pauses the run and resumes it. */
const fetchLatestRunAcrossRestart = async (pollMs: number, restartMs: number) => {
  const deadline = Date.now() + restartMs;
  for (;;) {
    try {
      return await fetchLatestRun();
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await sleep(pollMs);
    }
  }
};

/**
 * Get a queued release out: start the conductor as soon as it is free. Null once `released`, or why
 * the first run that began after this call ended without releasing it, whoever started that run.
 */
export const releaseThroughConductor = async (
  released: () => boolean,
  {
    pollMs = 10_000,
    restartMs = 15 * 60_000,
    lockPath,
  }: { pollMs?: number; restartMs?: number; lockPath?: string } = {},
): Promise<string | null> => {
  const before = await fetchLatestRun();
  let run = before;
  for (;;) {
    // Read after `run`, so a run that has ended has already released what it was going to.
    if (released()) return null;
    if (run?.outcome !== 'working' && !isTrainRunning(lockPath)) {
      if (run && run.threadId !== before?.threadId)
        return `the conductor's run ended (${run.outcome}): ${run.text ?? 'it left no message'}`;
      await startRun();
    }
    await sleep(pollMs);
    run = await fetchLatestRunAcrossRestart(pollMs, restartMs);
  }
};
