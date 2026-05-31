import { extractText, getDocumentProxy } from "unpdf";

export interface ExtractedPage {
  page: number;
  text: string;
}

export async function extractPdfPages(bytes: Uint8Array): Promise<ExtractedPage[]> {
  const pdf = await getDocumentProxy(bytes);
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = Array.isArray(text) ? text : [text];
  return pages.map((t, i) => ({ page: i + 1, text: (t || "").trim() }));
}

export interface Chunk {
  index: number;
  page: number;
  content: string;
}

const CHUNK_SIZE = 1200;
const OVERLAP = 200;

export function chunkPages(pages: ExtractedPage[]): Chunk[] {
  const chunks: Chunk[] = [];
  let idx = 0;
  for (const { page, text } of pages) {
    if (!text) continue;
    // Normalise whitespace
    const clean = text.replace(/\s+/g, " ").trim();
    if (clean.length <= CHUNK_SIZE) {
      chunks.push({ index: idx++, page, content: clean });
      continue;
    }
    let start = 0;
    while (start < clean.length) {
      const end = Math.min(start + CHUNK_SIZE, clean.length);
      // Try to break on sentence boundary near the end
      let sliceEnd = end;
      if (end < clean.length) {
        const lastPeriod = clean.lastIndexOf(". ", end);
        if (lastPeriod > start + CHUNK_SIZE * 0.6) sliceEnd = lastPeriod + 1;
      }
      chunks.push({ index: idx++, page, content: clean.slice(start, sliceEnd).trim() });
      if (sliceEnd >= clean.length) break;
      start = Math.max(0, sliceEnd - OVERLAP);
    }
  }
  return chunks;
}