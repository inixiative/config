import { CString, dlopen, FFIType, read } from 'bun:ffi';
import { readFileSync } from 'node:fs';
import { boundCommand } from './boundCommand';

// Bun rewrites process.argv to just the first matched file before test preloads run.
function fetchTestArgumentsOrThrow(): string[] {
  if (process.platform === 'linux')
    return readFileSync('/proc/self/cmdline', 'utf8').split('\0').slice(1, -1);
  if (process.platform !== 'darwin') throw Error('Bounded tests require macOS or Linux');
  const lib = dlopen('/usr/lib/libSystem.B.dylib', {
    _NSGetArgc: { args: [], returns: FFIType.ptr },
    _NSGetArgv: { args: [], returns: FFIType.ptr },
  });
  try {
    const argcPtr = lib.symbols._NSGetArgc();
    const argvPtr = lib.symbols._NSGetArgv();
    if (!argcPtr || !argvPtr) throw Error('Cannot read Bun arguments');
    const argc = read.i32(argcPtr);
    const argv = read.ptr(argvPtr);
    if (!argv) throw Error('Missing Bun arguments');
    return Array.from({ length: argc - 1 }, (_, i) =>
      String(new CString(read.ptr(argv, 8 * (i + 1)))),
    );
  } finally {
    lib.close();
  }
}

if (!process.env.CI)
  await boundCommand('bun test', { command: [process.execPath, ...fetchTestArgumentsOrThrow()] });
