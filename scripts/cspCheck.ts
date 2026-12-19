import { createHash } from 'node:crypto';

/**
 * Checks a page's Content-Security-Policy meta tag against the page itself: inline scripts must be
 * allowed by their SHA-256 hash, never by 'unsafe-inline'; with `hashedStyles`, inline <style>
 * blocks too. Used by the tests (source pages) and by the build (the pages actually shipped, after
 * Vite has rewritten them), so a policy can't silently block its own page.
 */
export function cspProblems(html: string, opts: { hashedStyles: boolean }): string[] {
  const policy = parseCsp(html);
  if (!policy) return ['no Content-Security-Policy meta tag'];
  const problems: string[] = [];
  const check = (directive: 'script-src' | 'style-src', tag: 'script' | 'style') => {
    const sources = policy.get(directive) || policy.get('default-src') || [];
    if (sources.includes("'unsafe-inline'")) problems.push(`${directive} allows 'unsafe-inline'`);
    for (const block of inlineBlocks(html, tag)) {
      const hash = sha256Source(block);
      if (!sources.includes(hash)) problems.push(`add ${hash} to ${directive}`);
    }
  };
  check('script-src', 'script');
  if (opts.hashedStyles) check('style-src', 'style');
  return problems;
}

export function parseCsp(html: string): Map<string, string[]> | null {
  const content = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  if (!content) return null;
  const out = new Map<string, string[]>();
  for (const part of content[1].split(';')) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name) out.set(name, sources);
  }
  return out;
}

/** Text of each inline <script> (no src) or <style> element; HTML comments are ignored. */
export function inlineBlocks(html: string, tag: 'script' | 'style'): string[] {
  const page = html.replace(/<!--[\s\S]*?-->/g, '');
  const re = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, 'g');
  return [...page.matchAll(re)].filter((m) => !/\ssrc=/.test(m[1])).map((m) => m[2]);
}

export function sha256Source(text: string): string {
  return `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}
