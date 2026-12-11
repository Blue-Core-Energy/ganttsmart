// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeInitiative, makeProject as buildProject } from '@/test/factories';
import type { ActiveScope, InitiativeNode, ProjectNode } from '@/types';
import FolderBreadcrumb from './FolderBreadcrumb';

const makeInit = (overrides: Partial<InitiativeNode> & { id: string; name: string }): InitiativeNode =>
  makeInitiative({ url: '', ownerId: 'u-1', ...overrides });

const makeProject = (overrides: Partial<ProjectNode> & { id: string; name: string }): ProjectNode =>
  buildProject({ url: '', targetDate: '2026-09-30', leadId: 'u-2', ...overrides });

describe('FolderBreadcrumb (happy-dom)', () => {
  let container: HTMLDivElement | null = null;
  let root: Root | null = null;

  afterEach(() => {
    if (root) {
      const currentRoot = root;
      act(() => {
        currentRoot.unmount();
      });
      root = null;
    }
    if (container) {
      container.remove();
      container = null;
    }
  });

  const baseInitiatives = [
    makeInit({ id: 'init-root', name: 'BC15 Gen 1' }),
    makeInit({ id: 'init-ops', name: 'Ops Software', parentInitiativeId: 'init-root' }),
    makeInit({ id: 'init-leaf-sub', name: 'Leaf Sub-initiative', parentInitiativeId: 'init-root' }),
    makeInit({ id: 'init-leaf-top', name: 'Leaf Top Initiative' }),
  ];
  const baseProjects = [
    makeProject({ id: 'proj-mvp', name: 'Ops MVP', initiativeIds: ['init-ops'] }),
    makeProject({ id: 'proj-core', name: 'Shared Core', initiativeIds: ['init-root'] }),
    makeProject({ id: 'proj-solo', name: 'Standalone Tool', initiativeIds: [] }),
  ];

  function renderBreadcrumb(
    activeScope: ActiveScope,
    onSelectScope = vi.fn(),
    initiativesList: InitiativeNode[] = baseInitiatives,
    projectsList: ProjectNode[] = baseProjects,
  ) {
    container = document.createElement('div');
    document.body.appendChild(container);
    const localRoot = createRoot(container);
    root = localRoot;
    act(() => {
      localRoot.render(
        <FolderBreadcrumb
          activeScope={activeScope}
          initiatives={initiativesList}
          projects={projectsList}
          onSelectScope={onSelectScope}
        />,
      );
    });
    return { onSelectScope };
  }

  function unmountBreadcrumb() {
    const currentRoot = root;
    act(() => {
      currentRoot?.unmount();
    });
    root = null;
    container?.remove();
    container = null;
  }

  it('shows Initiative root label (not Workspace) and lists only initiatives/sub-initiatives plus None', () => {
    const { onSelectScope } = renderBreadcrumb({ kind: 'workspace', id: '' });

    const nav = container?.querySelector('nav[aria-label="Workspace navigation"]');
    expect(nav?.textContent).toBe('Initiative');
    expect(nav?.textContent).not.toContain('Workspace');

    const trigger = container?.querySelector<HTMLButtonElement>('[data-testid="folder-breadcrumb-trigger"]') ?? null;
    expect(trigger).not.toBeNull();
    if (!trigger) return;
    act(() => {
      trigger.click();
    });

    const dialog = container?.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    if (!dialog) return;
    const options = Array.from(dialog.querySelectorAll('[role="option"]')).map((o) => o.textContent);
    expect(options.some((t) => t === 'None')).toBe(true);
    expect(options.some((t) => t.includes('BC15 Gen 1'))).toBe(true);
    expect(options.some((t) => t.includes('Ops Software'))).toBe(true);
    expect(options.some((t) => t.includes('Leaf Sub-initiative'))).toBe(true);
    expect(options.some((t) => t.includes('Leaf Top Initiative'))).toBe(true);
    // No projects listed in root Initiative dropdown, and no type section headers
    expect(dialog.textContent).not.toContain('Ops MVP');
    expect(dialog.textContent).not.toContain('Shared Core');
    expect(dialog.textContent).not.toContain('Standalone Tool');
    expect(dialog.textContent).not.toContain('Initiatives');
    expect(dialog.textContent).not.toContain('Projects');

    // Initiatives in root dropdown are sorted alphabetically (after None)
    expect(options.slice(0, 5)).toEqual([
      'None',
      'BC15 Gen 1',
      'Leaf Sub-initiativeBC15 Gen 1',
      'Leaf Top Initiative',
      'Ops SoftwareBC15 Gen 1',
    ]);

    const noneOption = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(
      (el) => el.textContent === 'None',
    );
    expect(noneOption).toBeDefined();
    act(() => {
      noneOption?.click();
    });
    expect(onSelectScope).toHaveBeenCalledWith({ kind: 'none', id: '' });
  });

  it('shifts dropdown to the right on initiative selection with All default and direct children', () => {
    const { onSelectScope } = renderBreadcrumb({ kind: 'initiative', id: 'init-root' });

    const nav = container?.querySelector('nav[aria-label="Workspace navigation"]');
    const trigger = container?.querySelector<HTMLButtonElement>('[data-testid="folder-breadcrumb-trigger"]') ?? null;
    expect(nav?.textContent).toContain('BC15 Gen 1');
    expect(trigger?.textContent).toBe('All');
    if (!trigger) return;

    act(() => {
      trigger.click();
    });

    const dialog = container?.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    if (!dialog) return;
    const optionTexts = Array.from(dialog.querySelectorAll('[role="option"]')).map((o) => o.textContent);
    expect(optionTexts[0]).toBe('All');
    expect(optionTexts.some((t) => t.includes('Ops Software'))).toBe(true);
    expect(optionTexts.some((t) => t.includes('Leaf Sub-initiative'))).toBe(true);
    expect(optionTexts.some((t) => t.includes('Shared Core'))).toBe(true);
    // Unified alphabetical order across sub-initiatives and projects, with no section headers or type metadata
    expect(optionTexts).toEqual(['All', 'Leaf Sub-initiative', 'Ops Software', 'Shared Core']);
    expect(dialog.textContent).not.toContain('Sub-initiatives');
    expect(dialog.textContent).not.toContain('Projects');
    expect(dialog.textContent).not.toContain('2026-09-30');
    // Indirect project Ops MVP is not a direct child of BC15 Gen 1
    expect(dialog.textContent).not.toContain('Ops MVP');
    // Unrelated initiative/project not listed
    expect(dialog.textContent).not.toContain('Standalone Tool');
    expect(dialog.textContent).not.toContain('Leaf Top Initiative');

    const opsOption = Array.from(dialog.querySelectorAll<HTMLButtonElement>('[role="option"]')).find((el) =>
      el.textContent.includes('Ops Software'),
    );
    expect(opsOption).toBeDefined();
    act(() => {
      opsOption?.click();
    });
    expect(onSelectScope).toHaveBeenCalledWith({ kind: 'initiative', id: 'init-ops' }, ['init-root', 'init-ops']);
    // Also verify interleaved alphabetical sorting when projects sort before and between sub-initiatives
    unmountBreadcrumb();
    const interleavedProjects = [
      ...baseProjects,
      makeProject({ id: 'proj-alpha', name: 'Alpha Project', initiativeIds: ['init-root'] }),
      makeProject({ id: 'proj-mid', name: 'Mid Project', initiativeIds: ['init-root'] }),
    ];
    const { onSelectScope: onInterleavedSelect } = renderBreadcrumb(
      { kind: 'initiative', id: 'init-root' },
      vi.fn(),
      baseInitiatives,
      interleavedProjects,
    );
    const trigger2 = container?.querySelector<HTMLButtonElement>('[data-testid="folder-breadcrumb-trigger"]') ?? null;
    expect(trigger2).not.toBeNull();
    if (!trigger2) return;
    act(() => {
      trigger2.click();
    });
    const dialog2 = container?.querySelector('[role="dialog"]');
    const interleavedTexts = Array.from(dialog2?.querySelectorAll('[role="option"]') ?? []).map((o) => o.textContent);
    expect(interleavedTexts).toEqual([
      'All',
      'Alpha Project',
      'Leaf Sub-initiative',
      'Mid Project',
      'Ops Software',
      'Shared Core',
    ]);
    // ArrowDown twice from index 0 ('All') -> index 2 ('Leaf Sub-initiative'), ArrowDown again -> index 3 ('Mid Project')
    const search2 = dialog2?.querySelector<HTMLInputElement>('input') ?? null;
    expect(search2).not.toBeNull();
    act(() => {
      search2?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      search2?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      search2?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(search2?.getAttribute('aria-activedescendant')).toMatch(/-opt-3$/);
    act(() => {
      search2?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onInterleavedSelect).toHaveBeenCalledWith({ kind: 'project', id: 'proj-mid' }, ['init-root']);
  });

  it('cascades further for non-leaf sub-initiatives and jumps back when clicking ancestor segments', () => {
    const { onSelectScope } = renderBreadcrumb({ kind: 'initiative', id: 'init-ops' });

    const nav = container?.querySelector('nav[aria-label="Workspace navigation"]');
    const trigger = container?.querySelector<HTMLButtonElement>('[data-testid="folder-breadcrumb-trigger"]') ?? null;
    expect(nav?.textContent).toContain('BC15 Gen 1');
    expect(nav?.textContent).toContain('Ops Software');
    expect(trigger?.textContent).toBe('All');
    if (!nav) return;

    // Clicking non-active ancestor BC15 Gen 1 jumps to BC15 Gen 1
    const rootAncestorBtn = Array.from(nav.querySelectorAll('button')).find((b) =>
      b.textContent.includes('BC15 Gen 1'),
    );
    expect(rootAncestorBtn).toBeDefined();
    act(() => {
      rootAncestorBtn?.click();
    });
    expect(onSelectScope).toHaveBeenCalledWith({ kind: 'initiative', id: 'init-root' }, ['init-root']);

    // Clicking active parent segment Ops Software jumps up one level to BC15 Gen 1
    onSelectScope.mockClear();
    const opsAncestorBtn = Array.from(nav.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Ops Software'),
    );
    expect(opsAncestorBtn).toBeDefined();
    act(() => {
      opsAncestorBtn?.click();
    });
    expect(onSelectScope).toHaveBeenCalledWith({ kind: 'initiative', id: 'init-root' }, ['init-root']);
  });

  it('clicking active top-level initiative segment returns to root Initiative selector', () => {
    const { onSelectScope } = renderBreadcrumb({ kind: 'initiative', id: 'init-root' });
    const nav = container?.querySelector('nav[aria-label="Workspace navigation"]');
    const initBtn = Array.from(nav?.querySelectorAll('button') ?? []).find((b) => b.textContent.includes('BC15 Gen 1'));
    expect(initBtn).toBeDefined();
    act(() => {
      initBtn?.click();
    });
    expect(onSelectScope).toHaveBeenCalledWith({ kind: 'workspace', id: '' });
  });

  it('stops appending child dropdown when a Project or leaf Initiative/Sub-initiative is selected', () => {
    // 1. Project leaf under nested sub-initiative
    const { onSelectScope } = renderBreadcrumb({ kind: 'project', id: 'proj-mvp' });
    const nav = container?.querySelector('nav[aria-label="Workspace navigation"]');
    const trigger = container?.querySelector<HTMLButtonElement>('[data-testid="folder-breadcrumb-trigger"]') ?? null;
    expect(nav?.textContent).toContain('BC15 Gen 1');
    expect(nav?.textContent).toContain('Ops Software');
    expect(trigger?.textContent).toBe('Ops MVP');
    if (!trigger) return;

    act(() => {
      trigger.click();
    });
    const dialog = container?.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('All');
    expect(dialog?.textContent).toContain('Ops MVP');
    const allOpt = Array.from(dialog?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []).find(
      (el) => el.textContent === 'All',
    );
    expect(allOpt).toBeDefined();
    act(() => {
      allOpt?.click();
    });
    expect(onSelectScope).toHaveBeenCalledWith({ kind: 'initiative', id: 'init-ops' }, ['init-root', 'init-ops']);

    // Clean up and test leaf sub-initiative
    unmountBreadcrumb();
    const leafSubRes = renderBreadcrumb({ kind: 'initiative', id: 'init-leaf-sub' });
    const leafSubNav = container?.querySelector('nav[aria-label="Workspace navigation"]');
    const leafSubTrigger =
      container?.querySelector<HTMLButtonElement>('[data-testid="folder-breadcrumb-trigger"]') ?? null;
    expect(leafSubNav?.textContent).toContain('BC15 Gen 1');
    expect(leafSubTrigger?.textContent).toBe('Leaf Sub-initiative');
    expect(leafSubNav?.textContent).not.toContain('All');
    if (!leafSubTrigger) return;
    act(() => {
      leafSubTrigger.click();
    });
    const leafSubDialog = container?.querySelector('[role="dialog"]');
    expect(leafSubDialog?.textContent).toContain('Ops Software');
    expect(leafSubDialog?.textContent).toContain('Shared Core');
    expect(leafSubRes.onSelectScope).not.toHaveBeenCalled();

    // Clean up and test leaf top-level initiative
    unmountBreadcrumb();
    renderBreadcrumb({ kind: 'initiative', id: 'init-leaf-top' });
    const leafTopNav = container?.querySelector('nav[aria-label="Workspace navigation"]');
    const leafTopTrigger =
      container?.querySelector<HTMLButtonElement>('[data-testid="folder-breadcrumb-trigger"]') ?? null;
    expect(leafTopTrigger?.textContent).toBe('Leaf Top Initiative');
    expect(leafTopNav?.querySelectorAll('button')).toHaveLength(1);
    if (!leafTopTrigger) return;
    act(() => {
      leafTopTrigger.click();
    });
    expect(container?.querySelector('[role="dialog"]')?.textContent).toContain('None');
  });

  it('handles None scope and standalone projects with All and leaf behavior', () => {
    // None with standalone projects -> None / All
    renderBreadcrumb({ kind: 'none', id: '' });
    const nav = container?.querySelector('nav[aria-label="Workspace navigation"]');
    const trigger = container?.querySelector<HTMLButtonElement>('[data-testid="folder-breadcrumb-trigger"]') ?? null;
    expect(nav?.textContent).toContain('None');
    expect(trigger?.textContent).toBe('All');
    if (!nav || !trigger) return;

    act(() => {
      trigger.click();
    });
    const dialog = container?.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('All');
    expect(dialog?.textContent).toContain('Standalone Tool');
    expect(dialog?.textContent).not.toContain('Standalone Projects');
    expect(dialog?.textContent).not.toContain('Ops MVP');
    expect(dialog?.textContent).not.toContain('BC15 Gen 1');

    // Multiple standalone projects sort alphabetically with no section header
    unmountBreadcrumb();
    renderBreadcrumb({ kind: 'none', id: '' }, vi.fn(), baseInitiatives, [
      ...baseProjects,
      makeProject({ id: 'proj-beta', name: 'Beta Standalone', initiativeIds: [] }),
    ]);
    act(() => {
      container?.querySelector<HTMLButtonElement>('[data-testid="folder-breadcrumb-trigger"]')?.click();
    });
    const noneDialog = container?.querySelector('[role="dialog"]');
    const noneOpts = Array.from(noneDialog?.querySelectorAll('[role="option"]') ?? []).map((o) => o.textContent);
    expect(noneOpts).toEqual(['All', 'Beta Standalone', 'Standalone Tool']);
    expect(noneDialog?.textContent).not.toContain('Standalone Projects');

    unmountBreadcrumb();
    const { onSelectScope: onSelectReloaded } = renderBreadcrumb({ kind: 'none', id: '' });
    const navReloaded = container?.querySelector('nav[aria-label="Workspace navigation"]');
    act(() => {
      container?.querySelector<HTMLButtonElement>('[data-testid="folder-breadcrumb-trigger"]')?.click();
    });
    const dialogReloaded = container?.querySelector('[role="dialog"]');
    const soloOption = Array.from(dialogReloaded?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []).find(
      (el) => el.textContent.includes('Standalone Tool'),
    );
    expect(soloOption).toBeDefined();
    act(() => {
      soloOption?.click();
    });
    expect(onSelectReloaded).toHaveBeenCalledWith({ kind: 'project', id: 'proj-solo' }, undefined);

    // Clicking None ancestor when on None / All jumps back to root Initiative
    const noneBtn = Array.from(navReloaded?.querySelectorAll('button') ?? []).find((b) =>
      b.textContent.includes('None'),
    );
    expect(noneBtn).toBeDefined();
    act(() => {
      noneBtn?.click();
    });
    expect(onSelectReloaded).toHaveBeenCalledWith({ kind: 'workspace', id: '' });

    // Standalone project shows None / Standalone Tool
    unmountBreadcrumb();
    const soloRes = renderBreadcrumb({ kind: 'project', id: 'proj-solo' });
    const soloNav = container?.querySelector('nav[aria-label="Workspace navigation"]');
    const soloTrigger =
      container?.querySelector<HTMLButtonElement>('[data-testid="folder-breadcrumb-trigger"]') ?? null;
    expect(soloNav?.textContent).toContain('None');
    expect(soloTrigger?.textContent).toBe('Standalone Tool');
    const soloNoneBtn = Array.from(soloNav?.querySelectorAll('button') ?? []).find((b) =>
      b.textContent.includes('None'),
    );
    expect(soloNoneBtn).toBeDefined();
    act(() => {
      soloNoneBtn?.click();
    });
    expect(soloRes.onSelectScope).toHaveBeenCalledWith({ kind: 'none', id: '' }, undefined);

    // None with NO standalone projects stops at leaf None
    unmountBreadcrumb();
    renderBreadcrumb(
      { kind: 'none', id: '' },
      vi.fn(),
      baseInitiatives,
      baseProjects.filter((p) => p.initiativeIds.length > 0),
    );
    const leafNoneNav = container?.querySelector('nav[aria-label="Workspace navigation"]');
    const leafNoneTrigger = container?.querySelector<HTMLButtonElement>('[data-testid="folder-breadcrumb-trigger"]');
    expect(leafNoneTrigger?.textContent).toBe('None');
    expect(leafNoneNav?.querySelectorAll('button')).toHaveLength(1);
  });

  it('supports search filtering, ArrowDown/ArrowUp/Enter, Escape focus return, and ignores Enter on Clear search', () => {
    const { onSelectScope } = renderBreadcrumb({ kind: 'workspace', id: '' });
    const trigger = container?.querySelector<HTMLButtonElement>('[data-testid="folder-breadcrumb-trigger"]') ?? null;
    expect(trigger).not.toBeNull();
    if (!trigger) return;
    act(() => {
      trigger.click();
    });

    const input = container?.querySelector<HTMLInputElement>('[role="dialog"] input') ?? null;
    expect(input).not.toBeNull();
    if (!input) return;
    expect(input.getAttribute('aria-activedescendant')).toBeTruthy();

    act(() => {
      Reflect.set(HTMLInputElement.prototype, 'value', 'ops', input);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const dialog = container?.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain('Ops Software');
    expect(dialog?.textContent).toContain('BC15 Gen 1');

    // Enter on Clear search button does not select highlighted item
    const clearBtn = dialog?.querySelector<HTMLButtonElement>('button[aria-label="Clear search"]') ?? null;
    expect(clearBtn).not.toBeNull();
    if (!clearBtn) return;
    act(() => {
      clearBtn.focus();
      clearBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSelectScope).not.toHaveBeenCalled();

    // Focus back on input and press Enter to select Ops Software
    act(() => {
      input.focus();
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(onSelectScope).toHaveBeenCalledWith({ kind: 'initiative', id: 'init-ops' }, ['init-root', 'init-ops']);

    // Reopen and test ArrowDown + Escape
    act(() => {
      trigger.click();
    });
    const input2 = container?.querySelector<HTMLInputElement>('[role="dialog"] input') ?? null;
    expect(input2).not.toBeNull();
    act(() => {
      input2?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      input2?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(container?.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
