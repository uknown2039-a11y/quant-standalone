import path from 'path';
import JSZip from 'jszip';
import { XMLParser } from 'fast-xml-parser';
import {
  extractBlocksFromHtml,
  organizeBlocksIntoChapters,
  type ParsedChapter,
  type ParsedDocument,
} from './textSegmenter.ts';

function toArray<T>(val: T | T[] | undefined | null): T[] {
  if (!val) return [];
  return Array.isArray(val) ? val : [val];
}

function resolveZipPath(baseFile: string, href: string): string {
  const cleanHref = decodeURIComponent(href.split('#')[0]);
  const baseDir = path.posix.dirname(baseFile);
  return path.posix.normalize(path.posix.join(baseDir, cleanHref)).replace(/^\/+/, '');
}

function extractTextValue(node: unknown): string {
  if (typeof node === 'string') return node.trim();
  if (typeof node === 'number') return String(node);
  if (node && typeof node === 'object') {
    const rec = node as Record<string, unknown>;
    if (typeof rec['#text'] === 'string') return rec['#text'].trim();
  }
  return '';
}

function parseNcxToc(ncxXml: string, ncxPath: string): Map<string, string> {
  const map = new Map<string, string>();
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });
  try {
    const parsed = parser.parse(ncxXml);
    const navPoints = toArray(parsed?.ncx?.navMap?.navPoint);
    const visit = (points: unknown[]) => {
      for (const pt of points) {
        if (!pt || typeof pt !== 'object') continue;
        const p = pt as Record<string, unknown>;
        const label = extractTextValue((p.navLabel as Record<string, unknown> | undefined)?.text);
        const src = (p.content as Record<string, unknown> | undefined)?.['@_src'];
        if (label && typeof src === 'string') {
          const resolved = resolveZipPath(ncxPath, src);
          if (!map.has(resolved)) map.set(resolved, label);
        }
        if (p.navPoint) visit(toArray(p.navPoint));
      }
    };
    visit(navPoints);
  } catch {
    // ignore malformed TOC
  }
  return map;
}

function parseNavToc(navHtml: string, navPath: string): Map<string, string> {
  const map = new Map<string, string>();
  const tocMatch = navHtml.match(/<nav\b[^>]*epub:type=["']toc["'][^>]*>([\s\S]*?)<\/nav>/i) ??
    navHtml.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/i);
  const scope = tocMatch ? tocMatch[1] : navHtml;
  const linkRegex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(scope)) !== null) {
    const resolved = resolveZipPath(navPath, match[1]);
    const label = match[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (label && !map.has(resolved)) {
      map.set(resolved, label);
    }
  }
  return map;
}

