export type MarkdownInlineToken =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'bold'; children: MarkdownInlineToken[] }
  | { kind: 'italic'; children: MarkdownInlineToken[] }
  | { kind: 'strike'; children: MarkdownInlineToken[] }
  | { kind: 'link'; label: string; href: string };

export type MarkdownBlock =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; inlines: MarkdownInlineToken[] }
  | { kind: 'paragraph'; inlines: MarkdownInlineToken[] }
  | { kind: 'blockquote'; blocks: MarkdownBlock[] }
  | { kind: 'code'; lang?: string; code: string }
  | { kind: 'hr' }
  | { kind: 'list'; ordered: boolean; items: Array<{ checked?: boolean; inlines: MarkdownInlineToken[] }> };

const MAX_INLINE_DEPTH = 3;

export function parseInlineMarkdown(text: string, depth = 0): MarkdownInlineToken[] {
  if (!text) return [];
  if (depth >= MAX_INLINE_DEPTH) return [{ kind: 'text', text }];

  const tokens: MarkdownInlineToken[] = [];
  let plainStart = 0;
  let i = 0;

  let noBacktick = false;
  let noDoubleStar = false;
  let noDoubleUnder = false;
  let noStrike = false;
  let noStar = false;
  let noUnder = false;
  let noLink = false;
  let nextLinkSep = -1;
  let nextLinkStart = -1;

  const flushPlain = (end: number) => {
    if (end > plainStart) {
      const slice = text.slice(plainStart, end);
      const prev = tokens[tokens.length - 1];
      if (prev && prev.kind === 'text') prev.text += slice;
      else tokens.push({ kind: 'text', text: slice });
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // Inline code: `...`
    if (ch === '`' && !noBacktick) {
      const close = text.indexOf('`', i + 1);
      if (close > i + 1) {
        flushPlain(i);
        tokens.push({ kind: 'code', text: text.slice(i + 1, close) });
        i = close + 1;
        plainStart = i;
        continue;
      }
      if (close === -1) noBacktick = true;
    }

    // Link: [label](url)
    if (ch === '[' && !noLink) {
      if (nextLinkSep <= i) {
        nextLinkSep = text.indexOf('](', i + 1);
        if (nextLinkSep === -1) {
          noLink = true;
        } else {
          nextLinkStart = text.lastIndexOf('[', nextLinkSep - 1);
        }
      }
      if (!noLink && i === nextLinkStart) {
        const closeParen = text.indexOf(')', nextLinkSep + 2);
        if (closeParen === -1) {
          noLink = true;
        } else {
          const label = text.slice(i + 1, nextLinkSep);
          const href = text.slice(nextLinkSep + 2, closeParen).trim();
          if (label.length > 0 && !label.includes('\n') && !href.includes('\n') && href.length > 0) {
            flushPlain(i);
            tokens.push({ kind: 'link', label, href });
            i = closeParen + 1;
            plainStart = i;
            continue;
          }
        }
      }
    }

    // Bold: **...** or __...__
    if (ch === '*' && text[i + 1] === '*' && !noDoubleStar) {
      const close = text.indexOf('**', i + 2);
      if (close === -1) {
        noDoubleStar = true;
      } else if (close > i + 2 && text[i + 2] !== ' ' && text[close - 1] !== ' ') {
        flushPlain(i);
        tokens.push({ kind: 'bold', children: parseInlineMarkdown(text.slice(i + 2, close), depth + 1) });
        i = close + 2;
        plainStart = i;
        continue;
      }
    }

    if (ch === '_' && text[i + 1] === '_' && !noDoubleUnder) {
      const close = text.indexOf('__', i + 2);
      if (close === -1) {
        noDoubleUnder = true;
      } else if (close > i + 2 && text[i + 2] !== ' ' && text[close - 1] !== ' ') {
        flushPlain(i);
        tokens.push({ kind: 'bold', children: parseInlineMarkdown(text.slice(i + 2, close), depth + 1) });
        i = close + 2;
        plainStart = i;
        continue;
      }
    }

    // Strikethrough: ~~...~~
    if (ch === '~' && text[i + 1] === '~' && !noStrike) {
      const close = text.indexOf('~~', i + 2);
      if (close === -1) {
        noStrike = true;
      } else if (close > i + 2) {
        flushPlain(i);
        tokens.push({ kind: 'strike', children: parseInlineMarkdown(text.slice(i + 2, close), depth + 1) });
        i = close + 2;
        plainStart = i;
        continue;
      }
    }

    // Italic: *...*
    if (ch === '*' && text[i + 1] !== '*' && !noStar) {
      let searchFrom = i + 1;
      let close = -1;
      while (searchFrom < text.length) {
        const candidate = text.indexOf('*', searchFrom);
        if (candidate === -1) {
          noStar = true;
          break;
        }
        if (text[candidate + 1] === '*') {
          searchFrom = candidate + 2;
          continue;
        }
        if (candidate > i + 1 && text[i + 1] !== ' ' && text[candidate - 1] !== ' ') {
          close = candidate;
        }
        break;
      }
      if (close !== -1) {
        flushPlain(i);
        tokens.push({ kind: 'italic', children: parseInlineMarkdown(text.slice(i + 1, close), depth + 1) });
        i = close + 1;
        plainStart = i;
        continue;
      }
    }

    // Italic: _..._ (only at non-alphanumeric boundaries so snake_case stays literal)
    if (ch === '_' && text[i + 1] !== '_' && !noUnder) {
      const prevChar = i > 0 ? text[i - 1] : '';
      if (!/[A-Za-z0-9]/.test(prevChar ?? '')) {
        let searchFrom = i + 1;
        let close = -1;
        while (searchFrom < text.length) {
          const candidate = text.indexOf('_', searchFrom);
          if (candidate === -1) {
            noUnder = true;
            break;
          }
          if (text[candidate + 1] === '_') {
            searchFrom = candidate + 2;
            continue;
          }
          const nextChar = candidate + 1 < text.length ? text[candidate + 1] : '';
          if (
            candidate > i + 1 &&
            text[i + 1] !== ' ' &&
            text[candidate - 1] !== ' ' &&
            !/[A-Za-z0-9]/.test(nextChar ?? '')
          ) {
            close = candidate;
          }
          break;
        }
        if (close !== -1) {
          flushPlain(i);
          tokens.push({ kind: 'italic', children: parseInlineMarkdown(text.slice(i + 1, close), depth + 1) });
          i = close + 1;
          plainStart = i;
          continue;
        }
      }
    }

    i += 1;
  }

  flushPlain(text.length);
  return tokens;
}

const HEADING_RE = /^[ \t]*(#{1,6})[ \t]+(.*)$/;
const HR_RE = /^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/;
const FENCE_RE = /^[ \t]*```([^\s`]*)[ \t]*$/;
const UL_RE = /^[ \t]*[-*][ \t]+(.*)$/;
const OL_RE = /^[ \t]*\d+\.[ \t]+(.*)$/;
const TASK_RE = /^\[( |x|X)\][ \t]+(.*)$/;
const QUOTE_RE = /^[ \t]*>[ \t]?(.*)$/;
const MAX_BLOCK_DEPTH = 6;

