import { describe, expect, it } from 'vitest';
import { stripMarkdown } from './markdown';

describe('stripMarkdown', () => {
  it('strips bold, italic, headings, links, and list markers', () => {
    const input = `
# Project Overview
Here is **bold text** and *italic text*.
Check [our roadmap](https://linear.app/project) for updates.
- Item 1
* Item 2



End of notes.
`;
    const result = stripMarkdown(input);
    expect(result).toBe(
      'Project Overview\nHere is bold text and italic text.\nCheck our roadmap for updates.\n• Item 1\n• Item 2\n\nEnd of notes.',
    );
  });

  it('handles empty and whitespace strings', () => {
    expect(stripMarkdown('')).toBe('');
    expect(stripMarkdown('   \n\n  ')).toBe('');
  });

  it('runs in linear O(n) time on pathological unclosed bracket inputs', () => {
    const pathologicalBrackets = '['.repeat(50_000);
    const start = performance.now();
    const result = stripMarkdown(pathologicalBrackets);
    const durationMs = performance.now() - start;

    expect(result).toBe(pathologicalBrackets);
    // 50,000 chars should take well under 50ms; previously took ~2000ms+
    expect(durationMs).toBeLessThan(100);
  });

  it('runs in linear O(n) time on pathological unclosed paren inputs', () => {
    const pathologicalParens = '[label]('.repeat(10_000);
    const start = performance.now();
    const result = stripMarkdown(pathologicalParens);
    const durationMs = performance.now() - start;

    expect(result).toBe(pathologicalParens);
    expect(durationMs).toBeLessThan(100);
  });

  it('strips heading hashes only at line starts and preserves inline hashes and preceding blank lines', () => {
    const input = 'Intro\n\n  ## Section Title\nFix issue #123 in C# code (#urgent).\n###\nDone';
    expect(stripMarkdown(input)).toBe('Intro\n\nSection Title\nFix issue #123 in C# code (#urgent).\n\nDone');
  });

  it('runs in linear O(n) time on pathological star inputs', () => {
    const pathologicalStars = '*'.repeat(50_000);
    const start = performance.now();
    const result = stripMarkdown(pathologicalStars);
    const durationMs = performance.now() - start;

    expect(result).toBe(pathologicalStars);
    expect(durationMs).toBeLessThan(100);
  });
});

describe('parseMarkdownBlocks and parseInlineMarkdown (IT-294)', () => {
  it('parses headings, paragraphs, lists, task items, blockquotes, code blocks, and inline formatting', async () => {
    const { parseMarkdownBlocks } = await import('./markdownParser');
    const md = [
      '# Overview',
      '',
      'Run **valve** *check* ~~old~~ `280 bar` with [report](https://linear.app/test) and snake_case_id.',
      '',
      '> Quoted note',
      '',
      '- [x] Done step',
      '- [ ] Pending step',
      '',
      '1. First',
      '2. Second',
      '',
      '```ts',
      'const psi = 280;',
      '```',
    ].join('\n');

    const blocks = parseMarkdownBlocks(md);
    expect(blocks.map((b) => b.kind)).toEqual(['heading', 'paragraph', 'blockquote', 'list', 'list', 'code']);
    expect(blocks[0]).toMatchObject({ kind: 'heading', level: 1 });
    expect(blocks[3]).toMatchObject({
      kind: 'list',
      ordered: false,
      items: [{ checked: true }, { checked: false }],
    });
    expect(blocks[4]).toMatchObject({ kind: 'list', ordered: true });
    expect(blocks[5]).toMatchObject({ kind: 'code', lang: 'ts', code: 'const psi = 280;' });
  });

  it('runs in O(n) time on pathological repeated brackets, parens, stars, heading spaces, and deep blockquotes', async () => {
    const { parseInlineMarkdown, parseMarkdownBlocks } = await import('./markdownParser');
    const t0 = performance.now();
    parseInlineMarkdown('['.repeat(50_000));
    parseInlineMarkdown('['.repeat(50_000) + ']');
    parseInlineMarkdown('['.repeat(50_000) + ']()');
    parseInlineMarkdown('[label]('.repeat(10_000));
    parseInlineMarkdown('*'.repeat(50_000));
    const headingBlocks = parseMarkdownBlocks(`# a${' '.repeat(50_000)}b`);
    expect(headingBlocks).toHaveLength(1);
    expect(headingBlocks[0]).toMatchObject({ kind: 'heading', level: 1 });
    const quoteBlocks = parseMarkdownBlocks(`${'>'.repeat(10_000)} x`);
    expect(quoteBlocks.length).toBeGreaterThan(0);
    expect(parseMarkdownBlocks('# ###')).toEqual([]);
    expect(parseMarkdownBlocks('## ##\nNext line')).toEqual([
      { kind: 'paragraph', inlines: [{ kind: 'text', text: 'Next line' }] },
    ]);
    expect(parseInlineMarkdown('[WIP] **Important** see [docs](https://linear.app)')).toEqual([
      { kind: 'text', text: '[WIP] ' },
      { kind: 'bold', children: [{ kind: 'text', text: 'Important' }] },
      { kind: 'text', text: ' see ' },
      { kind: 'link', label: 'docs', href: 'https://linear.app' },
    ]);
    expect(performance.now() - t0).toBeLessThan(200);
  });
});
