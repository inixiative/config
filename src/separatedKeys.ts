import { join } from 'node:path';
import type * as TS from 'typescript';
import type { Finding } from './lib';
import { fetchRepoFiles, fetchTextFile, makeRatchet } from './ratchet';
import { fetchTypeScript } from './tsCompiler';

type SeparatedKeyRuleId = 'raw-nul-separator';

type SeparatedKeyHit = {
  path: string;
  line: number;
  rule: SeparatedKeyRuleId;
  detail: string;
};

export const SEPARATED_KEYS_DIR = 'scripts/ci/separated-keys';

const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/;
const SKIPPED =
  /(^|\/)(node_modules|\.git|\.worktrees|\.claude\/worktrees|\.foundry\/releases|fixtures|rule-violations|generated|\.next|dist|build|coverage|tmp)\//i;
const TEST_OR_DECLARATION =
  /(^|\/)(test|tests|__tests__|bench|examples|evals)\/|\.(test|spec|bench)\.(?:[cm]?[jt]sx?)$|\.d\.[cm]?ts$/;

const NUL_CHECK_METHODS = new Set(['includes', 'indexOf', 'lastIndexOf']);

const scriptKindOf = (ts: typeof TS, path: string): TS.ScriptKind => {
  if (path.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (path.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.[cm]?js$/.test(path)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
};

const packageNameOf = (root: string): string | null => {
  const raw = fetchTextFile(join(root, 'package.json'));
  if (raw === null) return null;
  try {
    const name = (JSON.parse(raw) as { name?: unknown }).name;
    return typeof name === 'string' ? name : null;
  } catch {
    return null;
  }
};

const makeSourceScanner = (ts: typeof TS) => {
  const isNulValidationCall = (node: TS.Node): boolean => {
    const parent = node.parent;
    if (!parent || !ts.isCallExpression(parent)) return false;
    if (parent.arguments[0] !== node) return false;
    return (
      ts.isPropertyAccessExpression(parent.expression) &&
      NUL_CHECK_METHODS.has(parent.expression.name.text)
    );
  };

  // Cryptographic hash/HMAC `.update(...)` framing (e.g. git `blob <n>\0` or SHA domain separators)
  // is a wire/digest format, not an in-memory composite key.
  const isInsideHashUpdate = (node: TS.Node): boolean => {
    let current: TS.Node | undefined = node.parent;
    while (current) {
      if (
        ts.isCallExpression(current) &&
        ts.isPropertyAccessExpression(current.expression) &&
        current.expression.name.text === 'update'
      ) {
        return true;
      }
      if (
        ts.isBlock(current) ||
        ts.isFunctionLike(current) ||
        ts.isSourceFile(current) ||
        ts.isVariableDeclaration(current)
      ) {
        return false;
      }
      current = current.parent;
    }
    return false;
  };

  const snippetOf = (sourceFile: TS.SourceFile, node: TS.Node): string => {
    const target =
      ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)
        ? ((node.parent?.parent && ts.isTemplateExpression(node.parent.parent)
            ? node.parent.parent
            : node.parent) ?? node)
        : node;
    const text = target.getText(sourceFile).replace(/\s+/g, ' ').trim();
    return text.length > 80 ? `${text.slice(0, 77)}...` : text;
  };

  return (path: string, sourceFile: TS.SourceFile): SeparatedKeyHit[] => {
    const hits: SeparatedKeyHit[] = [];
    const seenNodes = new Set<TS.Node>();

    const record = (node: TS.Node): void => {
      const dedupeTarget =
        ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)
          ? ((node.parent && ts.isTemplateSpan(node.parent) ? node.parent.parent : node.parent) ??
            node)
          : node;
      if (seenNodes.has(dedupeTarget)) return;
      seenNodes.add(dedupeTarget);
      const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
      hits.push({
        path,
        line: line + 1,
        rule: 'raw-nul-separator',
        detail: snippetOf(sourceFile, node),
      });
    };

    const visit = (node: TS.Node): void => {
      if (
        ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node)
      ) {
        if (
          node.text.includes('\u0000') &&
          !isNulValidationCall(node) &&
          !isInsideHashUpdate(node)
        ) {
          record(node);
        }
        return;
      }
      ts.forEachChild(node, visit);
    };

    visit(sourceFile);
    return hits;
  };
};

/** Every raw NUL separator hit in the repo's non-test JS/TS source, before the allow list. */
export const scanSeparatedKeys = (root: string): SeparatedKeyHit[] => {
  const isFieldMap = packageNameOf(root) === '@inixiative/field-map';
  const files = fetchRepoFiles(root, SKIPPED).filter(
    (path) =>
      SOURCE_FILE.test(path) &&
      !TEST_OR_DECLARATION.test(path) &&
      !(isFieldMap && path === 'src/separatedKey.ts'),
  );
  if (files.length === 0) return [];

  const ts = fetchTypeScript(root, 'separated-keys');
  const scanFile = makeSourceScanner(ts);
  const hits: SeparatedKeyHit[] = [];
  for (const path of files) {
    const raw = fetchTextFile(join(root, path));
    if (raw === null) continue;
    const sourceFile = ts.createSourceFile(
      path,
      raw,
      ts.ScriptTarget.Latest,
      true,
      scriptKindOf(ts, path),
    );
    hits.push(...scanFile(path, sourceFile));
  }
  return hits;
};

const ratchet = makeRatchet<SeparatedKeyHit>({
  dir: SEPARATED_KEYS_DIR,
  command: 'separated-keys',
  ruleLabel: 'rule',
  hitLabel: 'raw-nul-separator hit',
  staleVerb: 'triggers',
  fixHint:
    'adopt separatedKey / separatedKeyParts from @inixiative/field-map and shrink the baseline',
  baselineIntro: 'Raw NUL separator hits that predate the rule: reported, not failed',
  scan: scanSeparatedKeys,
  ruleOf: (hit) => hit.rule,
  formatHit: (hit) =>
    `raw NUL separator in ${hit.path}:${hit.line}: ${hit.detail} (${hit.rule}) → use separatedKey / separatedKeyParts / KEY_SEPARATOR from @inixiative/field-map (or nested Maps / structured objects); allow legitimate NUL-delimited I/O in ${SEPARATED_KEYS_DIR}/allow.txt`,
});

/**
 * Fails on raw `\u0000` / `\x00` / `\0` string/template literals outside `scripts/ci/separated-keys/`
 * allow/baseline files, and on baseline entries whose count dropped so the baseline only shrinks.
 */
export const checkSeparatedKeys = (
  root: string,
): { findings: Finding[]; hits: SeparatedKeyHit[] } => ratchet.check(root);

/** Writes or shrinks `scripts/ci/separated-keys/baseline.txt` from today's hits. */
export const writeSeparatedKeysBaseline = (root: string): { written: number; refused: string[] } =>
  ratchet.writeBaseline(root);
