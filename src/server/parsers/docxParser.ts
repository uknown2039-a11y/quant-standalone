import mammoth from 'mammoth';
import {
  extractBlocksFromHtml,
  organizeBlocksIntoChapters,
  type ParsedDocument,
} from './textSegmenter.ts';

export async function parseDocxFile(buffer: Buffer, fallbackTitle: string): Promise<ParsedDocument> {
  const result = await mammoth.convertToHtml({ buffer });
  const blocks = extractBlocksFromHtml(result.value);
  if (blocks.length === 0) {
    throw new Error('No readable text found inside this DOCX document.');
  }
  const chapters = organizeBlocksIntoChapters(blocks, fallbackTitle);
  return {
    title: fallbackTitle,
    author: 'Unknown Author',
    usedOcr: false,
    chapters,
  };
}
