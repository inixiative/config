import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import type * as TS from 'typescript';
import type { Finding } from './lib';
import { fetchRepoFiles, fetchTextFile, makeRatchet } from './ratchet';

type GoStyleErrorRuleId = 'error-return' | 'error-rethrow' | 'ok-error-union';

type GoStyleErrorHit = {
  path: string;
  line: number;
  rule: GoStyleErrorRuleId;
  detail: string;
};

export const GO_STYLE_ERRORS_DIR = 'scripts/ci/go-style-errors';

const TS_FILE = /\.tsx?$/;
const SKIPPED =
  /(^|\/)(node_modules|\.git|\.worktrees|\.claude\/worktrees|\.foundry\/releases|fixtures|rule-violations|generated|\.next|dist|build|coverage|tmp)\//i;
const TEST_OR_DECLARATION =
  /(^|\/)(test|tests|__tests__|bench|examples|evals)\/|\.(test|spec|bench)\.tsx?$|\.d\.ts$/;

const INSTEAD: Record<GoStyleErrorRuleId, string> = {
  'error-return': 'throw the error directly instead of returning Error | null',
  'error-rethrow':
    'have the called function throw directly instead of returning an error for the caller to rethrow',
  'ok-error-union':
    'return the success value directly and throw on failure instead of returning { ok: true } | { ok: false, error }',
};

const fetchTypeScript = (root: string): typeof TS => {
  for (const anchor of [resolve(root, 'package.json'), import.meta.url]) {
    try {
      const candidate = createRequire(anchor)('typescript') as Partial<typeof TS> | undefined;
      if (typeof candidate?.createSourceFile === 'function') return candidate as typeof TS;
    } catch {}
  }
  throw new Error(
    'typescript (>=6.0 with compiler API) is required for go-style-errors checks; install typescript in the target repo or workspace',
  );
};

const isErrorName = (name: string): boolean => /Error$/.test(name);
const isValidatorName = (name: string): boolean => /(?:validate|validation)/i.test(name);

