# Engine Globals

When inixiative libraries should use process-wide defaults vs. instance/call options, and how to package them cleanly. Pair with [ENGINEERING_DOCTRINE.md](ENGINEERING_DOCTRINE.md) and [CODE_STYLE.md](CODE_STYLE.md).

---

## 1. Decision Rule

| Situation | Configuration owner |
|---|---|
| Per-client, per-adapter, per-connection, per-tenant, or per-request capability (e.g. a Prisma adapter's SQL provider) | The instance or call itself — **never** a process global |
| Library built on `@inixiative/json-rules` needing process-wide defaults for pure/stateless APIs (`check`, `toPrisma`, `toSql`, `validateRule`, UI filter defaults) | Registered namespace in `@inixiative/json-rules`'s `engineGlobals` |
| Standalone library with one or two defaults | Plain options or a configured factory (`createX(options)`) |
| Standalone library genuinely requiring shared mutable defaults across duplicate or dual-loaded installs | Versioned `globalThis` holder matching the `{ get, set, with, reset }` contract (rare — prefer options/factory first) |

**Configure at app boot, never per request or per SSR render.** `engineGlobals` is shared per JS realm (Workers and isolates stay independent); mutating it inside a request or React render leaks across concurrent users. Call-site options override globals when one call needs a different value, and UI hooks read globals as bootstrap configuration rather than as a reactive store.

---

## 2. Extending `@inixiative/json-rules` (`registerEngineGlobals`)

1. **Peer dependency:** Declare `@inixiative/json-rules` in `peerDependencies` so TypeScript `declare module` augmentation resolves to one package copy across consumers.
2. **Dedicated `engineGlobals.ts`:** Hold `declare module '@inixiative/json-rules'` and a root-exported `Pick` alias in one file so `tsup` retains the augmentation in `.d.ts` / `.d.cts`:

```ts
// src/engineGlobals.ts
import { type EngineGlobalValues, engineGlobals, registerEngineGlobals } from '@inixiative/json-rules';

declare module '@inixiative/json-rules' {
  interface EngineGlobalValues { 'myLib.maxDepth': number }
}

export type MyLibEngineGlobals = Pick<EngineGlobalValues, 'myLib.maxDepth'>;

registerEngineGlobals('myLib', { maxDepth: 8 });
export const defaultMaxDepth = (): number => engineGlobals.get('myLib.maxDepth');
```

3. **Keep types and runtime registration wired separately:** Re-export `export type { MyLibEngineGlobals } from './engineGlobals'` from `src/index.ts`, and call the exported reader helper (or call `registerEngineGlobals` beside the reader) so `"sideEffects": false` tree-shaking never drops registration. Register at module init outside any `engineGlobals.with(...)` scope.
4. **Verify built declarations:** Check the built `dist/index.d.ts` / `dist/index.d.cts` output from a consumer typecheck or test — source-tree `tsc` misses bundled `.d.ts` regressions.
5. **Respect the store contract (`@inixiative/json-rules`):** Treat `get()` values as read-only; validate new settings eagerly on `set`/`with`; `with()` is strictly synchronous (restores on throw, rejects thenables, cannot cancel already-scheduled async work).

---

## 3. Rare Standalone Stores

If a standalone library without `@inixiative/json-rules` genuinely needs a shared realm-wide store across duplicate or ESM/CJS dual-loaded copies:

- Key the holder on `globalThis` with `Symbol.for('@inixiative/<pkg>/engineGlobals@<compatVersion>')`.
- `@<compatVersion>` tracks **store-shape compatibility**, not npm package major (e.g. `@inixiative/json-rules` 4.x uses `@3`); bump it whenever the stored runtime container or entry shape changes incompatibly.
- Expose the exact `{ get, set, with, reset }` contract above rather than inventing a parallel API.
