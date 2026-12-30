import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const PROMISE_COMBINATORS = new Set(['all', 'allSettled', 'race', 'any']);
const ARRAY_MAP_METHODS = new Set(['map', 'flatMap']);
const BASE_TX_NAMES = new Set(['tx', 'tdb']);
const EXCLUDED_SUFFIXES = ['.test.ts', '.pg.test.ts', '-test-fixtures.ts'];
const EXCLUDED_NAMES = new Set(['test-fixtures.ts', 'pg-test-fixtures.ts']);
const SRC_ROOT = path.resolve(import.meta.dirname, '..', '..');

export function collectTxSourceFiles(dirs: readonly string[]): string[] {
  const results: string[] = [];
  for (const dir of dirs) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) results.push(...collectTxSourceFiles([full]));
      else if (entry.name.endsWith('.ts') && !EXCLUDED_NAMES.has(entry.name) && !EXCLUDED_SUFFIXES.some((s) => entry.name.endsWith(s))) {
        results.push(full);
      }
    }
  }
  return results;
}

const isFn = (n: ts.Node): n is ts.FunctionLikeDeclarationBase =>
  ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n);

function unwrap(expr: ts.Expression): ts.Expression {
  let cur = expr;
  while (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur) || ts.isNonNullExpression(cur)) cur = cur.expression;
  return cur;
}

const isTxCall = (n: ts.CallExpression): boolean =>
  ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'transaction';

function getCombinator(n: ts.CallExpression): string | null {
  if (!ts.isPropertyAccessExpression(n.expression) || !ts.isIdentifier(n.expression.expression)) return null;
  if (n.expression.expression.text !== 'Promise') return null;
  return PROMISE_COMBINATORS.has(n.expression.name.text) ? n.expression.name.text : null;
}

function refsIdent(node: ts.Node, names: ReadonlySet<string>, crossFn: boolean, stopAtAwait = false): boolean {
  let found = false;
  const check = (n: ts.Node) => {
    if (found || (!crossFn && isFn(n)) || (stopAtAwait && ts.isAwaitExpression(n)) || ts.isTypeNode(n)) return;
    if (ts.isPropertyAccessExpression(n)) { check(n.expression); return; }
    if (ts.isIdentifier(n) && names.has(n.text)) { found = true; return; }
    ts.forEachChild(n, check);
  };
  check(node);
  return found;
}

function collectTainted(sf: ts.SourceFile): Set<string> {
  const tracked = new Set(BASE_TX_NAMES);
  for (let changed = true; changed;) {
    changed = false;
    const visit = (n: ts.Node) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && !tracked.has(n.name.text) && refsIdent(n.initializer, tracked, true)) {
        tracked.add(n.name.text);
        changed = true;
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return tracked;
}

function collectAwaited(body: ts.Node): Set<string> {
  const awaited = new Set<string>();
  const visit = (n: ts.Node) => {
    if (isFn(n)) return;
    if (ts.isAwaitExpression(n)) {
      const inner = unwrap(n.expression);
      if (ts.isIdentifier(inner)) awaited.add(inner.text);
    } else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const m = n.expression.name.text;
      if (m === 'then' || m === 'catch' || m === 'finally') {
        const target = unwrap(n.expression.expression);
        if (ts.isIdentifier(target)) awaited.add(target.text);
      }
    }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(body, visit);
  return awaited;
}

function isLazySelect(expr: ts.Expression, txNames: ReadonlySet<string>): boolean {
  let cur = unwrap(expr);
  while (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression)) {
    const m = cur.expression.name.text;
    if (m === 'execute' || m === 'then' || m === 'catch' || m === 'finally') return false;
    const recv = unwrap(cur.expression.expression);
    if (ts.isIdentifier(recv) && txNames.has(recv.text)) return m === 'select' || m === 'selectDistinct';
    cur = recv;
  }
  return false;
}

function unawaitedTxCalls(node: ts.Node, txNames: ReadonlySet<string>): ts.CallExpression[] {
  if (isFn(node) || ts.isAwaitExpression(node) || ts.isTypeNode(node)) return [];
  if (ts.isConditionalExpression(node)) {
    const l = unawaitedTxCalls(node.whenTrue, txNames);
    const r = unawaitedTxCalls(node.whenFalse, txNames);
    return [...unawaitedTxCalls(node.condition, txNames), ...(l.length >= r.length ? l : r)];
  }
  if (ts.isCallExpression(node)) {
    if (refsIdent(node, txNames, false, true)) return isLazySelect(node, txNames) ? [] : [node];
    const out: ts.CallExpression[] = [];
    ts.forEachChild(node, (c) => out.push(...unawaitedTxCalls(c, txNames)));
    return out;
  }
  const out: ts.CallExpression[] = [];
  ts.forEachChild(node, (c) => out.push(...unawaitedTxCalls(c, txNames)));
  return out;
}

