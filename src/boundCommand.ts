import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  boundedVerdict,
  checkLockPath,
  DEFAULT_BOUNDS,
  INSIDE_BOUNDED,
  LOCK_WAIT_EXIT_CODE,
  runBounded,
  tryHoldOneSlot,
} from './bounded';

const marker = 'INIXIATIVE_BOUNDED_JOB';

/** Re-enter a Bun entry point in one supervised process group. Only its first invocation owns cleanup. */
export async function boundCommand(
  name: string,
  {
    command = process.argv,
    cleanup,
    seconds = DEFAULT_BOUNDS.seconds,
  }: {
    command?: string[];
    cleanup?: (job: string) => Promise<void>;
    seconds?: number;
  } = {},
): Promise<string> {
  if (!Number.isFinite(seconds) || seconds <= 0) throw Error('Invalid job deadline');
  const bounds = { ...DEFAULT_BOUNDS, seconds };
  const root = join(dirname(checkLockPath()), 'jobs');
  const job = createHash('sha256')
    .update(JSON.stringify([root, realpathSync(process.cwd()), name]))
    .digest('hex');
  if (process.env[marker] === job) {
    delete process.env[marker];
    return job;
  }
  // Keep Unix socket paths short even when HOME is long.
  const uid = process.getuid?.();
  const tempRoot = join(realpathSync('/tmp'), `inixiative-${uid}`);
  mkdirSync(tempRoot, { recursive: true, mode: 0o700 });
  const stat = lstatSync(tempRoot);
  if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o077) !== 0)
    throw Error('Expected private job scratch root');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const holder = await tryHoldOneSlot(join(root, `${job}.lock`), 0);
  if (!holder) {
    console.error(`bounded: job ${job.slice(0, 12)} already running or lock unavailable`);
    process.exit(LOCK_WAIT_EXIT_CODE);
  }
  const scratch = join(tempRoot, job.slice(0, 20));
  const controller = new AbortController();
  let interrupted = 143;
  const stop = () => controller.abort();
  for (const [sig, status] of [
    ['SIGTERM', 143],
    ['SIGINT', 130],
    ['SIGHUP', 129],
  ] as const) {
    process.once(sig, () => {
      interrupted = status;
      stop();
    });
  }
  holder.once('exit', stop);
  let code = 1;
  try {
    rmSync(scratch, { recursive: true, force: true });
    mkdirSync(scratch, { mode: 0o700 });
    await cleanup?.(job);
    const outcome = await runBounded(command, {
      bounds,
      signal: controller.signal,
      lock: !process.env[INSIDE_BOUNDED],
      env: { [marker]: job, TMPDIR: scratch },
      sampleMs: 1000,
      report: true,
    });
    const verdict = boundedVerdict(outcome, bounds);
    if (verdict) console.error(verdict);
    code = controller.signal.aborted ? interrupted : outcome.code;
  } finally {
    try {
      rmSync(scratch, { recursive: true, force: true });
      await cleanup?.(job);
    } finally {
      holder.off('exit', stop);
      holder.stdio[3]?.destroy();
    }
  }
  process.exit(code);
}
