import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { constants, cpus, homedir, totalmem } from 'node:os';
import { basename, dirname, join } from 'node:path';

export type Bounds = {
  /** Wall-clock seconds the command may run once it holds the lock. */
  seconds: number;
  /** Memory the command's whole process group may hold, compressed pages included. */
  memoryBytes: number;
  /** Seconds to wait for the lock before giving up. */
  waitSeconds: number;
};

export const DEFAULT_BOUNDS: Bounds = {
  seconds: 40 * 60,
  memoryBytes: 12 * 2 ** 30,
  waitSeconds: 4 * 60 * 60,
};

export type BoundedOutcome =
  | { ended: 'exited'; code: number }
  | { ended: 'not started'; code: 127; reason: string }
  | { ended: 'time limit' | 'memory ceiling'; code: number; peakBytes: number; heaviest: string }
  | { ended: 'lock wait'; code: 75; path: string };

const memoryLimit = 'INIXIATIVE_BOUNDED_MEMORY_BYTES';
function effectiveMemoryBytes(requested: number) {
  const inherited = Number(process.env[memoryLimit]);
  return Number.isFinite(inherited) && inherited > 0 ? Math.min(requested, inherited) : requested;
}
/** An outer supervisor already holds the machine slot. */
export const INSIDE_BOUNDED = 'INIXIATIVE_BOUNDED';
/** `bounded`'s exit code when the time limit stopped the command, as `timeout(1)`'s. */
export const TIME_LIMIT_EXIT_CODE = 124;

/** Base lock path for full checks (slot 0): a flock(2) file, free again when its holder dies. */
export const checkLockPath = (): string => join(homedir(), '.foundry', 'check.lock');
/** `lockf`'s exit code (EX_TEMPFAIL) when the lock stayed held for the whole wait. */
export const LOCK_WAIT_EXIT_CODE = 75;

const MAX_CHECK_SLOTS = 8;

/**
 * How many concurrent full checks this machine allows.
 * Overridable via `INIXIATIVE_CHECK_SLOTS` (1..8). Defaults to 3 on >=32 GB / >=8-core hosts,
 * 2 on >=16 GB / >=4-core hosts, and 1 on smaller machines.
 */
export const defaultCheckSlots = (
  cpuCount = cpus().length,
  totalMemoryBytes = totalmem(),
  envValue = process.env.INIXIATIVE_CHECK_SLOTS,
): number => {
  if (envValue !== undefined && envValue.trim() !== '') {
    const parsed = Number(envValue.trim());
    if (Number.isInteger(parsed) && parsed >= 1) return Math.min(parsed, MAX_CHECK_SLOTS);
  }
  if (cpuCount >= 8 && totalMemoryBytes >= 32 * 2 ** 30) return 3;
  if (cpuCount >= 4 && totalMemoryBytes >= 16 * 2 ** 30) return 2;
  return 1;
};

/**
 * The lock file paths for a pool of `slots` concurrent checks.
 * Slot 0 stays at `basePath` (`~/.foundry/check.lock`) so older single-slot callers still share slot 0.
 */
export const checkSlotPaths = (
  basePath = checkLockPath(),
  slots = defaultCheckSlots(),
): string[] => {
  const count = Math.max(1, Math.min(Math.floor(slots), MAX_CHECK_SLOTS));
  const dir = dirname(basePath);
  const name = basename(basePath);
  const paths = [basePath];
  for (let i = 1; i < count; i++) {
    paths.push(name === 'check.lock' ? join(dir, `check-slot-${i}.lock`) : `${basePath}.${i}`);
  }
  return paths;
};

/** The command that runs `command` holding the flock on `path`, waiting at most `seconds` for it. */
export const underLock = (path: string, seconds: number, command: readonly string[]): string[] =>
  process.platform === 'linux'
    ? seconds <= 0
      ? ['flock', '-n', '-o', '-E', String(LOCK_WAIT_EXIT_CODE), path, ...command]
      : ['flock', '-o', '-E', String(LOCK_WAIT_EXIT_CODE), '-w', String(seconds), path, ...command]
    : ['lockf', '-k', '-s', '-t', String(seconds), path, ...command];

/**
 * The `lockf` or `flock` on `path` that this process runs under, when a session wrapped the check
 * in one: it holds the lock a `bounded` below it would wait for.
 */
