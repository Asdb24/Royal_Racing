import QRCode from 'qrcode';
import { ROYAL_RACING_MONO_LOGO } from './logo-path';
import type { InvoiceStructOptions } from './pdfkit-runtime';
import { INVOICE_PALETTE } from './text-wrap';

const QR_QUIET_MODULES = 4;
const MIN_FONT_SIZE = 9;

export function addTextStruct(
  doc: PDFKit.PDFDocument,
  parent: PDFKit.PDFStructureElement,
  tag: string,
  draw: () => void,
  options?: InvoiceStructOptions,
): void {
  const node = doc.struct(tag, (options ?? {}) as PDFKit.Mixins.StructureElementOptions, draw);
  parent.add(node);
}

export function fitRightText(
  doc: PDFKit.PDFDocument,
  text: string,
  font: string,
  baseSize: number,
  x: number,
  y: number,
  width: number,
  color: string = INVOICE_PALETTE.ink,
): void {
  let size = baseSize;
  doc.fillColor(color).font(font).fontSize(size);
  let measured = doc.widthOfString(text);
  while (size > MIN_FONT_SIZE && measured > width) {
    size = Math.max(MIN_FONT_SIZE, size - 0.5);
    doc.fontSize(size);
    measured = doc.widthOfString(text);
  }
  const yOffset = (baseSize - size) * 0.45;
  const drawX = x + width - measured;
  doc.text(text, drawX, y + yOffset, { lineBreak: false });
}

export function fitLeftText(
  doc: PDFKit.PDFDocument,
  text: string,
  font: string,
  baseSize: number,
  x: number,
  y: number,
  width: number,
  color: string = INVOICE_PALETTE.ink,
): void {
  let size = baseSize;
  doc.fillColor(color).font(font).fontSize(size);
  while (size > MIN_FONT_SIZE && doc.widthOfString(text) > width) {
    size = Math.max(MIN_FONT_SIZE, size - 0.5);
    doc.fontSize(size);
  }
  const yOffset = (baseSize - size) * 0.45;
  doc.text(text, x, y + yOffset, { lineBreak: false });
}

export function drawMonoLogo(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  height: number,
): void {
  const logo = ROYAL_RACING_MONO_LOGO;
  const scale = height / logo.viewBox.height;
  doc.save().translate(x, y).scale(scale);
  doc
    .strokeColor(INVOICE_PALETTE.ink)
    .lineWidth(logo.outerTrack.strokeWidth)
    .roundedRect(
      logo.outerTrack.x,
      logo.outerTrack.y,
      logo.outerTrack.width,
      logo.outerTrack.height,
      logo.outerTrack.rx,
    )
    .stroke();
  doc
    .lineWidth(logo.innerTrack.strokeWidth)
    .roundedRect(
      logo.innerTrack.x,
      logo.innerTrack.y,
      logo.innerTrack.width,
      logo.innerTrack.height,
      logo.innerTrack.rx,
    )
    .stroke();
  doc
    .strokeColor(INVOICE_PALETTE.finish)
    .lineWidth(logo.finishPost.strokeWidth)
    .moveTo(logo.finishPost.x1, logo.finishPost.y1)
    .lineTo(logo.finishPost.x2, logo.finishPost.y2)
    .stroke();
  doc.restore();
}

export function drawQrCode(
  doc: PDFKit.PDFDocument,
  url: string,
  x: number,
  y: number,
  boxSize: number,
): void {
  const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const cell = boxSize / (size + QR_QUIET_MODULES * 2);
  doc.fillColor(INVOICE_PALETTE.surface).rect(x, y, boxSize, boxSize).fill();
  doc.strokeColor(INVOICE_PALETTE.rule).lineWidth(0.75).rect(x, y, boxSize, boxSize).stroke();
  doc.fillColor(INVOICE_PALETTE.ink);
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (qr.modules.get(r, c) !== 0) {
        const px = x + (c + QR_QUIET_MODULES) * cell;
        const py = y + (r + QR_QUIET_MODULES) * cell;
        doc.rect(px, py, cell + 0.05, cell + 0.05).fill();
      }
    }
  }
}
