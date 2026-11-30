import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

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
      const pageText = tc.items
        .map((it) => ('str' in it ? it.str : ''))
        .join(' ');
      chunks.push(pageText);
    }
    return chunks.join('\n');
  } catch {
    return '';
  }
}
