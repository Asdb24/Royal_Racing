import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

/** The words a reader sees. The raw bytes are compressed, so searching those finds nothing. */
export async function extractPdfText(bytes: Buffer): Promise<string> {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 });
  const doc = await task.promise;
  try {
    const parts: string[] = [];
    for (let number = 1; number <= doc.numPages; number += 1) {
      const content = await (await doc.getPage(number)).getTextContent();
      for (const item of content.items) if ('str' in item) parts.push(item.str);
    }
    return parts.join(' ');
  } finally {
    await task.destroy();
  }
}
