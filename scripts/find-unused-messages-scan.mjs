import ts from 'typescript';

const TRANSLATOR_METHODS = new Set(['rich', 'raw', 'markup', 'has']);
const HOOK_DEP_NAMES = new Set(['useMemo', 'useCallback', 'useEffect', 'useLayoutEffect']);
const DYNAMIC_META_HELPERS = new Map([
  ['buildAccountMetadata', 2],
  ['buildAdminMetadata', 2],
]);

/** @param {ts.Expression} node @returns {ts.Expression} */
function unwrapExpr(node) {
  let cur = node;
  while (
    ts.isParenthesizedExpression(cur) ||
    ts.isAsExpression(cur) ||
    ts.isSatisfiesExpression(cur) ||
    ts.isNonNullExpression(cur) ||
    ts.isTypeAssertionExpression(cur)
  ) {
    cur = cur.expression;
  }
  return cur;
}

/** @param {ts.TypeNode | undefined} typeNode @returns {string[] | null} */
function extractStringUnionType(typeNode) {
  if (!typeNode) return null;
  if (ts.isLiteralTypeNode(typeNode) && ts.isStringLiteral(typeNode.literal)) {
    return [typeNode.literal.text];
  }
  if (ts.isUnionTypeNode(typeNode)) {
    const out = [];
    for (const member of typeNode.types) {
      const part = extractStringUnionType(member);
      if (!part) return null;
      out.push(...part);
    }
    return out;
  }
  return null;
}

/** @param {ts.Expression} node @returns {string[] | null} */
function extractStringLiterals(node) {
  const expr = unwrapExpr(node);
  if (ts.isStringLiteralLike(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return [expr.text];
  }
  if (ts.isConditionalExpression(expr)) {
    const a = extractStringLiterals(expr.whenTrue);
    const b = extractStringLiterals(expr.whenFalse);
    return a && b ? [...a, ...b] : null;
  }
  if (
    ts.isBinaryExpression(expr) &&
    (expr.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
      expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
  ) {
    const a = extractStringLiterals(expr.left);
    const b = extractStringLiterals(expr.right);
    return a && b ? [...a, ...b] : null;
  }
  return null;
}

/** @param {ts.TemplateExpression} expr @returns {{ exact: string[], prefixes: string[] }} */
function extractTemplateTargets(expr) {
  let acc = [expr.head.text];
  for (const span of expr.templateSpans) {
    const vals = extractStringLiterals(span.expression);
    if (!vals) return { exact: [], prefixes: acc };
    const next = [];
    for (const base of acc) {
      for (const val of vals) next.push(base + val + span.literal.text);
    }
    acc = next;
  }
  return { exact: acc, prefixes: [] };
}

function mergeTargets(a, b) {
  return {
    exact: [...a.exact, ...b.exact],
    prefixes: [...a.prefixes, ...b.prefixes],
    opaque: a.opaque || b.opaque,
  };
}

function extractBinaryTargets(expr, scope, seen) {
  const op = expr.operatorToken.kind;
  if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
    return mergeTargets(
      extractKeyTargets(expr.left, scope, seen),
      extractKeyTargets(expr.right, scope, seen),
    );
  }
  if (op === ts.SyntaxKind.PlusToken) {
    const left = extractKeyTargets(expr.left, scope, seen);
    if (left.exact.length > 0 && !left.opaque) {
      const right = extractKeyTargets(expr.right, scope, seen);
      if (right.exact.length > 0 && !right.opaque && right.prefixes.length === 0) {
        const combined = [];
        for (const l of left.exact) {
          for (const r of right.exact) combined.push(l + r);
        }
        return { exact: combined, prefixes: [], opaque: false };
      }
      return { exact: [], prefixes: left.exact, opaque: false };
    }
    return { exact: [], prefixes: left.prefixes, opaque: left.prefixes.length === 0 };
  }
  return { exact: [], prefixes: [], opaque: true };
}

/**
 * @param {ts.Expression} node
 * @param {{ constExprs: Map<string, ts.Expression>, propUnions: Map<string, string[]>, typedVars: Map<string, string> }} scope
 * @param {Set<string>} [seen]
 */
function extractKeyTargets(node, scope, seen = new Set()) {
  const expr = unwrapExpr(node);
  if (ts.isStringLiteralLike(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return { exact: [expr.text], prefixes: [], opaque: false };
  }
  if (ts.isTemplateExpression(expr)) {
    const tpl = extractTemplateTargets(expr);
    return {
      exact: tpl.exact,
      prefixes: tpl.prefixes,
      opaque: tpl.exact.length === 0 && tpl.prefixes.every((p) => p.length === 0),
    };
  }
  if (ts.isConditionalExpression(expr)) {
    return mergeTargets(
      extractKeyTargets(expr.whenTrue, scope, seen),
      extractKeyTargets(expr.whenFalse, scope, seen),
    );
  }
  if (ts.isBinaryExpression(expr)) return extractBinaryTargets(expr, scope, seen);
  if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression)) {
    const typeName = scope.typedVars.get(expr.expression.text);
    const union = typeName ? scope.propUnions.get(`${typeName}.${expr.name.text}`) : null;
    if (union) return { exact: union, prefixes: [], opaque: false };
  }
  if (ts.isIdentifier(expr) && !seen.has(expr.text)) {
    const bound = scope.constExprs.get(expr.text);
    if (bound) {
      const nextSeen = new Set(seen);
      nextSeen.add(expr.text);
      return extractKeyTargets(bound, scope, nextSeen);
    }
  }
  return { exact: [], prefixes: [], opaque: true };
}

