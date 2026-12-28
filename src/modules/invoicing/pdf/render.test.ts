import { describe, expect, it } from 'vitest';
import type { Invoice, Locale } from '../snapshot';
import { INVOICE_LABELS } from './labels';
import type { PdfKitDoc, PdfKitRuntime, PdfKitStruct } from './pdfkit-runtime';
import { renderInvoicePdf } from './render';

const VERIFY_SECRET = 'test-pdf-verify-secret-for-unit-tests-only-12';
const BASE_URL = 'https://royal-racing.example';

interface RecordedStruct {
  tag: string;
  options?: Record<string, unknown>;
  children: RecordedStruct[];
}

interface RecordedDoc {
  options: Record<string, unknown>;
  texts: string[];
  textSizes: Record<string, number>;
  roots: RecordedStruct[];
  pages: number;
  rects: number;
  strokes: number;
  info: Record<string, unknown>;
}

function makeStructBuilder(
  tag: string,
  optsOrDraw?: Record<string, unknown> | (() => void),
  maybeDraw?: () => void,
): PdfKitStruct {
  const options = typeof optsOrDraw === 'function' ? undefined : optsOrDraw;
  const draw = typeof optsOrDraw === 'function' ? optsOrDraw : maybeDraw;
  const entry: RecordedStruct = { tag, options, children: [] };
  if (draw) draw();
  const node: PdfKitStruct & { _entry: RecordedStruct } = {
    _entry: entry,
    add(child) {
      const childEntry = (child as PdfKitStruct & { _entry?: RecordedStruct })._entry;
      if (childEntry) entry.children.push(childEntry);
      return child;
    },
    end: () => node,
  };
  return node;
}

function makeRecordedDoc(rec: RecordedDoc): PdfKitDoc {
  const handlers = new Map<string, Array<(arg?: Uint8Array) => void>>();
  let fontSize = 12;
  const doc: PdfKitDoc = {
    info: rec.info,
    registerFont: () => doc,
    font: () => doc,
    fontSize: (size) => { fontSize = size; return doc; },
    fillColor: () => doc,
    strokeColor: () => doc,
    lineWidth: () => doc,
    roundedRect: () => { rec.rects += 1; return doc; },
    rect: () => { rec.rects += 1; return doc; },
    moveTo: () => doc,
    lineTo: () => doc,
    fill: () => doc,
    stroke: () => { rec.strokes += 1; return doc; },
    save: () => doc,
    restore: () => doc,
    translate: () => doc,
    scale: () => doc,
    widthOfString: (text) => text.length * fontSize * 0.55,
    text: (text) => { rec.texts.push(text); rec.textSizes[text] = fontSize; return doc; },
    addPage: () => { rec.pages += 1; return doc; },
    switchToPage: () => doc,
    bufferedPageRange: () => ({ start: 0, count: rec.pages }),
    struct: (tag, opts, draw) => makeStructBuilder(tag, opts as Record<string, unknown> | (() => void) | undefined, draw),
    addStructure: (node) => {
      const entry = (node as PdfKitStruct & { _entry?: RecordedStruct })._entry;
      if (entry) rec.roots.push(entry);
    },
    markContent: () => doc,
    endMarkedContent: () => doc,
    on: (event, listener) => {
      const list = handlers.get(event) ?? [];
      list.push(listener as (arg?: Uint8Array) => void);
      handlers.set(event, list);
      return doc;
    },
    end: () => {
      const bytes = Buffer.from(JSON.stringify(rec), 'utf8');
      for (const fn of handlers.get('data') ?? []) fn(bytes);
      for (const fn of handlers.get('end') ?? []) fn();
    },
  };
  return doc;
}

function createRecordingRuntime(): { runtime: PdfKitRuntime; createdInfos: Array<Record<string, unknown>> } {
  const createdInfos: Array<Record<string, unknown>> = [];
  const runtime: PdfKitRuntime = {
    regularFontPath: 'test-regular.ttf',
    boldFontPath: 'test-bold.ttf',
    hasGlyph: (cp) => !(cp >= 0x0600 && cp <= 0x06ff) && cp < 0x1f000,
    createDocument(options) {
      createdInfos.push({ ...options.info });
      const rec: RecordedDoc = {
        options: options as unknown as Record<string, unknown>,
        texts: [],
        textSizes: {},
        roots: [],
        pages: 1,
        rects: 0,
        strokes: 0,
        info: { ...options.info },
      };
      return makeRecordedDoc(rec);
    },
  };
  return { runtime, createdInfos };
}

