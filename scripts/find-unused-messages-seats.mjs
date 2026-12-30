import ts from 'typescript';
import { extractStringLiterals, extractStringUnionType, unwrapExpr } from './find-unused-messages-scan.mjs';

/** @param {ts.TypeNode | undefined} typeNode @param {Map<string, Map<string, string>>} [seatTypes] @returns {string | null} */
function extractSeatSectionType(typeNode, seatTypes) {
  if (!typeNode) return null;
  if (ts.isTypeReferenceNode(typeNode) && ts.isIdentifier(typeNode.typeName)) {
    const name = typeNode.typeName.text;
    if (name === 'FullSeatMessages' || name === 'SeatLabels') return '';
  }
  if (
    ts.isIndexedAccessTypeNode(typeNode) &&
    ts.isTypeReferenceNode(typeNode.objectType) &&
    ts.isIdentifier(typeNode.objectType.typeName) &&
    ts.isLiteralTypeNode(typeNode.indexType) &&
    ts.isStringLiteral(typeNode.indexType.literal)
  ) {
    const objName = typeNode.objectType.typeName.text;
    const key = typeNode.indexType.literal.text;
    if (objName === 'SeatLabels' || objName === 'FullSeatMessages') return key;
    if (seatTypes?.get(objName)?.has(key)) return seatTypes.get(objName).get(key);
  }
  return null;
}

/** @param {ts.SourceFile} sf */
function collectFileInterfaces(sf) {
  const unions = new Map();
  const seatTypes = new Map();
  const localFns = new Map();
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      localFns.set(stmt.name.text, stmt);
    }
    if (!ts.isInterfaceDeclaration(stmt) && !ts.isTypeAliasDeclaration(stmt)) continue;
    const body = ts.isInterfaceDeclaration(stmt)
      ? stmt.members
      : ts.isTypeLiteralNode(stmt.type)
        ? stmt.type.members
        : null;
    if (!body) continue;
    const uMap = new Map();
    const sMap = new Map();
    for (const m of body) {
      if (!ts.isPropertySignature(m) || !m.name || !ts.isIdentifier(m.name)) continue;
      const seat = extractSeatSectionType(m.type, seatTypes);
      if (seat !== null) sMap.set(m.name.text, seat);
      const u = extractStringUnionType(m.type);
      if (u) uMap.set(m.name.text, u);
    }
    if (uMap.size > 0) unions.set(stmt.name.text, uMap);
    if (sMap.size > 0) seatTypes.set(stmt.name.text, sMap);
  }
  return { unions, seatTypes, localFns };
}

/**
 * Collect exported interface literal-union properties and function return type names across files.
 * @param {ts.SourceFile[]} sourceFiles
 */
function collectCrossFileTypes(sourceFiles) {
  const propUnions = new Map();
  const fnReturnTypes = new Map();
  for (const sf of sourceFiles) {
    for (const stmt of sf.statements) {
      if (ts.isInterfaceDeclaration(stmt)) {
        for (const m of stmt.members) {
          if (!ts.isPropertySignature(m) || !m.name || !ts.isIdentifier(m.name)) continue;
          const u = extractStringUnionType(m.type);
          if (u) propUnions.set(`${stmt.name.text}.${m.name.text}`, u);
        }
      } else if (
        ts.isFunctionDeclaration(stmt) &&
        stmt.name &&
        stmt.type &&
        ts.isTypeReferenceNode(stmt.type) &&
        ts.isIdentifier(stmt.type.typeName)
      ) {
        fnReturnTypes.set(stmt.name.text, stmt.type.typeName.text);
      }
    }
  }
  return { propUnions, fnReturnTypes };
}

/**
 * @param {ts.Expression} expr
 * @param {{ seatVars: Map<string, string>, typedParams: Map<string, string> }} scope
 * @param {{ seatTypes: Map<string, Map<string, string>> }} ifaces
 * @returns {string | null}
 */