function hasTxCall(node: ts.Node, txNames: ReadonlySet<string>, includeLazy = false): boolean {
  let found = false;
  const check = (n: ts.Node) => {
    if (found || isFn(n) || ts.isTypeNode(n)) return;
    if (ts.isCallExpression(n) && refsIdent(n, txNames, false) && (includeLazy || !isLazySelect(n, txNames))) {
      found = true;
      return;
    }
    ts.forEachChild(n, check);
  };
  check(node);
  return found;
}

const alwaysExits = (stmt: ts.Statement): boolean => {
  if (ts.isReturnStatement(stmt) || ts.isThrowStatement(stmt)) return true;
  return ts.isBlock(stmt) && stmt.statements.length > 0 && alwaysExits(stmt.statements[stmt.statements.length - 1]!);
};

interface Ctx { sf: ts.SourceFile; rel: string; tainted: ReadonlySet<string>; violations: string[]; }
const flag = (ctx: Ctx, node: ts.Node, msg: string) => {
  ctx.violations.push(`${ctx.rel}:${ctx.sf.getLineAndCharacterOfPosition(node.getStart(ctx.sf)).line + 1} ${msg}`);
};

function scanSpecialCalls(ctx: Ctx, node: ts.Node, inTx: boolean, txNames: ReadonlySet<string>): void {
  if (!ts.isCallExpression(node)) return;
  const comb = getCombinator(node);
  if (comb !== null) {
    if (inTx) flag(ctx, node, `Promise.${comb} inside .transaction(...)`);
    else if (node.arguments.some((a) => refsIdent(a, ctx.tainted, true))) flag(ctx, node, `Promise.${comb} referencing tx/tdb`);
  }
  if (!ts.isPropertyAccessExpression(node.expression)) return;
  const m = node.expression.name.text;
  if (ARRAY_MAP_METHODS.has(m) && node.arguments[0] && isFn(node.arguments[0]) && node.arguments[0].body && hasTxCall(node.arguments[0].body, txNames)) {
    flag(ctx, node, `.${m}() invoking tx query`);
  } else if (m === 'push' && node.arguments.some((a) => unawaitedTxCalls(a, txNames).length > 0)) {
    flag(ctx, node, '.push() with unawaited tx query');
  }
}

function scanVarDecl(ctx: Ctx, decl: ts.VariableDeclaration, txNames: Set<string>, awaited: ReadonlySet<string>, pending: Set<string>): void {
  if (!decl.initializer) return;
  const init = unwrap(decl.initializer);
  if (ts.isIdentifier(decl.name) && ts.isIdentifier(init) && txNames.has(init.text)) { txNames.add(decl.name.text); return; }
  const isAwaitedLazy = ts.isIdentifier(decl.name) && awaited.has(decl.name.text) && isLazySelect(init, txNames);
  const unawaited = unawaitedTxCalls(init, txNames);
  if (unawaited.length >= 2) flag(ctx, decl, 'multiple unawaited tx queries in one statement');
  if ((unawaited.length > 0 || isAwaitedLazy || hasTxCall(init, txNames)) && pending.size > 0) {
    flag(ctx, decl, `split-await tx query while ${[...pending].join(', ')} pending`);
  }
  if (ts.isIdentifier(decl.name) && (unawaited.length === 1 || isAwaitedLazy)) pending.add(decl.name.text);
}

function scanSimpleStmt(ctx: Ctx, stmt: ts.Statement, txNames: Set<string>, awaited: ReadonlySet<string>, pending: Set<string>, inTx: boolean): void {
  if (isFn(stmt) && stmt.body) { scanFnBody(ctx, stmt.body, inTx, txNames); return; }
  if (ts.isVariableStatement(stmt)) {
    for (const d of stmt.declarationList.declarations) scanVarDecl(ctx, d, txNames, awaited, pending);
  } else if ((ts.isExpressionStatement(stmt) || ts.isReturnStatement(stmt)) && stmt.expression) {
    if (unawaitedTxCalls(stmt.expression, txNames).length >= 2) flag(ctx, stmt, 'multiple unawaited tx queries in one statement');
    if (pending.size > 0 && hasTxCall(stmt.expression, txNames)) flag(ctx, stmt, `split-await tx query while ${[...pending].join(', ')} pending`);
  }
  for (const name of collectAwaited(stmt)) pending.delete(name);
  scanNested(ctx, stmt, inTx, txNames);
}

function scanBranch(ctx: Ctx, s: ts.Statement, tx: Set<string>, aw: ReadonlySet<string>, pend: ReadonlySet<string>, inTx: boolean): Set<string> | null {
  const out = scanBlock(ctx, ts.isBlock(s) ? s.statements : [s], tx, aw, pend, inTx);
  return alwaysExits(s) ? null : out;
}

