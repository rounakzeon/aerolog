import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { trimLineEnds } from './htmlText';

// pdf.js is large, and most visits never read a PDF: it loads the first time one is read.
let pdfjsPromise: Promise<typeof import('pdfjs-dist')> | null = null;

function loadPdfJs(): Promise<typeof import('pdfjs-dist')> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
      return lib;
    });
    // a failed load (e.g. offline before it was cached) is tried again next time
    pdfjsPromise.catch(() => (pdfjsPromise = null));
  }
  return pdfjsPromise;
}

export async function extractTextFromPdfBytes(uint8Array: Uint8Array): Promise<string> {
  if (!uint8Array || !uint8Array.length) return '';
  try {
    const pdfjsLib = await loadPdfJs();
    const doc = await pdfjsLib.getDocument({
      data: uint8Array
    }).promise;
    const chunks: string[] = [];
    const maxPages = Math.min(doc.numPages || 0, 8);
    for (let p = 1; p <= maxPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      let pageText = '';
      for (const it of tc.items) {
        if (!('str' in it)) continue;
        const item = it as { str: string; hasEOL?: boolean };
        pageText += item.str;
        pageText += item.hasEOL ? '\n' : ' ';
      }
      chunks.push(trimLineEnds(pageText).trim());
    }
    return chunks.join('\n');
  } catch {
    return '';
  }
}
