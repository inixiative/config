# Engine Globals

When an inixiative library uses a realm-wide setting or a shared value, and how. Both primitives live in [`@inixiative/globals`](https://github.com/inixiative/globals). Pair with [ENGINEERING_DOCTRINE.md](ENGINEERING_DOCTRINE.md) and [CODE_STYLE.md](CODE_STYLE.md).

---

## 1. Decision Rule

| Situation | Use |
|---|---|
| A capability of one client, adapter, connection, tenant or request (e.g. a Prisma adapter's SQL provider) | An option on that instance or call, **never** a global |
| A default the app chooses once and every call reads | A setting in `engineGlobals` |
| A registry, `WeakMap` or other value that duplicate installs and ESM/CJS copies must share | `realmSingleton` |
| A slot that code replaces while it runs (e.g. a daemon's port hook) | Neither. Keep it where it is owned |

**Set at boot, override in a block.** `engineGlobals.set` changes what every caller in the realm reads, so it runs at app boot and throws inside a block. For one piece of work use `engineGlobals.with` (synchronous) or `engineGlobals.withAsync`. UI hooks read settings as bootstrap configuration, not as a reactive store.

---

## 2. Adding a Library's Settings

1. **Peer dependency:** declare `@inixiative/globals` in `peerDependencies`, so every library's `declare module` merges into one copy of the types.
2. **One `src/engineGlobals.ts`:** hold the declaration, the registration and a root-exported type alias. The alias keeps the declaration in the bundled `.d.ts`; leave it out when another root export from that file already does.

```ts
import { type EngineGlobalDefaults, engineGlobals, registerEngineGlobals } from '@inixiative/globals';

declare module '@inixiative/globals' {
  interface EngineGlobalValues { 'myLib.maxDepth': number }
}

export type MyLibEngineGlobals = EngineGlobalDefaults<'myLib'>;

registerEngineGlobals('myLib', { maxDepth: 8 }, { maxDepth: assertPositiveInteger });

export const maxDepth = (): number => engineGlobals.get('myLib.maxDepth');
```

3. **Read through the registering module,** so tree-shaking cannot drop the registration. `get` throws for a setting no loaded library registers.
4. **Validate in the library that owns the setting,** with a validator. `@inixiative/globals` knows no library.
5. **Split `exports` types by `import` and `require`:** one shared `types` gives a CommonJS consumer the ESM declarations, and the library's settings do not typecheck there.
6. **Typecheck a consumer of the built package,** one `.mts` and one `.cts` file that import it by name and set its settings. The source tree does not show a lost declaration.

---

## 3. Realm Singletons

```ts
const specs = realmSingleton('@inixiative/my-lib/specs@1', () => new WeakMap<object, Spec>());
```

- Write keys as `@inixiative/<package>/<name>@<version>`. The version tracks the value's shape and behavior, not the npm version; raise it when an older copy could not read the value.
- A library that only needs `realmSingleton` declares `@inixiative/globals` as a regular dependency: copies share the value without sharing types.
- Never hand-write a `globalThis[Symbol.for(...)]` holder.