function scanLoop(
  ctx: Ctx,
  s: ts.ForStatement | ts.ForOfStatement | ts.ForInStatement | ts.WhileStatement | ts.DoStatement,
  tx: Set<string>,
  aw: ReadonlySet<string>,
  pend: Set<string>,
  inTx: boolean,
): void {
  const out = scanBlock(ctx, ts.isBlock(s.statement) ? s.statement.statements : [s.statement], tx, aw, pend, inTx);
  for (const n of out) pend.add(n);
  if (!ts.isForStatement(s) && !ts.isForOfStatement(s) && !ts.isForInStatement(s)) {
    scanNested(ctx, s.expression, inTx, tx);
    return;
  }
  if (ts.isForStatement(s)) {
    if (s.initializer) scanNested(ctx, s.initializer, inTx, tx);
    if (s.condition) scanNested(ctx, s.condition, inTx, tx);
    if (s.incrementor) scanNested(ctx, s.incrementor, inTx, tx);
  } else scanNested(ctx, s.expression, inTx, tx);
}

function scanBlock(ctx: Ctx, stmts: readonly ts.Statement[], baseTx: ReadonlySet<string>, aw: ReadonlySet<string>, inc: ReadonlySet<string>, inTx: boolean): Set<string> {
  const tx = new Set(baseTx);
  const pend = new Set(inc);
  for (const s of stmts) {
    if (ts.isBlock(s)) { const next = scanBlock(ctx, s.statements, tx, aw, pend, inTx); pend.clear(); for (const n of next) pend.add(n); }
    else if (ts.isIfStatement(s)) {
      if (pend.size > 0 && hasTxCall(s.expression, tx)) flag(ctx, s, `split-await tx query while ${[...pend].join(', ')} pending`);
      scanNested(ctx, s.expression, inTx, tx);
      const t = scanBranch(ctx, s.thenStatement, tx, aw, pend, inTx);
      const e = s.elseStatement ? scanBranch(ctx, s.elseStatement, tx, aw, pend, inTx) : pend;
      const merged = new Set([...(t ?? []), ...(e ?? [])]);
      pend.clear(); for (const n of merged) pend.add(n);
    } else if (ts.isTryStatement(s)) {
      const t = scanBranch(ctx, s.tryBlock, tx, aw, pend, inTx);
      const c = s.catchClause ? scanBranch(ctx, s.catchClause.block, tx, aw, pend, inTx) : t;
      const merged = new Set([...(t ?? []), ...(c ?? [])]);
      const fin = s.finallyBlock ? scanBlock(ctx, s.finallyBlock.statements, tx, aw, merged, inTx) : merged;
      pend.clear(); for (const n of fin) pend.add(n);
    } else if (ts.isForStatement(s) || ts.isForOfStatement(s) || ts.isForInStatement(s) || ts.isWhileStatement(s) || ts.isDoStatement(s)) {
      scanLoop(ctx, s, tx, aw, pend, inTx);
    } else scanSimpleStmt(ctx, s, tx, aw, pend, inTx);
  }
  return pend;
}

function scanNested(ctx: Ctx, root: ts.Node, inTx: boolean, txNames: ReadonlySet<string>): void {
  const visit = (n: ts.Node) => {
    scanSpecialCalls(ctx, n, inTx, txNames);
    if (ts.isCallExpression(n) && isTxCall(n)) {
      visit(n.expression);
      const innerTx = new Set(txNames);
      const cb = n.arguments[0];
      if (cb && isFn(cb) && cb.parameters[0] && ts.isIdentifier(cb.parameters[0].name)) innerTx.add(cb.parameters[0].name.text);
      for (const a of n.arguments) {
        if (isFn(a) && a.body) scanFnBody(ctx, a.body, true, innerTx);
        else visit(a);
      }
      return;
    }
    if (isFn(n) && n.body) { scanFnBody(ctx, n.body, inTx, txNames); return; }
    ts.forEachChild(n, visit);
  };
  ts.forEachChild(root, visit);
}

function scanFnBody(ctx: Ctx, body: ts.ConciseBody, inTx: boolean, txNames: ReadonlySet<string>): void {
  if (!ts.isBlock(body)) {
    if (unawaitedTxCalls(body, txNames).length >= 2) flag(ctx, body, 'multiple unawaited tx queries in one statement');
    scanNested(ctx, body, inTx, txNames);
    return;
  }
  scanBlock(ctx, body.statements, txNames, collectAwaited(body), new Set(), inTx);
}

export function scanSourceForViolations(filePath: string, source: string): string[] {
  const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true);
  const ctx: Ctx = { sf, rel: path.relative(SRC_ROOT, filePath).replaceAll('\\', '/'), tainted: collectTainted(sf), violations: [] };
  scanBlock(ctx, sf.statements, BASE_TX_NAMES, collectAwaited(sf), new Set(), false);
  return ctx.violations;
}