function stripHeadingTrailingHashes(raw: string): string {
  let end = raw.length;
  while (end > 0 && (raw[end - 1] === ' ' || raw[end - 1] === '\t')) end -= 1;
  let hashStart = end;
  while (hashStart > 0 && raw[hashStart - 1] === '#') hashStart -= 1;
  if (hashStart < end && (hashStart === 0 || raw[hashStart - 1] === ' ' || raw[hashStart - 1] === '\t')) {
    end = hashStart;
    while (end > 0 && (raw[end - 1] === ' ' || raw[end - 1] === '\t')) end -= 1;
  }
  return raw.slice(0, end);
}

export function parseMarkdownBlocks(md: string, depth = 0): MarkdownBlock[] {
  const normalized = md.replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];
  if (depth >= MAX_BLOCK_DEPTH) {
    return [{ kind: 'paragraph', inlines: parseInlineMarkdown(normalized.replace(/\n+/g, ' ')) }];
  }
  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = line.match(FENCE_RE);
    if (fenceMatch) {
      const lang = fenceMatch[1] || undefined;
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !FENCE_RE.test(lines[i] ?? '')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing fence
      blocks.push({ kind: 'code', ...(lang ? { lang } : {}), code: codeLines.join('\n') });
      continue;
    }

    // Heading
    const headingMatch = line.match(HEADING_RE);
    if (headingMatch) {
      const headingText = stripHeadingTrailingHashes(headingMatch[2] ?? '');
      if (headingText) {
        const level = Math.min(6, Math.max(1, (headingMatch[1] ?? '#').length)) as 1 | 2 | 3 | 4 | 5 | 6;
        blocks.push({ kind: 'heading', level, inlines: parseInlineMarkdown(headingText) });
      }
      i += 1;
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push({ kind: 'hr' });
      i += 1;
      continue;
    }

    // Blockquote
    if (QUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qm = (lines[i] ?? '').match(QUOTE_RE);
        if (!qm) break;
        quoteLines.push(qm[1] ?? '');
        i += 1;
      }
      blocks.push({ kind: 'blockquote', blocks: parseMarkdownBlocks(quoteLines.join('\n'), depth + 1) });
      continue;
    }

    // Unordered or task list
    if (UL_RE.test(line)) {
      const items: Array<{ checked?: boolean; inlines: MarkdownInlineToken[] }> = [];
      while (i < lines.length) {
        const lm = (lines[i] ?? '').match(UL_RE);
        if (!lm) break;
        const rawText = lm[1] ?? '';
        const tm = rawText.match(TASK_RE);
        if (tm) {
          items.push({
            checked: (tm[1] ?? '').toLowerCase() === 'x',
            inlines: parseInlineMarkdown(tm[2] ?? ''),
          });
        } else {
          items.push({ inlines: parseInlineMarkdown(rawText) });
        }
        i += 1;
      }
      blocks.push({ kind: 'list', ordered: false, items });
      continue;
    }

    // Ordered list
    if (OL_RE.test(line)) {
      const items: Array<{ checked?: boolean; inlines: MarkdownInlineToken[] }> = [];
      while (i < lines.length) {
        const lm = (lines[i] ?? '').match(OL_RE);
        if (!lm) break;
        items.push({ inlines: parseInlineMarkdown(lm[1] ?? '') });
        i += 1;
      }
      blocks.push({ kind: 'list', ordered: true, items });
      continue;
    }

    // Paragraph (consume until blank line or next block opener)
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i] ?? '';
      if (
        !cur.trim() ||
        FENCE_RE.test(cur) ||
        HEADING_RE.test(cur) ||
        HR_RE.test(cur) ||
        QUOTE_RE.test(cur) ||
        UL_RE.test(cur) ||
        OL_RE.test(cur)
      ) {
        break;
      }
      paraLines.push(cur.trim());
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push({ kind: 'paragraph', inlines: parseInlineMarkdown(paraLines.join(' ')) });
    } else {
      i += 1;
    }
  }

  return blocks;
}