export const lockWrapperAbove = (path: string, from = process.ppid): string | null => {
  let pid = from;
  for (let depth = 0; depth < 40 && pid > 1; depth++) {
    const ps = spawnSync('ps', ['-o', 'ppid=,command=', '-p', String(pid)], { encoding: 'utf8' });
    const match = /^\s*(\d+)\s+(.*)$/.exec((ps.stdout ?? '').trim());
    if (!match) return null;
    const command = match[2] ?? '';
    if (/(^|\/)(lockf|flock)\s/.test(command) && command.includes(path)) return command;
    pid = Number(match[1]);
  }
  return null;
};

/** The exit code a shell gives a process that ended this way. */
export const exitCodeOf = (code: number | null, signal: NodeJS.Signals | null): number =>
  code ?? (signal ? 128 + (constants.signals[signal] ?? 0) : 1);

type GroupProcess = { pid: number; bytes: number; command: string };

const UNITS: Record<string, number> = { B: 1, K: 2 ** 10, M: 2 ** 20, G: 2 ** 30, T: 2 ** 40 };

/** The processes of group `pgid` in `top -stats pid,pgrp,mem,command` output. */
export const groupProcessesInTop = (output: string, pgid: number): GroupProcess[] =>
  output.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+([\d.]+)([BKMGT])\S*\s+(.*)$/.exec(line);
    return match && Number(match[2]) === pgid
      ? [
          {
            pid: Number(match[1]),
            bytes: Number(match[3]) * (UNITS[match[4] ?? 'B'] ?? 1),
            command: (match[5] ?? '').trim(),
          },
        ]
      : [];
  });

const groupProcessesInPs = (output: string, pgid: number): GroupProcess[] =>
  output.split('\n').flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return match && Number(match[2]) === pgid
      ? [
          {
            pid: Number(match[1]),
            bytes: Number(match[3]) * 1024,
            command: (match[4] ?? '').trim(),
          },
        ]
      : [];
  });

/**
 * Memory held by each process of group `pgid`. macOS reads `top`, whose MEM is the footprint (a
 * process the system has compressed shows a small RSS: 23 GB read as 5 GB on 2026-11-19);
 * elsewhere, and when `top` gives nothing in 3 s, RSS from `ps`.
 */
export const fetchGroupMemory = (pgid: number): GroupProcess[] => {
  if (process.platform === 'darwin') {
    const top = spawnSync('top', ['-l', '1', '-n', '5000', '-stats', 'pid,pgrp,mem,command'], {
      encoding: 'utf8',
      timeout: 3000,
    });
    if (top.status === 0) {
      const group = groupProcessesInTop(top.stdout, pgid);
      if (group.length) return group;
    }
  }
  const ps = spawnSync('ps', ['-eo', 'pid=,pgid=,rss=,comm='], {
    encoding: 'utf8',
    timeout: 3000,
  });
  if (ps.status !== 0) throw Error('bounded: process memory unavailable');
  return groupProcessesInPs(ps.stdout, pgid);
};

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

const signalGroup = (pgid: number, signal: NodeJS.Signals | 0): boolean => {
  try {
    process.kill(-pgid, signal);
    return true;
  } catch {
    return false;
  }
};

/** SIGTERM to the whole group, SIGKILL to whatever is left ten seconds later. */
const stopGroup = async (pgid: number): Promise<void> => {
  if (!signalGroup(pgid, 'SIGTERM')) return;
  for (let waited = 0; waited < 10_000 && signalGroup(pgid, 0); waited += 200) await sleep(200);
  signalGroup(pgid, 'SIGKILL');
};

/**
 * The group's first process. A watcher stays in the group reading descriptor 3, which only
 * `bounded` holds open: when `bounded` dies, a SIGKILL included, the read ends and the group is
 * killed at once, a wait for the lock included.
 */
const WITH_WATCHER = '(exec 4>&-; read _ <&3; kill -KILL 0) >/dev/null 2>&1 & exec "$@"';
/**
 * Run once the lock is held: descriptor 4 tells `bounded` the wait is over. The shell stays to
 * pass on 128 + the signal for a command a signal ended, which `lockf` reports as 70.
 */
const HOLDING_THE_LOCK = 'echo held >&4; exec 4>&- 3<&-; "$@"; exit $?';

type SpawnedAttempt = {
  child: ChildProcess;
  exited: Promise<{ code: number; reason?: string }>;
  held: Promise<true>;
};