const makeSourceScanner = (ts: typeof TS) => {
  const isScopeBoundary = (node: TS.Node): boolean =>
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isClassStaticBlockDeclaration(node);

  const isReturnTypedFunction = (
    node: TS.Node,
  ): node is
    | TS.FunctionDeclaration
    | TS.FunctionExpression
    | TS.ArrowFunction
    | TS.MethodDeclaration
    | TS.GetAccessorDeclaration =>
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node);

  const entityLeafName = (name: TS.EntityName): string =>
    ts.isIdentifier(name) ? name.text : name.right.text;

  const unwrapType = (node: TS.TypeNode): TS.TypeNode => {
    let current = node;
    while (ts.isParenthesizedTypeNode(current)) current = current.type;
    if (ts.isTypeReferenceNode(current) && current.typeArguments?.length === 1) {
      const leaf = entityLeafName(current.typeName);
      if (leaf === 'Promise' || leaf === 'PromiseLike' || leaf === 'Readonly') {
        return unwrapType(current.typeArguments[0]);
      }
    }
    return current;
  };

  const unwrapExpression = (node: TS.Expression): TS.Expression => {
    let current = node;
    while (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isNonNullExpression(current) ||
      ts.isTypeAssertionExpression(current)
    ) {
      current = current.expression;
    }
    return current;
  };

  const isErrorType = (node: TS.TypeNode): boolean => {
    const target = unwrapType(node);
    return ts.isTypeReferenceNode(target) && isErrorName(entityLeafName(target.typeName));
  };

  const isNullishType = (node: TS.TypeNode): boolean => {
    const target = unwrapType(node);
    if (
      target.kind === ts.SyntaxKind.UndefinedKeyword ||
      target.kind === ts.SyntaxKind.VoidKeyword
    ) {
      return true;
    }
    return ts.isLiteralTypeNode(target) && target.literal.kind === ts.SyntaxKind.NullKeyword;
  };

  const hasErrorNullishUnion = (node: TS.TypeNode): boolean => {
    const target = unwrapType(node);
    if (!ts.isUnionTypeNode(target)) return false;
    return target.types.some(isErrorType) && target.types.some(isNullishType);
  };

  const isBooleanLiteral = (type: TS.TypeNode | undefined, value: boolean): boolean => {
    if (!type) return false;
    const target = unwrapType(type);
    return (
      ts.isLiteralTypeNode(target) &&
      target.literal.kind === (value ? ts.SyntaxKind.TrueKeyword : ts.SyntaxKind.FalseKeyword)
    );
  };

  const inspectArmProperties = (
    node: TS.TypeNode,
  ): { okTrue: boolean; okFalse: boolean; hasError: boolean } => {
    const target = unwrapType(node);
    if (ts.isIntersectionTypeNode(target)) {
      let okTrue = false;
      let okFalse = false;
      let hasError = false;
      for (const part of target.types) {
        const result = inspectArmProperties(part);
        okTrue ||= result.okTrue;
        okFalse ||= result.okFalse;
        hasError ||= result.hasError;
      }
      return { okTrue, okFalse, hasError };
    }
    if (!ts.isTypeLiteralNode(target)) return { okTrue: false, okFalse: false, hasError: false };
    let okTrue = false;
    let okFalse = false;
    let hasError = false;
    for (const member of target.members) {
      if (!ts.isPropertySignature(member) || !ts.isIdentifier(member.name)) continue;
      if (member.name.text === 'ok') {
        if (isBooleanLiteral(member.type, true)) okTrue = true;
        if (isBooleanLiteral(member.type, false)) okFalse = true;
      } else if (member.name.text === 'error' || member.name.text === 'errors') {
        hasError = true;
      }
    }
    return { okTrue, okFalse, hasError };
  };

  const hasOkErrorUnion = (node: TS.TypeNode): boolean => {
    const target = unwrapType(node);
    if (!ts.isUnionTypeNode(target)) return false;
    let hasOkTrue = false;
    let hasOkFalseWithError = false;
    for (const arm of target.types) {
      const { okTrue, okFalse, hasError } = inspectArmProperties(arm);
      if (okTrue) hasOkTrue = true;
      if (okFalse && hasError) hasOkFalseWithError = true;
    }
    return hasOkTrue && hasOkFalseWithError;
  };

  const isNullishExpression = (expression: TS.Expression | undefined): boolean => {
    if (!expression) return true;
    const target = unwrapExpression(expression);
    return (
      target.kind === ts.SyntaxKind.NullKeyword ||
      ts.isVoidExpression(target) ||
      (ts.isIdentifier(target) && target.text === 'undefined')
    );
  };

  const isNewErrorExpression = (expression: TS.Expression | undefined): boolean => {
    if (!expression) return false;
    const target = unwrapExpression(expression);
    if (!ts.isNewExpression(target)) return false;
    if (ts.isIdentifier(target.expression)) return isErrorName(target.expression.text);
    if (ts.isPropertyAccessExpression(target.expression)) {
      return isErrorName(target.expression.name.text);
    }
    return false;
  };

  const collectValueExpressions = (
    expression: TS.Expression | undefined,
    out: (TS.Expression | undefined)[],
  ): void => {
    if (!expression) {
      out.push(undefined);
      return;
    }
    const target = unwrapExpression(expression);
    if (ts.isConditionalExpression(target)) {
      collectValueExpressions(target.whenTrue, out);
      collectValueExpressions(target.whenFalse, out);
      return;
    }
    out.push(target);
  };

  const returnsNewErrorAndNullish = (body: TS.ConciseBody): boolean => {
    const expressions: (TS.Expression | undefined)[] = [];
    if (!ts.isBlock(body)) {
      collectValueExpressions(body, expressions);
    } else {
      const walkBody = (node: TS.Node): void => {
        if (isScopeBoundary(node)) return;
        if (ts.isReturnStatement(node)) collectValueExpressions(node.expression, expressions);
        ts.forEachChild(node, walkBody);
      };
      for (const statement of body.statements) walkBody(statement);
    }
    return expressions.some(isNewErrorExpression) && expressions.some(isNullishExpression);
  };

  const isCallLike = (expression: TS.Expression): boolean => {
    const target = unwrapExpression(expression);
    if (ts.isCallExpression(target)) return true;
    if (ts.isAwaitExpression(target)) {
      return ts.isCallExpression(unwrapExpression(target.expression));
    }
    return false;
  };

  const isAssignmentOperator = (kind: TS.SyntaxKind): boolean =>
    kind === ts.SyntaxKind.EqualsToken ||
    kind === ts.SyntaxKind.QuestionQuestionEqualsToken ||
    kind === ts.SyntaxKind.BarBarEqualsToken ||
    kind === ts.SyntaxKind.AmpersandAmpersandEqualsToken;

  const collectBindingNames = (name: TS.BindingName | undefined, out: string[] = []): string[] => {
    if (!name) return out;
    if (ts.isIdentifier(name)) {
      out.push(name.text);
      return out;
    }
    for (const element of name.elements) {
      if (!ts.isOmittedExpression(element)) collectBindingNames(element.name, out);
    }
    return out;
  };

  const collectNonCallReassignments = (root: TS.Node): Set<string> => {
    const names = new Set<string>();
    const walkScope = (node: TS.Node): void => {
      if (isScopeBoundary(node)) return;
      if (ts.isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
        const left = unwrapExpression(node.left);
        if (ts.isIdentifier(left) && !isCallLike(node.right)) {
          names.add(left.text);
        }
      }
      ts.forEachChild(node, walkScope);
    };
    ts.forEachChild(root, walkScope);
    return names;
  };

  const nullishCheckedIdentifier = (expression: TS.Expression): string | null => {
    const target = unwrapExpression(expression);
    if (ts.isIdentifier(target)) return target.text;
    if (
      ts.isBinaryExpression(target) &&
      (target.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
        target.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsToken)
    ) {
      const left = unwrapExpression(target.left);
      const right = unwrapExpression(target.right);
      if (ts.isIdentifier(left) && isNullishExpression(right)) return left.text;
      if (ts.isIdentifier(right) && isNullishExpression(left)) return right.text;
    }
    return null;
  };

  const rethrownIdentifier = (statement: TS.IfStatement): string | null => {
    const checked = nullishCheckedIdentifier(statement.expression);
    if (!checked) return null;
    const thenStatement = ts.isBlock(statement.thenStatement)
      ? statement.thenStatement.statements.length === 1
        ? statement.thenStatement.statements[0]
        : undefined
      : statement.thenStatement;
    if (!thenStatement || !ts.isThrowStatement(thenStatement) || !thenStatement.expression) {
      return null;
    }
    const thrown = unwrapExpression(thenStatement.expression);
    return ts.isIdentifier(thrown) && thrown.text === checked ? checked : null;
  };

  const functionLabel = (
    node: TS.FunctionLikeDeclarationBase,
    sourceFile: TS.SourceFile,
  ): string => {
    if (
      (ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isGetAccessorDeclaration(node)) &&
      node.name
    ) {
      return node.name.getText(sourceFile);
    }
    const parent = node.parent;
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
    if (ts.isPropertyAssignment(parent) && ts.isIdentifier(parent.name)) return parent.name.text;
    return '<anonymous>';
  };

  const deleteNames = (set: Set<string>, names: readonly string[]): void => {
    for (const name of names) set.delete(name);
  };

  return (path: string, sourceFile: TS.SourceFile): GoStyleErrorHit[] => {
    const hits: GoStyleErrorHit[] = [];
    const record = (node: TS.Node, rule: GoStyleErrorRuleId, detail: string): void => {
      hits.push({
        path,
        line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
        rule,
        detail,
      });
    };

    const visit = (
      node: TS.Node,
      callBound: ReadonlySet<string>,
      nonCallReassigned: ReadonlySet<string>,
    ): void => {
      if (isScopeBoundary(node)) {
        if (isReturnTypedFunction(node)) {
          if (!node.body) return;
          const name = functionLabel(node, sourceFile);
          let flaggedErrorReturn = false;
          if (node.type) {
            if (hasErrorNullishUnion(node.type)) {
              record(
                node,
                'error-return',
                `${name} returns ${node.type.getText(sourceFile).replace(/\s+/g, ' ')}`,
              );
              flaggedErrorReturn = true;
            }
            if (hasOkErrorUnion(node.type) && !isValidatorName(name)) {
              record(
                node,
                'ok-error-union',
                `${name} returns an { ok: true } | { ok: false, error } union`,
              );
            }
          }
          if (!flaggedErrorReturn && returnsNewErrorAndNullish(node.body)) {
            record(
              node,
              'error-return',
              `${name} returns an Error instance alongside null/undefined`,
            );
          }
          const innerReassigned = collectNonCallReassignments(node);
          for (const parameter of node.parameters) {
            if (parameter.initializer) visit(parameter.initializer, new Set(), innerReassigned);
          }
          visit(node.body, new Set(), innerReassigned);
          return;
        }
        const innerReassigned = collectNonCallReassignments(node);
        ts.forEachChild(node, (child) => visit(child, new Set(), innerReassigned));
        return;
      }

      if (ts.isTypeAliasDeclaration(node) && !isValidatorName(node.name.text)) {
        if (hasOkErrorUnion(node.type)) {
          record(
            node,
            'ok-error-union',
            `type ${node.name.text} is an { ok: true } | { ok: false, error } union`,
          );
        }
      }

      if (ts.isCatchClause(node)) {
        const scoped = new Set(callBound);
        deleteNames(scoped, collectBindingNames(node.variableDeclaration?.name));
        visit(node.block, scoped, nonCallReassigned);
        return;
      }

      if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) {
        const scoped = new Set(callBound);
        if (node.initializer && ts.isVariableDeclarationList(node.initializer)) {
          for (const declaration of node.initializer.declarations) {
            deleteNames(scoped, collectBindingNames(declaration.name));
          }
        }
        ts.forEachChild(node, (child) => visit(child, scoped, nonCallReassigned));
        return;
      }

      if (
        ts.isBlock(node) ||
        ts.isSourceFile(node) ||
        ts.isCaseClause(node) ||
        ts.isDefaultClause(node)
      ) {
        const scoped = new Set(callBound);
        for (const statement of node.statements) {
          if (ts.isVariableStatement(statement)) {
            for (const declaration of statement.declarationList.declarations) {
              if (
                ts.isIdentifier(declaration.name) &&
                declaration.initializer &&
                isCallLike(declaration.initializer) &&
                !nonCallReassigned.has(declaration.name.text)
              ) {
                scoped.add(declaration.name.text);
              } else {
                deleteNames(scoped, collectBindingNames(declaration.name));
              }
            }
          } else if (
            ts.isExpressionStatement(statement) &&
            ts.isBinaryExpression(statement.expression) &&
            statement.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken
          ) {
            const left = unwrapExpression(statement.expression.left);
            if (ts.isIdentifier(left)) {
              if (isCallLike(statement.expression.right) && !nonCallReassigned.has(left.text)) {
                scoped.add(left.text);
              } else {
                scoped.delete(left.text);
              }
            }
          }
          visit(statement, scoped, nonCallReassigned);
        }
        return;
      }

      if (ts.isIfStatement(node)) {
        const rethrown = rethrownIdentifier(node);
        if (rethrown && callBound.has(rethrown)) {
          record(node, 'error-rethrow', `if (${rethrown}) throw ${rethrown}`);
        }
      }

      ts.forEachChild(node, (child) => visit(child, callBound, nonCallReassigned));
    };

    visit(sourceFile, new Set(), collectNonCallReassignments(sourceFile));
    return hits;
  };
};

