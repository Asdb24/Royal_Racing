import { ROYAL_RACING_MONO_LOGO } from './logo-path';
import type { PdfKitDoc, PdfKitStruct } from './pdfkit-runtime';
import { encodeQrMatrix } from './qr-matrix';
import { INVOICE_PALETTE } from './text-wrap';

const QR_QUIET_MODULES = 4;

export function addTextStruct(
  doc: PdfKitDoc,
  parent: PdfKitStruct,
  tag: string,
  draw: () => void,
  options?: { scope?: string },
): void {
  const node = options ? doc.struct(tag, options, draw) : doc.struct(tag, draw);
  parent.add(node);
}

export function fitRightText(
  doc: PdfKitDoc,
  text: string,
  font: string,
  baseSize: number,
  x: number,
  y: number,
  width: number,
): void {
  let size = baseSize;
  doc.fillColor(INVOICE_PALETTE.ink).font(font).fontSize(size);
  while (size > 6.5 && doc.widthOfString(text) > width) {
    size -= 0.5;
    doc.fontSize(size);
  }
  const yOffset = (baseSize - size) * 0.45;
  doc.text(text, x, y + yOffset, { width, align: 'right', lineBreak: false });
}

export function fitLeftText(
  doc: PdfKitDoc,
  text: string,
  font: string,
  baseSize: number,
  x: number,
  y: number,
  width: number,
): void {
  let size = baseSize;
  doc.fillColor(INVOICE_PALETTE.ink).font(font).fontSize(size);
  while (size > 6.5 && doc.widthOfString(text) > width) {
    size -= 0.5;
    doc.fontSize(size);
  }
  const yOffset = (baseSize - size) * 0.45;
  doc.text(text, x, y + yOffset, { width, lineBreak: false });
}

export function drawMonoLogo(doc: PdfKitDoc, x: number, y: number, height: number): void {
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
  doc: PdfKitDoc,
  url: string,
  x: number,
  y: number,
  boxSize: number,
): void {
  const matrix = encodeQrMatrix(url);
  const cell = boxSize / (matrix.size + QR_QUIET_MODULES * 2);
  doc.fillColor(INVOICE_PALETTE.surface).rect(x, y, boxSize, boxSize).fill();
  doc.strokeColor(INVOICE_PALETTE.rule).lineWidth(0.75).rect(x, y, boxSize, boxSize).stroke();
  doc.fillColor(INVOICE_PALETTE.ink);
  for (let r = 0; r < matrix.size; r += 1) {
    for (let c = 0; c < matrix.size; c += 1) {
      if (matrix.get(r, c)) {
        const px = x + (c + QR_QUIET_MODULES) * cell;
        const py = y + (r + QR_QUIET_MODULES) * cell;
        doc.rect(px, py, cell + 0.05, cell + 0.05).fill();
      }
    }
  }
}