const spawnBoundedAttempt = (
  args: readonly string[],
  cwd: string,
  env?: NodeJS.ProcessEnv,
): SpawnedAttempt => {
  const child = spawn('sh', ['-c', WITH_WATCHER, 'sh', ...args], {
    cwd,
    stdio: ['ignore', 'inherit', 'inherit', 'pipe', 'pipe'],
    detached: true,
    env: { ...process.env, ...env, [INSIDE_BOUNDED]: String(process.pid) },
  });
  const exited = new Promise<{ code: number; reason?: string }>((done) => {
    child.on('error', (error) => done({ code: 127, reason: error.message }));
    child.on('exit', (code, signal) => done({ code: exitCodeOf(code, signal) }));
  });
  const held = new Promise<true>((done) => child.stdio[4]?.once('data', () => done(true)));
  return { child, exited, held };
};

/**
 * Run `command` inside one of the machine's check slots: wait for a free slot, then stop the
 * command's whole process group when it outlives `seconds` or holds more than `memoryBytes`, when
 * `bounded` itself is stopped, and once the command has ended (nothing it started stays behind).
 * Limits are read every `sampleMs`. Exit codes follow `timeout(1)`: 124 for the time limit, 137
 * for the memory ceiling, 75 for the lock wait.
 */
export const runBounded = async (
  command: readonly string[],
  options: {
    bounds?: Partial<Bounds>;
    signal?: AbortSignal;
    report?: boolean;
    env?: NodeJS.ProcessEnv;
    lockPath?: string;
    slots?: number;
    cwd?: string;
    sampleMs?: number;
    say?: (line: string) => void;
    memoryOf?: typeof fetchGroupMemory;
    /** False under another `bounded`, which holds the lock: only the limits apply. */
    lock?: boolean;
  } = {},
): Promise<BoundedOutcome> => {
  if (command.length === 0) throw new Error('bounded: no command given');
  const bounds = { ...DEFAULT_BOUNDS, ...options.bounds };
  // The implicit test supervisor starts its own group. Preserve tighter outer limits.
  bounds.memoryBytes = effectiveMemoryBytes(bounds.memoryBytes);
  const env = { ...options.env, [memoryLimit]: String(bounds.memoryBytes) };
  const say = options.say ?? ((line: string) => console.error(line));
  const basePath = options.lockPath ?? checkLockPath();
  // Explicit lockPath defaults to 1 slot unless slots is explicitly given, preserving single-lock tests.
  const slots = options.slots ?? (options.lockPath ? 1 : defaultCheckSlots());
  const slotPaths = checkSlotPaths(basePath, slots);
  const cwd = options.cwd ?? process.cwd();
  const sampleMs = options.sampleMs ?? 10_000;
  if (options.lock !== false) mkdirSync(dirname(basePath), { recursive: true });
  const holding = ['sh', '-c', HOLDING_THE_LOCK, 'sh', ...command];

  let activePgid: number | undefined;
  let signalled: number | null = null;
  let stopping: Promise<void> | undefined;
  const stop = () => {
    if (activePgid) stopping ??= stopGroup(activePgid);
    return stopping;
  };
  const abort = () => {
    void stop();
  };
  const signal = options.signal;
  if (signal?.aborted) return { ended: 'exited', code: 143 };
  signal?.addEventListener('abort', abort, { once: true });
  const stopOnSignal = signal
    ? []
    : (
        [
          ['SIGINT', 130],
          ['SIGTERM', 143],
          ['SIGHUP', 129],
        ] as const
      ).map(([signal, code]) => {
        const handler = () => {
          signalled = code;
          void Promise.resolve(stop()).finally(() => process.exit(code));
        };
        process.on(signal, handler);
        return [signal, handler] as const;
      });

  let growthReported = false;
  let firstBytes = 0,
    lastBytes = 0,
    rising = 0,
    samples = 0;
  let peakBytes = 0;
  let heaviest = '';
  try {
    let attempt: SpawnedAttempt | null = null;

    if (options.lock === false || slotPaths.length === 1) {
      const args =
        options.lock === false
          ? holding
          : underLock(basePath, Math.ceil(bounds.waitSeconds), holding);
      attempt = spawnBoundedAttempt(args, cwd, env);
      activePgid = attempt.child.pid;
      const waiting = setTimeout(
        () => say(`bounded: waiting for the machine's check lock (${basePath})`),
        Math.min(5_000, sampleMs),
      );
      const first = await Promise.race([attempt.held, attempt.exited]);
      clearTimeout(waiting);
      if (first !== true) {
        if (first.reason !== undefined)
          return { ended: 'not started', code: 127, reason: first.reason };
        // A command that ended at once may have its exit seen before its word that the lock was held.
        const ran = await Promise.race([attempt.held, sleep(200).then(() => false)]);
        return !ran && first.code === LOCK_WAIT_EXIT_CODE
          ? { ended: 'lock wait', code: LOCK_WAIT_EXIT_CODE, path: basePath }
          : { ended: 'exited', code: first.code };
      }
    } else {
      const waitStart = Date.now();
      const waitDeadline = waitStart + bounds.waitSeconds * 1000;
      const announceMs = Math.min(5_000, sampleMs);
      let announced = false;
      for (;;) {
        let acquired: SpawnedAttempt | null = null;
        for (const slotPath of slotPaths) {
          if (signal?.aborted) return { ended: 'exited', code: 143 };
          if (signalled !== null) return { ended: 'exited', code: signalled };
          const candidate = spawnBoundedAttempt(underLock(slotPath, 0, holding), cwd, env);
          activePgid = candidate.child.pid;
          const first = await Promise.race([candidate.held, candidate.exited]);
          if (first === true) {
            acquired = candidate;
            break;
          }
          if (first.reason !== undefined)
            return { ended: 'not started', code: 127, reason: first.reason };
          const ran = await Promise.race([candidate.held, sleep(50).then(() => false)]);
          if (ran || first.code !== LOCK_WAIT_EXIT_CODE) {
            return { ended: 'exited', code: first.code };
          }
          await stop();
          activePgid = undefined;
          stopping = undefined;
        }
        if (acquired) {
          attempt = acquired;
          break;
        }
        const remainingMs = waitDeadline - Date.now();
        if (remainingMs <= 0) {
          return { ended: 'lock wait', code: LOCK_WAIT_EXIT_CODE, path: basePath };
        }
        if (!announced && Date.now() - waitStart >= announceMs) {
          announced = true;
          say(
            `bounded: waiting for a free check slot (${slotPaths.length} busy under ${dirname(basePath)})`,
          );
        }
        await sleep(Math.min(250, remainingMs));
      }
    }

    const deadline = Date.now() + bounds.seconds * 1000;
    for (;;) {
      const end = await Promise.race([attempt.exited, sleep(sampleMs).then(() => null)]);
      if (end?.reason !== undefined) return { ended: 'not started', code: 127, reason: end.reason };
      if (end) return { ended: 'exited', code: end.code };
      if (!activePgid) continue;
      const group = (options.memoryOf ?? fetchGroupMemory)(activePgid);
      const bytes = group.reduce((sum, entry) => sum + entry.bytes, 0);
      if (!group.length && signalGroup(activePgid, 0)) {
        throw Error('bounded: running process group missing from memory sample');
      }
      if (++samples === 1) firstBytes = bytes;
      rising = bytes > lastBytes ? rising + 1 : 0;
      lastBytes = bytes;
      if (options.report && !growthReported && rising >= 6 && bytes > firstBytes + 64 * 2 ** 20) {
        growthReported = true;
        say(
          `bounded: sustained memory growth (${firstBytes} to ${bytes} bytes in ${samples} samples)`,
        );
      }
      if (bytes > peakBytes) {
        peakBytes = bytes;
        const most = group.reduce((a, b) => (b.bytes > a.bytes ? b : a));
        heaviest = `${most.command} (pid ${most.pid})`;
      }
      const over =
        bytes > bounds.memoryBytes ? 'memory ceiling' : Date.now() > deadline ? 'time limit' : null;
      if (!over) continue;
      await stop();
      await attempt.exited;
      return {
        ended: over,
        code: over === 'time limit' ? TIME_LIMIT_EXIT_CODE : 137,
        peakBytes,
        heaviest,
      };
    }
  } finally {
    signal?.removeEventListener('abort', abort);
    await stop();
    if (options.report)
      say(
        `bounded: samples=${samples} firstBytes=${firstBytes} peakBytes=${peakBytes} lastBytes=${lastBytes}`,
      );
    // A signal to `bounded` ends it with that signal's code, whatever the stopped command gave.
    if (signalled !== null) process.exit(signalled);
    for (const [signal, handler] of stopOnSignal) process.off(signal, handler);
  }
};