function collectTags(node: RecordedStruct): string[] {
  return [node.tag, ...node.children.flatMap(collectTags)];
}

function makeInvoice(overrides?: Partial<Invoice>): Invoice {
  const base: Invoice = {
    number: 'RR-2026-000124',
    kind: 'invoice',
    issuedAt: new Date('2026-12-28T07:32:00.000Z'),
    snapshot: {
      orderCode: 'RR-8F3K2Q',
      seller: {
        name: { en: 'Royal Racing (demo)', ja: 'Royal Racing（デモ）', vi: 'Royal Racing (demo)' },
        address: { en: '123 Demo Way', ja: '東京都架空区1-2-3', vi: '123 Đường Demo' },
        supportEmail: 'support@example.com',
      },
      buyer: { name: 'Alex Example', email: 'alex@example.com' },
      lines: [
        {
          kind: 'ticket',
          raceName: { en: 'Kentucky Derby', ja: 'ケンタッキーダービー', vi: 'Kentucky Derby' },
          venueName: { en: 'Churchill Downs', ja: 'チャーチルダウンズ競馬場', vi: 'Trường đua Churchill Downs' },
          standName: { en: 'Main Grandstand', ja: 'メインスタンド', vi: 'Khán đài Chính' },
          raceDate: '2027-05-01',
          seatLabels: ['E8'],
          unitMinor: 3300,
          quantity: 1,
          totalMinor: 3300,
        },
      ],
      totals: { netMinor: 3000, taxMinor: 300, taxRateBps: 1000, totalMinor: 3300, currency: 'JPY' },
      payment: {
        gateway: 'simulator',
        methodLabel: { en: 'Test card', ja: 'テストカード', vi: 'Thẻ thử' },
        cardLast4: '4242',
        transactionRef: 'pi_demo_7Hq2',
        paidAt: '2026-12-28T07:32:00.000Z',
        status: 'paid',
      },
      refundPolicy: { fullBeforeHours: 168, partialBeforeHours: 48, partialBps: 5000 },
    },
  };
  return { ...base, ...overrides };
}

function decodeDoc(bytes: Uint8Array): RecordedDoc {
  return JSON.parse(Buffer.from(bytes).toString('utf8')) as RecordedDoc;
}

describe('renderInvoicePdf content and localization', () => {
  it.each(['en', 'ja', 'vi'] as const)('includes every required section in %s', async (locale) => {
    const { runtime } = createRecordingRuntime();
    const doc = decodeDoc(await renderInvoicePdf(makeInvoice(), locale, { verifyBaseUrl: BASE_URL, verifySecret: VERIFY_SECRET, runtime }));
    const text = doc.texts.join('\n');
    for (const expected of ['Royal Racing', 'RR-2026-000124', 'RR-8F3K2Q', 'Alex Example', 'alex@example.com', 'E8', '4242', 'pi_demo_7Hq2', '¥3,300', INVOICE_LABELS[locale].demoNotice]) {
      expect(text).toContain(expected);
    }
  });

  it('keeps identical amounts and no cross-language leakage across locales', async () => {
    const { runtime } = createRecordingRuntime();
    const locales: Locale[] = ['en', 'ja', 'vi'];
    const docs = await Promise.all(locales.map(async (l) => decodeDoc(await renderInvoicePdf(makeInvoice(), l, { verifyBaseUrl: BASE_URL, verifySecret: VERIFY_SECRET, runtime }))));
    const amounts = docs.map((d) => d.texts.join(' ').match(/¥[\d,]+/g));
    expect(amounts[0]).toEqual(amounts[1]);
    expect(amounts[1]).toEqual(amounts[2]);
    expect(docs[0]!.texts.join(' ')).not.toMatch(/[ぁ-んァ-ン一-龯]/);
    expect(docs[2]!.texts.join(' ')).not.toMatch(/[ぁ-んァ-ン一-龯]/);
    expect(docs[1]!.texts.join(' ')).not.toContain('Khán đài');
  });

  it('is byte-identical for identical inputs and renders negative adjustments', async () => {
    const { runtime } = createRecordingRuntime();
    const inv = makeInvoice();
    const opts = { verifyBaseUrl: BASE_URL, verifySecret: VERIFY_SECRET, runtime };
    expect(Buffer.from(await renderInvoicePdf(inv, 'en', opts)).equals(Buffer.from(await renderInvoicePdf(inv, 'en', opts)))).toBe(true);
    const line = inv.snapshot.lines[0];
    if (!line || line.kind !== 'ticket') throw new Error('Expected ticket line');
    const adj = makeInvoice({
      number: 'RR-2026-000125',
      kind: 'adjustment',
      originalNumber: 'RR-2026-000124',
      snapshot: {
        ...inv.snapshot,
        originalInvoiceNumber: 'RR-2026-000124',
        lines: [{ ...line, unitMinor: -1650, totalMinor: -1650 }],
        totals: { netMinor: -1500, taxMinor: -150, taxRateBps: 1000, totalMinor: -1650, currency: 'JPY' },
        payment: { ...inv.snapshot.payment, status: 'partially_refunded' },
      },
    });
    const adjText = decodeDoc(await renderInvoicePdf(adj, 'en', opts)).texts.join('\n');
    expect(adjText).toContain('RR-2026-000124');
    expect(adjText).toContain('-¥1,650');
  });
});

