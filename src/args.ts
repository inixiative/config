import { type ParseArgsConfig, parseArgs } from 'node:util';
import { isLane, type Lane, type Preset } from './lib';

export const COMMANDS = [
  'check',
  'sync',
  'standards',
  'scan',
  'train',
  'release',
  'ports',
  'terms',
  'go-style',
  'separated-keys',
  'bounded',
] as const;
export type Command = (typeof COMMANDS)[number];

const PRESETS: readonly Preset[] = ['base', 'node', 'react'];

const preset = { type: 'string' } as const;
const lane = { type: 'string' } as const;
const flag = { type: 'boolean', default: false } as const;

/** Each command accepts only its own flags; anything else is a usage error, never ignored. */
const OPTIONS = {
  check: { preset },
  sync: { preset, force: flag, 'no-install': flag },
  standards: { check: flag },
  scan: { lane },
  train: { lane, push: flag, 'dry-run': flag, 'adopt-check-timeout': { type: 'string' } },
  release: {},
  ports: {},
  terms: { 'write-baseline': flag },
  'go-style': { 'write-baseline': flag },
  'separated-keys': { 'write-baseline': flag },
  bounded: {
    minutes: { type: 'string' },
    'memory-gb': { type: 'string' },
    'wait-minutes': { type: 'string' },
  },
} as const;

export type CommandLine = {
  command: Command;
  positionals: string[];
  preset?: Preset;
  lane?: Lane;
  force: boolean;
  noInstall: boolean;
  push: boolean;
  dryRun: boolean;
  /** `standards` only: verify without writing files. */
  checkOnly: boolean;
  /** Seconds the check after `train:adopt` may run before it counts as failed. */
  adoptCheckTimeout: number;
  writeBaseline: boolean;
  /** `bounded` only: the limits given, in the flags' own units. */
  bounds: { minutes?: number; memoryGb?: number; waitMinutes?: number };
};

export class UsageError extends Error {}

const DEFAULT_ADOPT_CHECK_TIMEOUT = 30 * 60;

const isCommand = (value: string | undefined): value is Command =>
  COMMANDS.includes(value as Command);

export const parseCommandLine = (argv: string[]): CommandLine => {
  const command = argv[0];
  if (!isCommand(command)) throw new UsageError(`unknown command: ${command ?? '(none)'}`);
  let values: Record<string, unknown>;
  let positionals: string[];
  let tokens: { kind: string; name?: string }[];
  try {
    const options: ParseArgsConfig['options'] = OPTIONS[command];
    ({ values, positionals, tokens } = parseArgs({
      args: argv.slice(1),
      options,
      allowPositionals: true,
      strict: true,
      tokens: true,
    }));
  } catch (error) {
    throw new UsageError(`${command}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (command !== 'bounded' && positionals.length > 1)
    throw new UsageError(
      `${command}: unexpected argument ${positionals[1]} — did you mean --${positionals[1]}?`,
    );
  const names = tokens.flatMap((token) =>
    token.kind === 'option' && token.name ? [token.name] : [],
  );
  const repeated = names.find((name, index) => names.indexOf(name) !== index);
  if (repeated) throw new UsageError(`${command}: --${repeated} given more than once`);
  const presetValue = values.preset;
  if (typeof presetValue === 'string' && !PRESETS.includes(presetValue as Preset)) {
    throw new UsageError(`unknown preset: ${presetValue}`);
  }
  const positive = (name: 'minutes' | 'memory-gb' | 'wait-minutes'): number | undefined => {
    const given = values[name];
    if (typeof given !== 'string') return undefined;
    const amount = Number(given);
    if (!Number.isFinite(amount) || amount <= 0)
      throw new UsageError(`--${name} takes a number above zero, got ${given}`);
    return amount;
  };
  const bounds = {
    minutes: positive('minutes'),
    memoryGb: positive('memory-gb'),
    waitMinutes: positive('wait-minutes'),
  };
  if (
    command === 'bounded' &&
    (positionals.length === 0 || !tokens.some((token) => token.kind === 'option-terminator'))
  )
    throw new UsageError('bounded: give the command after --, e.g. bounded -- bun run check:all');
  const laneValue = values.lane;
  if (typeof laneValue === 'string' && !isLane(laneValue)) {
    throw new UsageError(`unknown lane: ${laneValue}`);
  }
  const timeoutValue = values['adopt-check-timeout'];
  const adoptCheckTimeout =
    typeof timeoutValue === 'string' ? Number(timeoutValue) : DEFAULT_ADOPT_CHECK_TIMEOUT;
  if (!Number.isInteger(adoptCheckTimeout) || adoptCheckTimeout <= 0) {
    throw new UsageError(`--adopt-check-timeout takes whole seconds, got ${timeoutValue}`);
  }
  return {
    command,
    positionals,
    preset: typeof presetValue === 'string' ? (presetValue as Preset) : undefined,
    lane: typeof laneValue === 'string' && isLane(laneValue) ? laneValue : undefined,
    force: values.force === true,
    noInstall: values['no-install'] === true,
    push: values.push === true,
    dryRun: values['dry-run'] === true,
    checkOnly: values.check === true,
    adoptCheckTimeout,
    writeBaseline: values['write-baseline'] === true,
    bounds,
  };
};