/** Run once the lock is held: says so on descriptor 4, then holds until descriptor 3 closes. */
const HOLDING_UNTIL_CLOSED = 'echo held >&4; exec 4>&-; read _ <&3';

export const tryHoldOneSlot = async (
  slotPath: string,
  waitSeconds: number,
  say?: () => void,
): Promise<ChildProcess | null> => {
  const [file = '', ...args] = underLock(slotPath, waitSeconds, ['sh', '-c', HOLDING_UNTIL_CLOSED]);
  const holder = spawn(file, args, { stdio: ['ignore', 'inherit', 'inherit', 'pipe', 'pipe'] });
  const waiting = say ? setTimeout(say, 5_000) : null;
  const held = await new Promise<boolean>((done) => {
    holder.stdio[4]?.once('data', () => done(true));
    holder.on('error', () => done(false));
    holder.on('exit', () => done(false));
  });
  if (waiting) clearTimeout(waiting);
  if (!held) {
    holder.kill();
    return null;
  }
  return holder;
};

/**
 * Hold one of the machine's check slots for as long as this process lives, so each `bounded` it
 * starts runs without waiting again: a train waits once, not once per repo. The holder reads
 * descriptor 3, which only this process holds open, so the slot is free the moment the process
 * ends. False when every slot stayed held for the whole wait.
 */
