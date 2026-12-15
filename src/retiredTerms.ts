import { join } from 'node:path';
import type { Finding } from './lib';
import { fetchRepoFiles, fetchTextFile, makeRatchet } from './ratchet';

/**
 * Retired terms: names and phrases the project has retired (CLAUDE.md "Dead concepts", the copy
 * brief's "Retired words"), checked in the text people read, never in code identifiers.
 *
 * `public` terms are retired only as marketing words: Foundry still has a Librarian and a
 * Cartographer in its code and internal docs, so those names are checked only on the surfaces
 * a visitor reads first (READMEs, package descriptions, site pages). `docs` terms are dead
 * everywhere and are checked in every Markdown, HTML, MDX and Astro file as well.
 *
 * Deliberately absent, each because a pattern would flag mostly legitimate text:
 * - "medical" / "healthcare": the doctor's-visit story is allowed in marketing (CLAUDE.md
 *   2026-10-12); only the dead demo's identifiers are listed.
 * - "Connection" and `connectionId`: WebSocket and database connections are everywhere, and
 *   Foundry's viewer has a live per-socket `connectionId`.
 * - "principal": the permissions README uses it as the glossary word for any holder, beside
 *   job titles ("principal engineer") and the principal–agent problem in governance prose.
 * - "Cursor as a runtime", "token savings": a phrase can't tell a claim from a comparison.
 */
export type RetiredTerm = {
  id: string;
  pattern: RegExp;
  scope: 'public' | 'docs';
  instead: string;
};

export const RETIRED_TERMS: readonly RetiredTerm[] = [
  {
    id: 'kastle',
    pattern: /\bkastles?\b/gi,
    scope: 'docs',
    instead: 'Kingdom, owner, integration or Signet',
  },
  {
    id: 'castle',
    pattern: /\bCastles?\b/g,
    scope: 'docs',
    instead: 'Kingdom, owner, integration or Signet',
  },
  {
    id: 'runtime-keys',
    pattern: /\bRuntimeInstallations?\b|\bkingdom_runtime_/g,
    scope: 'docs',
    instead: 'a Signet enrollment on the Foundry integration',
  },
  {
    id: 'medical-demo',
    pattern: /\bsignetDemo\b|\bmedicalQuestionStep\b/g,
    scope: 'docs',
    instead: 'nothing: the demo is gone (demos live in template-workbench)',
  },
  {
    id: 'retired-workspaces',
    pattern: /\bkingdom-workspace\b|\bfoundry-lab\b|\bnative-candidate\b/g,
    scope: 'docs',
    instead: 'the canonical repos (kingdom, foundry)',
  },
  {
    id: 'foundry-oracle',
    pattern: /\bfoundry-oracle\b/gi,
    scope: 'docs',
    instead: 'Foundry and Oracle, two products',
  },
  {
    id: 'foundry-roles',
    pattern: /\b(?:Cartographer|Librarian|Artificer|Steward)s?\b/g,
    scope: 'public',
    instead:
      'say what it does: Wardens remind your agent of what already exists; your agent decides',
  },
];

export const RETIRED_TERMS_DIR = 'scripts/ci/retired-terms';

const TEXT_FILE = /\.(md|mdx|html|astro)$/i;
const PUBLIC_FILE = /(^|\/)README[^/]*\.md$|\.(html|astro|mdx)$/i;
// Skipped: dependencies and build output at the root; fixtures (they hold the words on purpose);
// changelogs (history records the rename); generated Warden regions (fix their source docs).
const SKIPPED =
  /(^|\/)(node_modules|\.git|\.worktrees|fixtures|rule-violations)\/|^(dist|build|coverage|tmp)\/|^\.foundry\/regions\/|(^|\/)CHANGELOG[^/]*\.md$/i;

export type RetiredTermHit = { path: string; line: number; term: RetiredTerm; text: string };

const lineOf = (text: string, index: number): number => text.slice(0, index).split('\n').length;

/** Every retired term in the repo's readable text, before the allow list. */
export const scanRetiredTerms = (root: string): RetiredTermHit[] => {
  const hits: RetiredTermHit[] = [];
  for (const path of fetchRepoFiles(root, SKIPPED)) {
    if (path.startsWith(`${RETIRED_TERMS_DIR}/`)) continue;
    const isManifest = /(^|\/)package\.json$/.test(path);
    if (!isManifest && !TEXT_FILE.test(path)) continue;
    const raw = fetchTextFile(join(root, path));
    if (raw === null) continue;
    let text = raw;
    if (isManifest) {
      try {
        const description = (JSON.parse(raw) as { description?: unknown }).description;
        if (typeof description !== 'string') continue;
        text = description;
      } catch {
        continue;
      }
    }
    const isPublic = isManifest || PUBLIC_FILE.test(path);
    for (const term of RETIRED_TERMS) {
      if (term.scope === 'public' && !isPublic) continue;
      for (const match of text.matchAll(term.pattern)) {
        hits.push({
          path,
          line: isManifest ? lineOf(raw, raw.indexOf('"description"')) : lineOf(text, match.index),
          term,
          text: match[0],
        });
      }
    }
  }
  return hits;
};

export type RetiredTermsResult = {
  findings: Finding[];
  /** Uses outside the allow list, before the baseline. */
  hits: RetiredTermHit[];
};

const ratchet = makeRatchet<RetiredTermHit>({
  dir: RETIRED_TERMS_DIR,
  command: 'terms',
  ruleLabel: 'term',
  hitLabel: 'retired-term use',
  staleVerb: 'uses',
  fixHint: 'fix the copy and shrink the baseline',
  baselineIntro: 'Retired-term uses that predate the rule: reported, not failed',
  scan: scanRetiredTerms,
  ruleOf: (hit) => hit.term.id,
  formatHit: (hit) =>
    `retired term in ${hit.path}:${hit.line}: "${hit.text}" (${hit.term.id}) → ${hit.term.instead}`,
});

/**
 * Fails on a retired term the baseline doesn't cover, and on a baseline entry whose uses dropped
 * (lower or delete it), so the baseline only shrinks. Baselined uses are one warning.
 */
export const checkRetiredTerms = (root: string): RetiredTermsResult => ratchet.check(root);

/**
 * Writes the baseline from today's uses. Only when there is none yet, or when it only shrinks:
 * a new use is fixed (or, if legitimate, allowed), never baselined.
 */
export const writeRetiredTermsBaseline = (root: string): { written: number; refused: string[] } =>
  ratchet.writeBaseline(root);