describe('renderInvoicePdf resilience and accessibility', () => {
  it.each([
    ['株式会社🐎', '株式会社□'],
    ['شركة', '□□□□'],
    ['x'.repeat(200), 'xxxxxx'],
    ['<script>', '<script>'],
  ])('handles untrusted company name %s safely', async (companyName, expected) => {
    const { runtime } = createRecordingRuntime();
    const inv = makeInvoice();
    inv.snapshot.buyer.billing = { companyName };
    const doc = decodeDoc(await renderInvoicePdf(inv, 'ja', { verifyBaseUrl: BASE_URL, verifySecret: VERIFY_SECRET, runtime }));
    expect(doc.texts.join('')).toContain(expected);
  });

  it('emits a connected tagged structure tree, Date metadata, and Figure alt text', async () => {
    const { runtime, createdInfos } = createRecordingRuntime();
    const inv = makeInvoice();
    const doc = decodeDoc(await renderInvoicePdf(inv, 'ja', { verifyBaseUrl: BASE_URL, verifySecret: VERIFY_SECRET, runtime }));
    expect(doc.options.tagged).toBe(true);
    expect(doc.options.lang).toBe('ja-JP');
    expect(doc.options.displayTitle).toBe(true);
    expect(createdInfos[0]?.CreationDate).toBeInstanceOf(Date);
    expect((createdInfos[0]?.CreationDate as Date).toISOString()).toBe(inv.issuedAt.toISOString());
    expect(createdInfos[0]?.ModDate).toBeInstanceOf(Date);
    expect(doc.roots).toHaveLength(1);
    const tags = collectTags(doc.roots[0]!);
    for (const tag of ['Document', 'Sect', 'H1', 'H2', 'P', 'Table', 'THead', 'TBody', 'TR', 'TH', 'TD', 'Figure']) {
      expect(tags).toContain(tag);
    }
    expect(doc.rects).toBeGreaterThan(20);
  });

  it('skips emitting an empty Table struct on summary-only overflow pages', async () => {
    const { runtime } = createRecordingRuntime();
    const inv = makeInvoice();
    const line = inv.snapshot.lines[0];
    if (!line || line.kind !== 'ticket') throw new Error('Expected ticket line');
    inv.snapshot.lines = Array.from({ length: 8 }, (_, i) => ({
      ...line,
      seatLabels: [`A${i + 1}`],
    }));
    inv.snapshot.totals = { netMinor: 24000, taxMinor: 2400, taxRateBps: 1000, totalMinor: 26400, currency: 'JPY' };
    const doc = decodeDoc(await renderInvoicePdf(inv, 'en', { verifyBaseUrl: BASE_URL, verifySecret: VERIFY_SECRET, runtime }));
    expect(doc.pages).toBe(2);
    const tableCount = collectTags(doc.roots[0]!).filter((t) => t === 'Table').length;
    expect(tableCount).toBe(1);
  });

  it('resets taxLabel font size to 9 even after a huge subtotal shrinks', async () => {
    const { runtime } = createRecordingRuntime();
    const inv = makeInvoice();
    const line = inv.snapshot.lines[0];
    if (!line || line.kind !== 'ticket') throw new Error('Expected ticket line');
    const huge = 1_234_567_890_123;
    inv.snapshot.lines = [{ ...line, unitMinor: huge, quantity: 1, totalMinor: huge }];
    inv.snapshot.totals = { netMinor: 1_122_334_445_567, taxMinor: 112_233_444_556, taxRateBps: 1000, totalMinor: huge, currency: 'USD' };
    const doc = decodeDoc(await renderInvoicePdf(inv, 'en', { verifyBaseUrl: BASE_URL, verifySecret: VERIFY_SECRET, runtime }));
    expect(doc.textSizes['Tax 10% (included)']).toBe(9);
  });
});
