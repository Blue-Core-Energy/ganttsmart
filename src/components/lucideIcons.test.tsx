// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeFilters, makeProject } from '@/test/factories';
import ColumnPicker from './ColumnPicker';
import DaysOffDialog from './DaysOffDialog';
import FeedbackDialog from './FeedbackDialog';
import FilterBar from './FilterBar';
import FolderBreadcrumb from './FolderBreadcrumb';
import Header from './Header';
import { PanelCloseButton } from './SlideOverShell';
import ThemeToggle from './ThemeToggle';
import ToastContainer from './Toast';
import { toastError } from './toastStore';

const prodSources = import.meta.glob<string>(
  ['../*.ts', '../*.tsx', '../**/*.ts', '../**/*.tsx', '!../**/*.test.*', '!../test/**'],
  {
    query: '?raw',
    import: 'default',
    eager: true,
  },
);

function getJsxAttribute(attrs: ts.JsxAttributes, name: string): ts.JsxAttribute | undefined {
  for (const prop of attrs.properties) {
    if (ts.isJsxAttribute(prop) && ts.isIdentifier(prop.name) && prop.name.text === name) {
      return prop;
    }
  }
  return undefined;
}

function isValidAriaHiddenAttr(attr: ts.JsxAttribute | undefined): boolean {
  if (!attr) return false;
  if (attr.initializer === undefined) return true;
  if (ts.isStringLiteral(attr.initializer)) {
    return attr.initializer.text === 'true';
  }
  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression !== undefined) {
    return attr.initializer.expression.kind === ts.SyntaxKind.TrueKeyword;
  }
  return false;
}