export const holdCheckLock = async (
  options: {
    lockPath?: string;
    slots?: number;
    waitSeconds?: number;
    say?: (line: string) => void;
  } = {},
): Promise<boolean> => {
  const basePath = options.lockPath ?? checkLockPath();
  const slots = options.slots ?? (options.lockPath ? 1 : defaultCheckSlots());
  const slotPaths = checkSlotPaths(basePath, slots);
  const waitSeconds = options.waitSeconds ?? DEFAULT_BOUNDS.waitSeconds;
  const say = options.say ?? ((line: string) => console.error(line));
  mkdirSync(dirname(basePath), { recursive: true });

  let holder: ChildProcess | null = null;
  if (slotPaths.length === 1) {
    holder = await tryHoldOneSlot(basePath, Math.ceil(waitSeconds), () =>
      say(`train: waiting for the machine's check lock (${basePath})`),
    );
  } else {
    const waitStart = Date.now();
    const waitDeadline = waitStart + waitSeconds * 1000;
    let announced = false;
    for (;;) {
      for (const slotPath of slotPaths) {
        holder = await tryHoldOneSlot(slotPath, 0);
        if (holder) break;
      }
      if (holder) break;
      const remainingMs = waitDeadline - Date.now();
      if (remainingMs <= 0) return false;
      if (!announced && Date.now() - waitStart >= 5_000) {
        announced = true;
        say(
          `train: waiting for a free check slot (${slotPaths.length} busy under ${dirname(basePath)})`,
        );
      }
      await sleep(Math.min(250, remainingMs));
    }
  }

  if (!holder) return false;
  process.on('exit', () => holder.kill());
  holder.unref();
  for (const pipe of [holder.stdio[3], holder.stdio[4]])
    (pipe as { unref?: () => void })?.unref?.();
  process.env[INSIDE_BOUNDED] = String(process.pid);
  return true;
};

/** The line a check that did not end by itself finishes on. */
export const boundedVerdict = (outcome: BoundedOutcome, bounds: Bounds): string | null => {
  if (outcome.ended === 'exited') return null;
  if (outcome.ended === 'not started')
    return `✗ bounded: the command did not start: ${outcome.reason}`;
  if (outcome.ended === 'lock wait')
    return `✗ bounded: gave up after ${Math.round(bounds.waitSeconds)} s waiting for the machine's check lock (${outcome.path})`;
  const peak = (outcome.peakBytes / 2 ** 30).toFixed(1);
  const most = outcome.heaviest || 'unknown';
  return outcome.ended === 'time limit'
    ? `✗ bounded: stopped at the ${Math.round(bounds.seconds / 60)} min time limit (peak ${peak} GB, most in ${most})`
    : `✗ bounded: stopped at the ${(effectiveMemoryBytes(bounds.memoryBytes) / 2 ** 30).toFixed(1)} GB memory ceiling (peak ${peak} GB, most in ${most})`;
};