function resolveSeatPath(expr, scope, ifaces) {
  const cur = unwrapExpr(expr);
  if (ts.isIdentifier(cur)) return scope.seatVars.has(cur.text) ? scope.seatVars.get(cur.text) : null;
  if (ts.isCallExpression(cur) && ts.isIdentifier(cur.expression) && cur.expression.text === 'getSeatLabels') {
    return '';
  }
  if (ts.isPropertyAccessExpression(cur)) {
    const base = resolveSeatPath(cur.expression, scope, ifaces);
    if (base !== null) return base ? `${base}.${cur.name.text}` : cur.name.text;
    const obj = unwrapExpr(cur.expression);
    if (ts.isIdentifier(obj)) {
      const ifaceName = scope.typedParams.get(obj.text);
      const section = ifaceName ? ifaces.seatTypes.get(ifaceName)?.get(cur.name.text) : undefined;
      if (section !== undefined) return section;
    }
  }
  return null;
}

function recordSeatAccess(node, scope, ifaces, out) {
  if (ts.isPropertyAccessExpression(node)) {
    const full = resolveSeatPath(node, scope, ifaces);
    if (full && full.includes('.')) out.exact.add(`seats.${full}`);
  } else if (ts.isElementAccessExpression(node)) {
    const base = resolveSeatPath(node.expression, scope, ifaces);
    if (base === null) return;
    const vals = extractStringLiterals(node.argumentExpression);
    if (vals) {
      for (const v of vals) {
        const full = base ? `${base}.${v}` : v;
        if (full.includes('.')) out.exact.add(`seats.${full}`);
      }
    } else if (base) {
      out.prefixes.add(`seats.${base}.`);
    } else {
      out.opaqueNs.add('seats');
    }
  }
}

function bindParamFromTypes(param, ifaces, paramUnions, seatVars, typedParams) {
  if (ts.isIdentifier(param.name)) {
    const seat = extractSeatSectionType(param.type, ifaces.seatTypes);
    if (seat !== null) seatVars.set(param.name.text, seat);
    if (param.type && ts.isTypeReferenceNode(param.type) && ts.isIdentifier(param.type.typeName)) {
      typedParams.set(param.name.text, param.type.typeName.text);
    }
    const vals = extractStringUnionType(param.type);
    if (vals) paramUnions.set(param.name.text, vals);
    return;
  }
  if (!ts.isObjectBindingPattern(param.name)) return;
  let uMap = null;
  let sMap = null;
  if (param.type && ts.isTypeReferenceNode(param.type) && ts.isIdentifier(param.type.typeName)) {
    uMap = ifaces.unions.get(param.type.typeName.text) ?? null;
    sMap = ifaces.seatTypes.get(param.type.typeName.text) ?? null;
  } else if (param.type && ts.isTypeLiteralNode(param.type)) {
    uMap = new Map();
    sMap = new Map();
    for (const m of param.type.members) {
      if (!ts.isPropertySignature(m) || !m.name || !ts.isIdentifier(m.name)) continue;
      const seat = extractSeatSectionType(m.type, ifaces.seatTypes);
      if (seat !== null) sMap.set(m.name.text, seat);
      const u = extractStringUnionType(m.type);
      if (u) uMap.set(m.name.text, u);
    }
  }
  for (const el of param.name.elements) {
    if (!ts.isIdentifier(el.name)) continue;
    const key = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.name.text;
    if (uMap?.has(key)) paramUnions.set(el.name.text, uMap.get(key));
    if (sMap?.has(key)) seatVars.set(el.name.text, sMap.get(key));
  }
}

function handleObjectDestructure(pattern, expr, scope, ifaces, out) {
  const seatPath = resolveSeatPath(expr, scope, ifaces);
  if (seatPath !== null) {
    for (const el of pattern.elements) {
      if (!ts.isIdentifier(el.name)) continue;
      const prop = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.name.text;
      const next = seatPath ? `${seatPath}.${prop}` : prop;
      scope.seatVars.set(el.name.text, next);
      if (next.includes('.')) out.exact.add(`seats.${next}`);
    }
    return;
  }
  if (ts.isIdentifier(expr) && scope.typedParams.has(expr.text)) {
    const sMap = ifaces.seatTypes.get(scope.typedParams.get(expr.text));
    if (!sMap) return;
    for (const el of pattern.elements) {
      if (!ts.isIdentifier(el.name)) continue;
      const prop = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.name.text;
      if (sMap.has(prop)) scope.seatVars.set(el.name.text, sMap.get(prop));
    }
  }
}

export {
  extractSeatSectionType,
  collectFileInterfaces,
  collectCrossFileTypes,
  resolveSeatPath,
  recordSeatAccess,
  bindParamFromTypes,
  handleObjectDestructure,
};