export async function parseEpubFile(buffer: Buffer, fallbackTitle: string): Promise<ParsedDocument> {
  const zip = await JSZip.loadAsync(buffer);
  const xmlParser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });

  const containerEntry = zip.file('META-INF/container.xml');
  if (!containerEntry) {
    throw new Error('Invalid EPUB: missing META-INF/container.xml.');
  }
  const containerXml = await containerEntry.async('string');
  const containerObj = xmlParser.parse(containerXml);
  const rootfiles = toArray(containerObj?.container?.rootfiles?.rootfile);
  const opfPath = String((rootfiles[0] as Record<string, unknown>)?.['@_full-path'] || '');
  if (!opfPath || !zip.file(opfPath)) {
    throw new Error('Invalid EPUB: could not locate package OPF file.');
  }

  const opfXml = await zip.file(opfPath)!.async('string');
  const opfObj = xmlParser.parse(opfXml);
  const pkg = opfObj?.package ?? {};
  const metadata = pkg.metadata ?? {};

  const titleRaw = toArray(metadata['dc:title'])[0];
  const authorRaw = toArray(metadata['dc:creator'])[0];
  const title = extractTextValue(titleRaw) || fallbackTitle;
  const author = extractTextValue(authorRaw) || 'Unknown Author';

  const manifestItems = toArray(pkg.manifest?.item) as Array<Record<string, unknown>>;
  const manifestById = new Map<string, Record<string, unknown>>();
  for (const item of manifestItems) {
    if (item['@_id']) manifestById.set(String(item['@_id']), item);
  }

  // Extract embedded cover if present
  let cover: ParsedDocument['cover'];
  const coverMeta = toArray(metadata.meta).find(
    (m) => (m as Record<string, unknown>)?.['@_name'] === 'cover',
  ) as Record<string, unknown> | undefined;
  let coverItem = coverMeta?.['@_content'] ? manifestById.get(String(coverMeta['@_content'])) : undefined;
  if (!coverItem) {
    coverItem = manifestItems.find((i) =>
      String(i['@_properties'] || '').split(/\s+/).includes('cover-image'),
    );
  }
  if (!coverItem) {
    coverItem = manifestItems.find(
      (i) =>
        String(i['@_media-type'] || '').startsWith('image/') &&
        /cover/i.test(String(i['@_id'] || '') + String(i['@_href'] || '')),
    );
  }
  if (coverItem && coverItem['@_href']) {
    const coverPath = resolveZipPath(opfPath, String(coverItem['@_href']));
    const coverFile = zip.file(coverPath);
    if (coverFile) {
      const coverBuf = await coverFile.async('nodebuffer');
      const mimeType = String(coverItem['@_media-type'] || 'image/jpeg');
      const ext = mimeType.includes('png') ? 'png' : mimeType.includes('webp') ? 'webp' : 'jpg';
      if (coverBuf.length > 0 && coverBuf.length < 8 * 1024 * 1024) {
        cover = { buffer: coverBuf, ext, mimeType };
      }
    }
  }

  // Build TOC map from EPUB 3 nav or EPUB 2 NCX
  const tocMap = new Map<string, string>();
  const navItem = manifestItems.find((i) =>
    String(i['@_properties'] || '').split(/\s+/).includes('nav'),
  );
  if (navItem && navItem['@_href']) {
    const navPath = resolveZipPath(opfPath, String(navItem['@_href']));
    const navFile = zip.file(navPath);
    if (navFile) {
      const navHtml = await navFile.async('string');
      for (const [k, v] of parseNavToc(navHtml, navPath)) tocMap.set(k, v);
    }
  }
  if (tocMap.size === 0) {
    const ncxId = String(pkg.spine?.['@_toc'] || '');
    const ncxItem =
      (ncxId && manifestById.get(ncxId)) ||
      manifestItems.find((i) => i['@_media-type'] === 'application/x-dtbncx+xml');
    if (ncxItem && ncxItem['@_href']) {
      const ncxPath = resolveZipPath(opfPath, String(ncxItem['@_href']));
      const ncxFile = zip.file(ncxPath);
      if (ncxFile) {
        const ncxXml = await ncxFile.async('string');
        for (const [k, v] of parseNcxToc(ncxXml, ncxPath)) tocMap.set(k, v);
      }
    }
  }

  // Extract spine chapters in reading order
  const spineItems = toArray(pkg.spine?.itemref) as Array<Record<string, unknown>>;
  const chapters: ParsedChapter[] = [];

  for (const ref of spineItems) {
    const item = manifestById.get(String(ref['@_idref'] || ''));
    if (!item || !item['@_href']) continue;
    const itemPath = resolveZipPath(opfPath, String(item['@_href']));
    const file = zip.file(itemPath);
    if (!file) continue;
    const html = await file.async('string');
    const blocks = extractBlocksFromHtml(html);
    if (blocks.length === 0) continue;
    // Skip tiny nav/cover-only entries
    const totalChars = blocks.reduce((acc, b) => acc + b.text.length, 0);
    if (totalChars < 20) continue;

    const tocTitle = tocMap.get(itemPath);
    const firstHeading = blocks.find((b) => b.kind === 'heading')?.text;
    const chapterTitle = (tocTitle || firstHeading || `Chapter ${chapters.length + 1}`).slice(0, 120);
    chapters.push({ title: chapterTitle, blocks });
  }

  if (chapters.length === 0) {
    throw new Error('Could not extract readable text from this EPUB file.');
  }

  // If spine only had 1 combined HTML file, run automatic heading detection on it
  const finalChapters =
    chapters.length === 1
      ? organizeBlocksIntoChapters(chapters[0].blocks, title)
      : chapters;

  return {
    title,
    author,
    usedOcr: false,
    cover,
    chapters: finalChapters,
  };
}
