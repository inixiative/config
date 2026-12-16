import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import type * as TS from 'typescript';

/** Resolve the TypeScript compiler API (`createSourceFile`) from the target repo or this package. */
export const fetchTypeScript = (root: string, ruleName: string): typeof TS => {
  for (const anchor of [resolve(root, 'package.json'), import.meta.url]) {
    try {
      const candidate = createRequire(anchor)('typescript') as Partial<typeof TS> | undefined;
      if (typeof candidate?.createSourceFile === 'function') return candidate as typeof TS;
    } catch {}
  }
  throw new Error(
    `typescript (>=6.0 with compiler API) is required for ${ruleName} checks; install typescript in the target repo or workspace`,
  );
};