function resolveTranslatorNamespaces(call, paramUnions) {
  if (!ts.isIdentifier(call.expression)) return null;
  const name = call.expression.text;
  if (name !== 'useTranslations' && name !== 'getTranslations' && name !== 'createTranslator') {
    return null;
  }
  if (call.arguments.length === 0) return [''];
  const first = unwrapExpr(call.arguments[0]);
  if (ts.isStringLiteralLike(first) || ts.isNoSubstitutionTemplateLiteral(first)) {
    return [first.text];
  }
  if (ts.isIdentifier(first)) return paramUnions.get(first.text) ?? null;
  if (ts.isObjectLiteralExpression(first)) {
    for (const prop of first.properties) {
      if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name) && prop.name.text === 'namespace') {
        const val = unwrapExpr(prop.initializer);
        if (ts.isStringLiteralLike(val) || ts.isNoSubstitutionTemplateLiteral(val)) return [val.text];
        if (ts.isIdentifier(val)) return paramUnions.get(val.text) ?? null;
        return null;
      }
    }
    return [''];
  }
  return null;
}

function recordTargets(namespaces, targets, out) {
  for (const ns of namespaces) {
    const base = ns ? `${ns}.` : '';
    for (const k of targets.exact) out.exact.add(`${base}${k}`);
    for (const p of targets.prefixes) out.prefixes.add(`${base}${p}`);
    if (targets.opaque) out.opaqueNs.add(ns);
  }
}

function isTranslatorCallee(node) {
  const parent = node.parent;
  if (ts.isCallExpression(parent) && parent.expression === node) return true;
  if (
    ts.isPropertyAccessExpression(parent) &&
    parent.expression === node &&
    TRANSLATOR_METHODS.has(parent.name.text) &&
    ts.isCallExpression(parent.parent) &&
    parent.parent.expression === parent
  ) {
    return true;
  }
  return false;
}

function isHookDepArrayEntry(node) {
  let cur = node.parent;
  if (!cur || !ts.isArrayLiteralExpression(cur)) return false;
  const call = cur.parent;
  return (
    ts.isCallExpression(call) &&
    ts.isIdentifier(call.expression) &&
    HOOK_DEP_NAMES.has(call.expression.text) &&
    call.arguments[1] === cur
  );
}

function isDeclarationName(node) {
  const p = node.parent;
  if (!p) return false;
  if ((ts.isVariableDeclaration(p) || ts.isBindingElement(p) || ts.isParameter(p)) && p.name === node) return true;
  if (ts.isPropertyAccessExpression(p) && p.name === node) return true;
  if (ts.isPropertyAssignment(p) && p.name === node) return true;
  if (ts.isTypeReferenceNode(p) || ts.isPropertySignature(p) || ts.isInterfaceDeclaration(p)) return true;
  return false;
}

function isTypeContext(node) {
  let cur = node.parent;
  while (cur) {
    if (ts.isTypeNode(cur) || ts.isTypeAliasDeclaration(cur) || ts.isInterfaceDeclaration(cur)) return true;
    cur = cur.parent;
  }
  return false;
}

function recordMetadataHelperCall(call, out) {
  if (!ts.isIdentifier(call.expression)) return;
  const nsIndex = DYNAMIC_META_HELPERS.get(call.expression.text);
  if (nsIndex === undefined || call.arguments.length <= nsIndex) return;
  const nsArg = unwrapExpr(call.arguments[nsIndex]);
  if (!ts.isStringLiteralLike(nsArg)) return;
  const ns = nsArg.text;
  // Both keys are required on every union namespace member by the helper's `opts?.x ?? t(...)` calls.
  out.exact.add(`${ns}.metaTitle`);
  out.exact.add(`${ns}.metaDescription`);
}

export {
  TRANSLATOR_METHODS,
  unwrapExpr,
  extractStringUnionType,
  extractStringLiterals,
  extractKeyTargets,
  resolveTranslatorNamespaces,
  recordTargets,
  isTranslatorCallee,
  isHookDepArrayEntry,
  isDeclarationName,
  isTypeContext,
  recordMetadataHelperCall,
};