function collectLucideViolations(file: string, code: string): { sites: number; violations: string[] } {
  const sourceFile = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const rel = file.replace(/^\.\.\//, 'src/');
  const violations: string[] = [];
  const lucideIdentifiers = new Set<string>();

  for (const stmt of sourceFile.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const mod = stmt.moduleSpecifier.text;
    if (mod !== 'lucide-react' && !mod.startsWith('lucide-react/')) continue;

    const { line } = sourceFile.getLineAndCharacterOfPosition(stmt.getStart(sourceFile));
    const importLoc = `${rel}:${String(line + 1)}`;

    if (mod !== 'lucide-react') {
      violations.push(`${importLoc} disallowed lucide-react subpath import "${mod}"`);
      continue;
    }

    const clause = stmt.importClause;
    if (!clause || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;

    if (clause.name) {
      violations.push(`${importLoc} disallowed default import "${clause.name.text}" from "lucide-react"`);
    }

    if (clause.namedBindings) {
      if (ts.isNamespaceImport(clause.namedBindings)) {
        violations.push(
          `${importLoc} disallowed namespace import "${clause.namedBindings.name.text}" from "lucide-react"`,
        );
      } else if (ts.isNamedImports(clause.namedBindings)) {
        for (const spec of clause.namedBindings.elements) {
          if (!spec.isTypeOnly) {
            lucideIdentifiers.add(spec.name.text);
          }
        }
      }
    }
  }

  if (lucideIdentifiers.size === 0) return { sites: 0, violations };

  let sites = 0;
  const visit = (node: ts.Node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (ts.isIdentifier(node.tagName) && lucideIdentifiers.has(node.tagName.text)) {
        sites += 1;
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        const loc = `${rel}:${String(line + 1)} <${node.tagName.text}>`;

        const strokeAttr = getJsxAttribute(node.attributes, 'strokeWidth');
        const hasUnifiedStroke =
          strokeAttr?.initializer !== undefined &&
          ts.isJsxExpression(strokeAttr.initializer) &&
          strokeAttr.initializer.expression !== undefined &&
          ts.isNumericLiteral(strokeAttr.initializer.expression) &&
          strokeAttr.initializer.expression.text === '1.5';
        if (!hasUnifiedStroke) {
          violations.push(`${loc} missing strokeWidth={1.5}`);
        }

        const sizeAttr = getJsxAttribute(node.attributes, 'size');
        if (!sizeAttr?.initializer) {
          violations.push(`${loc} missing explicit size`);
        }

        const ariaHiddenAttr = getJsxAttribute(node.attributes, 'aria-hidden');
        if (!isValidAriaHiddenAttr(ariaHiddenAttr)) {
          violations.push(`${loc} missing aria-hidden="true"`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return { sites, violations };
}

describe('lucide-react repo-wide icon guard', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      await Promise.resolve();
      root?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
    vi.unstubAllGlobals();
  });

  it('requires explicit strokeWidth={1.5}, size, and aria-hidden on every lucide-react JSX call site', () => {
    let totalSites = 0;
    const violations: string[] = [];

    for (const [file, code] of Object.entries(prodSources)) {
      const res = collectLucideViolations(file, code);
      totalSites += res.sites;
      violations.push(...res.violations);
    }

    expect(totalSites).toBeGreaterThanOrEqual(45);
    expect(violations).toEqual([]);
  });

  it('rejects aria-hidden="false", aria-hidden={false}, namespace imports, and subpath imports', () => {
    expect(
      collectLucideViolations(
        '../Fake.tsx',
        `import { X } from 'lucide-react';
         export const A = () => <X size={12} strokeWidth={1.5} aria-hidden="false" />;`,
      ).violations,
    ).toEqual(['src/Fake.tsx:2 <X> missing aria-hidden="true"']);

    expect(
      collectLucideViolations(
        '../Fake.tsx',
        `import { X } from 'lucide-react';
         export const A = () => <X size={12} strokeWidth={1.5} aria-hidden={false} />;`,
      ).violations,
    ).toEqual(['src/Fake.tsx:2 <X> missing aria-hidden="true"']);

    expect(
      collectLucideViolations(
        '../Fake.tsx',
        `import { X } from 'lucide-react';
         export const A = () => (
           <>
             <X size={12} strokeWidth={1.5} aria-hidden />
             <X size={12} strokeWidth={1.5} aria-hidden="true" />
             <X size={12} strokeWidth={1.5} aria-hidden={true} />
           </>
         );`,
      ).violations,
    ).toEqual([]);

    expect(
      collectLucideViolations(
        '../Fake.tsx',
        `import * as Icons from 'lucide-react';
         export const A = () => <Icons.X size={12} />;`,
      ).violations,
    ).toEqual(['src/Fake.tsx:1 disallowed namespace import "Icons" from "lucide-react"']);

    expect(
      collectLucideViolations(
        '../Fake.tsx',
        `import X from 'lucide-react/icons/x';
         export const A = () => <X size={12} />;`,
      ).violations,
    ).toEqual(['src/Fake.tsx:1 disallowed lucide-react subpath import "lucide-react/icons/x"']);
  });

  it('renders lucide SVGs across UI components with stroke-width="1.5", aria-hidden="true", and explicit size', async () => {
    const project = makeProject({ id: 'p-1', name: 'Alpha' });
    const filters = { ...makeFilters(), search: 'query', assignee: 'Alice', showCompleted: false };

    await act(async () => {
      await Promise.resolve();
      root?.render(
        <>
          <ThemeToggle theme="dark" onThemeChange={vi.fn()} />
          <ColumnPicker open={false} onOpenChange={vi.fn()} visible={['task', 'due']} onChange={vi.fn()} />
          <FilterBar
            filters={filters}
            onFiltersChange={vi.fn()}
            externalCount={2}
            showExternal={true}
            onShowExternalChange={vi.fn()}
            allowExternalEdits={true}
            onAllowExternalEditsChange={vi.fn()}
            statusColumnHidden={true}
          />
          <FolderBreadcrumb
            activeScope={{ kind: 'project', id: project.id }}
            initiatives={[]}
            projects={[project]}
            onSelectScope={vi.fn()}
          />
          <Header
            projectName="Alpha"
            loading={false}
            lastSynced="12:00"
            onRefresh={vi.fn()}
            onDisconnectLinear={vi.fn()}
            onSignOut={vi.fn()}
            theme="dark"
            onThemeChange={vi.fn()}
            activeScope={{ kind: 'project', id: project.id }}
            initiatives={[]}
            projectNodes={[project]}
            onSelectScope={vi.fn()}
            userName="Alice"
          />
          <PanelCloseButton onClose={vi.fn()} />
          <DaysOffDialog
            entries={[
              { id: 'd-1', label: 'Holiday', startDate: '2026-05-01', endDate: '2026-05-01', assigneeName: null },
            ]}
            assignees={['Alice']}
            loaded={true}
            onAdd={vi.fn(async () => {})}
            onRemove={vi.fn()}
            onClose={vi.fn()}
          />
          <FeedbackDialog initialType="feature" projectName="Alpha" onClose={vi.fn()} />
          <ToastContainer />
        </>,
      );
    });

    await act(async () => {
      toastError('Sample error');
      await Promise.resolve();
    });

    const lucideSvgs = Array.from(document.body.querySelectorAll('svg.lucide'));
    expect(lucideSvgs.length).toBeGreaterThanOrEqual(15);

    for (const svg of lucideSvgs) {
      expect(svg.getAttribute('stroke-width')).toBe('1.5');
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      const w = Number(svg.getAttribute('width'));
      const h = Number(svg.getAttribute('height'));
      expect(w).toBeGreaterThan(0);
      expect(h).toBe(w);
    }
  });
});