/** Every Go-style error hit in the repo's non-test TypeScript source, before the allow list. */
export const scanGoStyleErrors = (root: string): GoStyleErrorHit[] => {
  const files = fetchRepoFiles(root, SKIPPED).filter(
    (path) => TS_FILE.test(path) && !TEST_OR_DECLARATION.test(path),
  );
  if (files.length === 0) return [];

  const ts = fetchTypeScript(root);
  const scanFile = makeSourceScanner(ts);
  const hits: GoStyleErrorHit[] = [];
  for (const path of files) {
    const raw = fetchTextFile(join(root, path));
    if (raw === null) continue;
    const sourceFile = ts.createSourceFile(
      path,
      raw,
      ts.ScriptTarget.Latest,
      true,
      path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    hits.push(...scanFile(path, sourceFile));
  }
  return hits;
};

const ratchet = makeRatchet<GoStyleErrorHit>({
  dir: GO_STYLE_ERRORS_DIR,
  command: 'go-style',
  ruleLabel: 'rule',
  hitLabel: 'go-style-error hit',
  staleVerb: 'triggers',
  fixHint: 'fix the code and shrink the baseline',
  baselineIntro: 'Go-style error hits that predate the rule: reported, not failed',
  scan: scanGoStyleErrors,
  ruleOf: (hit) => hit.rule,
  formatHit: (hit) =>
    `go-style error in ${hit.path}:${hit.line}: ${hit.detail} (${hit.rule}) → ${INSTEAD[hit.rule]}`,
});

/**
 * Fails on Go-style error patterns the baseline doesn't cover, and on a baseline entry whose
 * count dropped (lower or delete it), so the baseline only shrinks. Baselined hits warn.
 */
export const checkGoStyleErrors = (
  root: string,
): { findings: Finding[]; hits: GoStyleErrorHit[] } => ratchet.check(root);

/**
 * Writes the baseline from today's hits. Only when there is none yet, or when it only shrinks:
 * a new hit is fixed (or, if legitimate, allowed), never baselined.
 */
export const writeGoStyleErrorsBaseline = (root: string): { written: number; refused: string[] } =>
  ratchet.writeBaseline(root);
