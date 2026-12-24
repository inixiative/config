import { setTimeout as sleep } from 'node:timers/promises';
import { isTrainRunning } from './lib';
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
 * Get a queued release onto npm: start the conductor as soon as it is free, and again after a run
 * that was already going. Null once npm serves the version, or why the run started for it ended
 * without publishing it.
 */
export const whyNotReleased = async (
  name: string,
  version: string,
  { pollMs = 10_000, lockPath }: { pollMs?: number; lockPath?: string } = {},
): Promise<string | null> => {
  let started: string | null = null;
  for (;;) {
    // Read before npm, so a run that has ended has already published what it was going to.
    const run = await latestRun();
    const working = run?.outcome === 'working' || isTrainRunning(lockPath);
    if (isServedByRegistry(name, version)) return null;
    if (!working && started && run?.threadId === started)
      return `the conductor's run ended (${run.outcome}): ${run.text ?? 'it left no message'}`;
    if (!working) started = await startRun();
    await sleep(pollMs);
  }
};
