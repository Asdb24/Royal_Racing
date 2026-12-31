import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { standCodeEnum } from '@/db/schema/enums';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const AUDITED_MODULES = ['admin', 'ballot', 'packages', 'resale'];

/** The functions that write an audit row, with the entity of those that only write about one. */
const AUDIT_WRITERS = new Map([['recordAudit', ''], ['recordPackageAudit', 'package']]);

export type RecordAuditField = { file: string; entity: string; field: string };

function walkTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsFiles(full));
    else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) out.push(full);
  }
  return out.sort();
}

function parseTs(absPath: string): ts.SourceFile {
  const text = fs.readFileSync(absPath, 'utf8');
  return ts.createSourceFile(absPath, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
}

function propNameText(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return null;
}

function extractInterfaceKeys(absPath: string, interfaceName: string): string[] {
  const sf = parseTs(absPath);
  const keys: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isInterfaceDeclaration(node) && node.name.text === interfaceName) {
      for (const m of node.members) {
        if (ts.isPropertySignature(m) && m.name) {
          const name = propNameText(m.name);
          if (name) keys.push(name);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return keys;
}

function extractOutboxChangeKeys(absPath: string): string[] {
  const sf = parseTs(absPath);
  const keys: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isPropertySignature(node) && node.name && propNameText(node.name) === 'onChangeTx') {
      if (node.type && ts.isFunctionTypeNode(node.type)) {
        const changeParam = node.type.parameters[1];
        if (changeParam?.type && ts.isTypeLiteralNode(changeParam.type)) {
          for (const m of changeParam.type.members) {
            if (ts.isPropertySignature(m) && m.name) {
              const name = propNameText(m.name);
              if (name) keys.push(name);
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return keys;
}

function extractObjectVarKeys(sf: ts.SourceFile, varName: string): string[] {
  const keys: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === varName) {
      if (node.initializer && ts.isObjectLiteralExpression(node.initializer)) {
        for (const p of node.initializer.properties) {
          if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) {
            const name = propNameText(p.name);
            if (name) keys.push(name);
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return keys;
}

function extractFnReturnKeys(sf: ts.SourceFile, fnName: string): string[] {
  const keys = new Set<string>();
  const visit = (node: ts.Node) => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === fnName && node.body) {
      const scanReturn = (inner: ts.Node) => {
        if (ts.isReturnStatement(inner) && inner.expression && ts.isObjectLiteralExpression(inner.expression)) {
          for (const p of inner.expression.properties) {
            if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) {
              const name = propNameText(p.name);
              if (name) keys.add(name);
            }
          }
        }
        ts.forEachChild(inner, scanReturn);
      };
      scanReturn(node.body);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return [...keys];
}

function extractSpreadKeys(expr: ts.Expression, sf: ts.SourceFile, entity: string, out: Set<string>): void {
  if (ts.isCallExpression(expr) && ts.isIdentifier(expr.expression)) {
    const targetSf =
      entity === 'venue' && expr.expression.text === 'toVenueComparable'
        ? parseTs(path.join(path.dirname(sf.fileName), 'venue-mappers.ts'))
        : sf;
    for (const k of extractFnReturnKeys(targetSf, expr.expression.text)) out.add(k);
    return;
  }
  if (ts.isParenthesizedExpression(expr) && ts.isConditionalExpression(expr.expression)) {
    extractKeysFromExpr(expr.expression.whenTrue, sf, entity, out);
    extractKeysFromExpr(expr.expression.whenFalse, sf, entity, out);
    return;
  }
  if (ts.isIdentifier(expr) && expr.text === 'summary') {
    const file = path.join(ROOT, 'src/modules/payments/cancel-race-day.ts');
    for (const k of extractInterfaceKeys(file, 'CancelledRaceDaySummary')) out.add(k);
    return;
  }
  if (ts.isIdentifier(expr) && expr.text === 'change' && entity === 'refund') {
    const file = path.join(ROOT, 'src/modules/payments/refund-retry.ts');
    for (const k of extractInterfaceKeys(file, 'RefundRetryChange')) out.add(k);
    return;
  }
  if (ts.isIdentifier(expr) && expr.text === 'change' && entity === 'outbox') {
    const file = path.join(ROOT, 'src/modules/outbox/dead-jobs.ts');
    for (const k of extractOutboxChangeKeys(file)) out.add(k);
  }
}

function extractKeysFromExpr(expr: ts.Expression, sf: ts.SourceFile, entity: string, out: Set<string>): void {
  if (ts.isObjectLiteralExpression(expr)) {
    for (const prop of expr.properties) {
      if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
        const name = propNameText(prop.name);
        if (name) out.add(name);
      } else if (ts.isSpreadAssignment(prop)) {
        extractSpreadKeys(prop.expression, sf, entity, out);
      }
    }
    return;
  }
  if (ts.isPropertyAccessExpression(expr) && ts.isIdentifier(expr.expression) && expr.expression.text === 'diff') {
    if (entity === 'settings') {
      for (const k of extractObjectVarKeys(sf, 'DEFAULT_SETTINGS')) out.add(k);
      return;
    }
    const fnMap: Record<string, string> = {
      horse: 'toHorseComparable',
      jockey: 'toJockeyComparable',
      venue: 'toVenueComparable',
      venue_event: 'toEventComparable',
    };
    const fn = fnMap[entity];
    if (fn) {
      // The venue mapper lives in its own file, next to the one that writes the audit row.
      const mappers = path.join(path.dirname(sf.fileName), 'venue-mappers.ts');
      const keys = extractFnReturnKeys(entity === 'venue' ? parseTs(mappers) : sf, fn);
      if (keys.length === 0) throw new Error(`No fields found in ${fn}`);
      for (const k of keys) out.add(k);
    }
    return;
  }
  if (ts.isIdentifier(expr) && (expr.text === 'diffBefore' || expr.text === 'diffAfter')) {
    for (const code of standCodeEnum.enumValues) out.add(code);
  }
}

/** Reads the source for every field name that can end up in an audit row. */
export function discoverAuditFields(): { files: string[]; pairs: RecordAuditField[] } {
  const files = new Set<string>();
  const pairs: RecordAuditField[] = [];
  const seen = new Set<string>();
  for (const absPath of AUDITED_MODULES.flatMap((name) => walkTsFiles(path.join(ROOT, 'src/modules', name)))) {
    if (absPath.endsWith(`${path.sep}audit.ts`)) continue;
    const sf = parseTs(absPath);
    const rel = path.relative(ROOT, absPath).replace(/\\/g, '/');
    const visit = (node: ts.Node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && AUDIT_WRITERS.has(node.expression.text)) {
        const arg = node.arguments[1];
        if (arg && ts.isObjectLiteralExpression(arg)) {
          let entity = AUDIT_WRITERS.get(node.expression.text) ?? '';
          let beforeExpr: ts.Expression | undefined;
          let afterExpr: ts.Expression | undefined;
          for (const prop of arg.properties) {
            if (!ts.isPropertyAssignment(prop)) continue;
            const name = propNameText(prop.name);
            if (name === 'entity' && ts.isStringLiteral(prop.initializer)) entity = prop.initializer.text;
            if (name === 'before') beforeExpr = prop.initializer;
            if (name === 'after') afterExpr = prop.initializer;
          }
          if (entity) {
            files.add(rel);
            const keys = new Set<string>();
            if (beforeExpr) extractKeysFromExpr(beforeExpr, sf, entity, keys);
            if (afterExpr) extractKeysFromExpr(afterExpr, sf, entity, keys);
            for (const field of keys) {
              const id = `${entity}:${field}`;
              if (!seen.has(id)) {
                seen.add(id);
                pairs.push({ file: rel, entity, field });
              }
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return { files: [...files].sort(), pairs };
}
