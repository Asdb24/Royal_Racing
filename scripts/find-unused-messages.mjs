import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import {
  TRANSLATOR_METHODS,
  extractKeyTargets,
  isDeclarationName,
  isHookDepArrayEntry,
  isTranslatorCallee,
  isTypeContext,
  recordMetadataHelperCall,
  recordTargets,
  resolveTranslatorNamespaces,
  unwrapExpr,
} from './find-unused-messages-scan.mjs';
import {
  bindParamFromTypes,
  collectCrossFileTypes,
  collectFileInterfaces,
  handleObjectDestructure,
  recordSeatAccess,
  resolveSeatPath,
} from './find-unused-messages-seats.mjs';

export const EDITABLE_GROUPS = [
  'account', 'admin', 'checkout', 'common', 'courses', 'gate', 'help', 'home',
  'horses', 'invoices', 'jockeys', 'load-error', 'orders', 'race-day', 'season',
  'seats', 'tickets',
];

const EXCLUDED_GROUPS = new Set(['alerts', 'ballot', 'packages', 'resale', 'transfer', 'waitlist']);

function collectSourceFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectSourceFiles(full));
    else if ((entry.endsWith('.ts') || entry.endsWith('.tsx')) && !/\.(test|spec)\.(ts|tsx)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

function flattenLeaves(obj, prefix, out) {
  if (typeof obj === 'string') {
    out.push(prefix);
    return;
  }
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return;
  for (const [k, v] of Object.entries(obj)) flattenLeaves(v, prefix ? `${prefix}.${k}` : k, out);
}

function loadEditableLeafKeys(repoRoot) {
  const keyToGroup = new Map();
  for (const group of EDITABLE_GROUPS) {
    if (EXCLUDED_GROUPS.has(group)) continue;
    const data = JSON.parse(readFileSync(path.join(repoRoot, 'messages', 'en', `${group}.json`), 'utf8'));
    const leaves = [];
    flattenLeaves(data, '', leaves);
    for (const key of leaves) keyToGroup.set(key, group);
  }
  return keyToGroup;
}

function createChildScope(node, ifaces, parentScope) {
  const scope = {
    translators: new Map(parentScope.translators),
    seatVars: new Map(parentScope.seatVars),
    typedParams: new Map(parentScope.typedParams),
    typedVars: new Map(parentScope.typedVars),
    constExprs: new Map(parentScope.constExprs),
    paramUnions: new Map(parentScope.paramUnions),
    propUnions: parentScope.propUnions,
    fnReturnTypes: parentScope.fnReturnTypes,
  };
  if (ts.isFunctionLike(node)) {
    for (const param of node.parameters) {
      bindParamFromTypes(param, ifaces, scope.paramUnions, scope.seatVars, scope.typedParams);
    }
  }
  return scope;
}

function handleVarDecl(decl, scope, ifaces, out) {
  if (!decl.initializer) return;
  const init = unwrapExpr(decl.initializer);
  const expr = ts.isAwaitExpression(init) ? unwrapExpr(init.expression) : init;
  if (ts.isIdentifier(decl.name)) {
    scope.constExprs.set(decl.name.text, expr);
    if (ts.isCallExpression(expr)) {
      const ns = resolveTranslatorNamespaces(expr, scope.paramUnions);
      if (ns) scope.translators.set(decl.name.text, ns);
      if (ts.isIdentifier(expr.expression)) {
        const retType = scope.fnReturnTypes.get(expr.expression.text);
        if (retType) scope.typedVars.set(decl.name.text, retType);
      }
    }
    const seatPath = resolveSeatPath(expr, scope, ifaces);
    if (seatPath !== null) scope.seatVars.set(decl.name.text, seatPath);
  } else if (ts.isArrayBindingPattern(decl.name) && ts.isCallExpression(expr)) {
    handlePromiseAllTranslators(decl.name, expr, scope);
  } else if (ts.isObjectBindingPattern(decl.name)) {
    handleObjectDestructure(decl.name, expr, scope, ifaces, out);
  }
}

function handlePromiseAllTranslators(pattern, call, scope) {
  if (
    !ts.isPropertyAccessExpression(call.expression) ||
    !ts.isIdentifier(call.expression.expression) ||
    call.expression.expression.text !== 'Promise' ||
    call.expression.name.text !== 'all' ||
    call.arguments.length === 0
  ) return;
  const arr = unwrapExpr(call.arguments[0]);
  if (!ts.isArrayLiteralExpression(arr)) return;
  pattern.elements.forEach((el, idx) => {
    if (!ts.isBindingElement(el) || !ts.isIdentifier(el.name)) return;
    const item = arr.elements[idx];
    if (!item || !ts.isCallExpression(unwrapExpr(item))) return;
    const ns = resolveTranslatorNamespaces(unwrapExpr(item), scope.paramUnions);
    if (ns) scope.translators.set(el.name.text, ns);
  });
}

function isPassedToLocalHelper(ident, scope, ifaces, out, visitedFns) {
  const parent = ident.parent;
  if (!ts.isCallExpression(parent) || !ts.isIdentifier(parent.expression)) return false;
  const fn = ifaces.localFns.get(parent.expression.text);
  if (!fn || visitedFns.has(fn.name.text)) return false;
  const argIdx = parent.arguments.indexOf(ident);
  const param = fn.parameters[argIdx];
  if (!param || !ts.isIdentifier(param.name)) return false;
  const nextVisited = new Set(visitedFns);
  nextVisited.add(fn.name.text);
  const fnScope = createChildScope(fn, ifaces, {
    ...scope,
    translators: new Map([[param.name.text, scope.translators.get(ident.text)]]),
  });
  walkNode(fn.body, fnScope, ifaces, out, nextVisited);
  return true;
}

function handleTranslatorCall(call, scope, out) {
  let calleeName = null;
  if (ts.isIdentifier(call.expression)) calleeName = call.expression.text;
  else if (
    ts.isPropertyAccessExpression(call.expression) &&
    ts.isIdentifier(call.expression.expression) &&
    TRANSLATOR_METHODS.has(call.expression.name.text)
  ) calleeName = call.expression.expression.text;
  if (!calleeName || !scope.translators.has(calleeName) || call.arguments.length === 0) return;
  recordTargets(scope.translators.get(calleeName), extractKeyTargets(call.arguments[0], scope), out);
}

function walkNode(node, scope, ifaces, out, visitedFns) {
  if (ts.isVariableDeclaration(node)) handleVarDecl(node, scope, ifaces, out);
  if (ts.isCallExpression(node)) {
    recordMetadataHelperCall(node, out);
    handleTranslatorCall(node, scope, out);
  }
  recordSeatAccess(node, scope, ifaces, out);
  if (
    ts.isIdentifier(node) &&
    scope.translators.has(node.text) &&
    !isDeclarationName(node) &&
    !isTypeContext(node) &&
    !isTranslatorCallee(node) &&
    !isHookDepArrayEntry(node) &&
    !isPassedToLocalHelper(node, scope, ifaces, out, visitedFns)
  ) {
    for (const ns of scope.translators.get(node.text)) out.opaqueNs.add(ns);
  }
  const createsScope = ts.isBlock(node) || ts.isFunctionLike(node) || ts.isSourceFile(node);
  const nextScope = createsScope ? createChildScope(node, ifaces, scope) : scope;
  ts.forEachChild(node, (child) => walkNode(child, nextScope, ifaces, out, visitedFns));
}

function isKeyUsed(key, out) {
  if (out.exact.has(key)) return true;
  for (const p of out.prefixes) if (key.startsWith(p)) return true;
  for (const ns of out.opaqueNs) if (ns === '' || key.startsWith(`${ns}.`)) return true;
  return false;
}

export function findUnusedMessageKeys(repoRoot) {
  const keyToGroup = loadEditableLeafKeys(repoRoot);
  const out = { exact: new Set(), prefixes: new Set(), opaqueNs: new Set() };
  out.exact.add('loadError.title');
  out.exact.add('loadError.body');
  out.exact.add('loadError.retry');
  out.prefixes.add('common.course.stands.');
  out.prefixes.add('common.course.straightStands.');

  const sourceFiles = collectSourceFiles(path.join(repoRoot, 'src')).map((file) =>
    ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    ),
  );
  const { propUnions, fnReturnTypes } = collectCrossFileTypes(sourceFiles);
  for (const sf of sourceFiles) {
    const ifaces = collectFileInterfaces(sf);
    const rootScope = {
      translators: new Map(), seatVars: new Map(), typedParams: new Map(),
      typedVars: new Map(), constExprs: new Map(), paramUnions: new Map(),
      propUnions, fnReturnTypes,
    };
    walkNode(sf, rootScope, ifaces, out, new Set());
  }
  return [...keyToGroup.keys()].filter((k) => !isKeyUsed(k, out)).sort();
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const repoRoot = process.cwd();
  const keyToGroup = loadEditableLeafKeys(repoRoot);
  const unused = findUnusedMessageKeys(repoRoot);
  if (unused.length === 0) {
    console.log('Unused message key check passed (0 unused keys in 17 editable groups).');
  } else {
    console.error(`Found ${unused.length} potentially unused message keys:`);
    for (const key of unused) console.error(`  [${keyToGroup.get(key) ?? '?'}] ${key}`);
    process.exitCode = 1;
  }
}
