import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { trimLineEnds } from './htmlText';

let workerInitialized = false;

function ensureWorker() {
  if (!workerInitialized) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    workerInitialized = true;
  }
}

export async function extractTextFromPdfBytes(uint8Array: Uint8Array): Promise<string> {
  if (!uint8Array || !uint8Array.length) return '';
  try {
    ensureWorker();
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
