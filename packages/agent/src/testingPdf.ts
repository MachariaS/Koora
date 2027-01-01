// For test files only: what a PDF made by reportPdf.ts holds. Import it as
// '@koora/agent/testing-pdf'.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';

/** The words on its pages, one drawn piece per line, and how many pictures are drawn on them. */
export async function readPdf(bytes: Uint8Array): Promise<{ text: string; pages: number; pictures: number }> {
  const doc = await PDFDocument.load(bytes);
  const words: string[] = [];
  let pictures = 0;
  for (const page of doc.getPages()) {
    pictures += page.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict)?.keys().length ?? 0;
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray().map((ref) => doc.context.lookup(ref)) : [contents];
    for (const stream of streams) {
      if (!(stream instanceof PDFRawStream)) continue;
      const code = Buffer.from(decodePDFRawStream(stream).decode()).toString('latin1');
      for (const [, hex] of code.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) words.push(new TextDecoder('windows-1252').decode(Buffer.from(hex!, 'hex')));
    }
  }
  return { text: words.join('\n'), pages: doc.getPageCount(), pictures };
}

/** A real 1 × 1 PNG. */
export const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
