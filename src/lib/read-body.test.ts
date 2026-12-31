import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { createTestDb } from '@/db/testing';
import { handleCreateResaleResponse } from '@/app/api/resale/list-response';
import { handleHoldResaleResponse } from '@/app/api/resale/[id]/item-response';
import { handleCreateTransferRequest } from '@/app/api/tickets/[code]/transfer/transfer-response';
import type { Viewer } from '@/modules/identity';
import { readBodyWithLimit } from './read-body';

const SITE_URL = 'http://localhost:3000';
const VIEWER: Viewer = {
  id: 'u-dos',
  name: 'DoS Tester',
  email: 'dos@example.com',
  emailVerified: true,
  role: 'customer',
  locale: 'en',
  isDemo: false,
};

function streamFromChunks(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

function makeLargeJsonRequest(url: string, sizeBytes: number): Request {
  const prefix = new TextEncoder().encode('{"ticketCode":"');
  const suffix = new TextEncoder().encode('","askPriceMinor":100}');
  const padSize = Math.max(0, sizeBytes - prefix.byteLength - suffix.byteLength);
  const stream = streamFromChunks([prefix, new Uint8Array(padSize).fill(0x41), suffix]);
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: SITE_URL },
    body: stream,
    duplex: 'half',
  } as RequestInit);
}

describe('readBodyWithLimit edge cases', () => {
  it('enforces maxBytes on chunked stream with no Content-Length', async () => {
    const stream = streamFromChunks([
      new Uint8Array(64).fill(0x61),
      new Uint8Array(64).fill(0x62),
    ]);
    const req = new Request('http://localhost/test', {
      method: 'POST',
      body: stream,
      duplex: 'half',
    } as RequestInit);
    expect(await readBodyWithLimit(req, 100)).toBeNull();
  });

  it('enforces maxBytes even when Content-Length lies and declares 1 byte', async () => {
    const stream = streamFromChunks([new Uint8Array(500).fill(0x61)]);
    const req = new Request('http://localhost/test', {
      method: 'POST',
      headers: { 'content-length': '1' },
      body: stream,
      duplex: 'half',
    } as RequestInit);
    expect(await readBodyWithLimit(req, 100)).toBeNull();
  });

  it('counts UTF-8 bytes rather than JS string length', async () => {
    const payload = 'あ'.repeat(40);
    const req = new Request('http://localhost/test', { method: 'POST', body: payload });
    expect(Buffer.byteLength(payload, 'utf8')).toBe(120);
    expect(await readBodyWithLimit(req, 100)).toBeNull();
  });

  it('handles negative, NaN, and Infinity Content-Length safely', async () => {
    for (const badLen of ['-1', 'NaN', 'Infinity', 'abc']) {
      const req = new Request('http://localhost/test', {
        method: 'POST',
        headers: { 'content-length': badLen },
        body: 'hello',
      });
      expect(await readBodyWithLimit(req, 10)).toBe('hello');
    }
  });
});

function unwrapExpr(expr: ts.Expression): ts.Expression {
  let cur = expr;
  while (ts.isAsExpression(cur) || ts.isParenthesizedExpression(cur) || ts.isNonNullExpression(cur)) {
    cur = cur.expression;
  }
  return cur;
}

function isRequestLike(expr: ts.Expression, reqNames: Set<string>): boolean {
  const cur = unwrapExpr(expr);
  if (ts.isIdentifier(cur) && reqNames.has(cur.text)) return true;
  if (ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression) && cur.expression.name.text === 'clone') {
    return isRequestLike(cur.expression.expression, reqNames);
  }
  return false;
}

function collectReqParams(sf: ts.SourceFile): Set<string> {
  const reqNames = new Set(['request', 'req']);
  const scan = (node: ts.Node) => {
    if (ts.isParameter(node) && ts.isIdentifier(node.name) && node.type && ts.isTypeReferenceNode(node.type) && ts.isIdentifier(node.type.typeName) && node.type.typeName.text === 'Request') {
      reqNames.add(node.name.text);
    }
    ts.forEachChild(node, scan);
  };
  scan(sf);
  return reqNames;
}

function findDirectBodyReadsInFile(abs: string, label: string): string[] {
  const forbidden = new Set(['json', 'text', 'formData', 'arrayBuffer', 'blob', 'bytes']);
  const sf = ts.createSourceFile(abs, readFileSync(abs, 'utf8'), ts.ScriptTarget.Latest, true);
  const reqNames = collectReqParams(sf);
  const hits: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.initializer && isRequestLike(node.initializer, reqNames)) {
      if (ts.isIdentifier(node.name)) reqNames.add(node.name.text);
      if (ts.isObjectBindingPattern(node.name)) {
        for (const el of node.name.elements) {
          const prop = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : ts.isIdentifier(el.name) ? el.name.text : '';
          if (forbidden.has(prop)) hits.push(`${label}:${prop}`);
        }
      }
    }
    if (ts.isCallExpression(node) && (ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression))) {
      const expr = node.expression;
      const method = ts.isPropertyAccessExpression(expr)
        ? expr.name.text
        : ts.isStringLiteralLike(expr.argumentExpression) ? expr.argumentExpression.text : '';
      if (isRequestLike(expr.expression, reqNames) && forbidden.has(method)) hits.push(`${label}:${method}`);
      if (method === 'getReader' && ts.isPropertyAccessExpression(expr.expression) && expr.expression.name.text === 'body' && isRequestLike(expr.expression.expression, reqNames)) {
        hits.push(`${label}:body.getReader`);
      }
    }
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'Response') {
      const arg = node.arguments?.[0];
      if (arg && ts.isPropertyAccessExpression(unwrapExpr(arg)) && (unwrapExpr(arg) as ts.PropertyAccessExpression).name.text === 'body' && isRequestLike((unwrapExpr(arg) as ts.PropertyAccessExpression).expression, reqNames)) {
        hits.push(`${label}:new Response(req.body)`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

describe('API routes enforce body size limits', () => {
  it('POST /api/resale returns 413 on oversized chunked JSON body', async () => {
    const db = await createTestDb();
    const res = await handleCreateResaleResponse(
      makeLargeJsonRequest(`${SITE_URL}/api/resale`, 2 * 1024 * 1024),
      { db, viewer: VIEWER, siteUrl: SITE_URL },
    );
    expect(res.status).toBe(413);
  });

  it('POST /api/resale/[id]/hold returns 413 on oversized chunked text body', async () => {
    const db = await createTestDb();
    const res = await handleHoldResaleResponse(
      makeLargeJsonRequest(`${SITE_URL}/api/resale/1/hold`, 2 * 1024 * 1024),
      '1',
      { db, viewer: VIEWER, siteUrl: SITE_URL },
    );
    expect(res.status).toBe(413);
  });

  it('POST /api/tickets/[code]/transfer returns 413 on oversized chunked JSON body', async () => {
    const db = await createTestDb();
    const res = await handleCreateTransferRequest(
      makeLargeJsonRequest(`${SITE_URL}/api/tickets/T23456789ABC/transfer`, 2 * 1024 * 1024),
      { code: 'T23456789ABC' },
      { db, viewer: VIEWER, siteUrl: SITE_URL },
    );
    expect(res.status).toBe(413);
  });

  it('ensures no API route calls request.json(), .text(), or .formData() directly', () => {
    const apiRoot = join(process.cwd(), 'src', 'app', 'api');
    const files = readdirSync(apiRoot, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
      .sort();
    const offenders = files.flatMap((rel) =>
      findDirectBodyReadsInFile(join(apiRoot, rel), rel.split(sep).join('/')),
    );
    expect(offenders).toEqual([]);
  });
});
