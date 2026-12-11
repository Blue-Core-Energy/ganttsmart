import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, CircleMinus, X } from 'lucide-react';
import type { ActiveScope, InitiativeNode, ProjectNode } from '@/types';
import { compact } from '@/utils/compact';
import { buildBreadcrumbSegments } from '@/utils/workspaceTree';

interface Props {
  activeScope: ActiveScope;
  initiatives: InitiativeNode[];
  projects: ProjectNode[];
  preferredInitiativePath?: string[] | undefined;
  onSelectScope: (scope: ActiveScope, initiativePath?: string[]) => void;
  placeholder?: string;
}

type DropdownMode = { kind: 'root' } | { kind: 'none' } | { kind: 'initiative'; id: string; path: string[] };

type DropdownItem =
  | {
      kind: 'none';
      id: '__none__';
      name: string;
    }
  | {
      kind: 'all';
      id: '__all__';
      name: string;
      targetScope: ActiveScope;
      initiativePath?: string[];
    }
  | {
      kind: 'initiative';
      id: string;
      name: string;
      subtitle?: string;
      initiativePath: string[];
    }
  | {
      kind: 'project';
      id: string;
      name: string;
      initiativePath: string[];
    };

function NoneIcon({ className = 'text-text-muted shrink-0' }: { className?: string }) {
  return <CircleMinus size={13} strokeWidth={1.5} className={className} aria-hidden="true" />;
}

export default function FolderBreadcrumb({
  activeScope,
  initiatives,
  projects,
  preferredInitiativePath,
  onSelectScope,
  placeholder = 'Select scope',
}: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIndex, setHighlightedIndex] = useState(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const popoverId = useId();
  const listboxId = useId();

  const initiativesById = useMemo(() => new Map(initiatives.map((i) => [i.id, i])), [initiatives]);
  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);

  const standaloneProjects = useMemo(
    () =>
      projects
        .filter((p) => !p.initiativeIds.some((id) => initiativesById.has(id)))
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    [projects, initiativesById],
  );

  const childCountByInitId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const init of initiatives) {
      if (init.parentInitiativeId && initiativesById.has(init.parentInitiativeId)) {
        counts.set(init.parentInitiativeId, (counts.get(init.parentInitiativeId) ?? 0) + 1);
      }
    }
    for (const proj of projects) {
      for (const initId of proj.initiativeIds) {
        if (initiativesById.has(initId)) {
          counts.set(initId, (counts.get(initId) ?? 0) + 1);
        }
      }
    }
    return counts;
  }, [initiatives, projects, initiativesById]);

  const segments = useMemo(
    () => buildBreadcrumbSegments(activeScope, initiativesById, projectsById, preferredInitiativePath),
    [activeScope, initiativesById, projectsById, preferredInitiativePath],
  );

  const isUnresolvedScope = activeScope.kind !== 'workspace' && activeScope.kind !== 'none' && !activeScope.id;

  const { ancestorSegments, triggerLabel, triggerKind, dropdownMode } = useMemo<{
    ancestorSegments: typeof segments;
    triggerLabel: string;
    triggerKind: 'initiative' | 'project' | 'none' | 'all';
    dropdownMode: DropdownMode;
  }>(() => {
    if (isUnresolvedScope || activeScope.kind === 'workspace') {
      return {
        ancestorSegments: [],
        triggerLabel: isUnresolvedScope ? placeholder : 'Initiative',
        triggerKind: 'initiative',
        dropdownMode: { kind: 'root' },
      };
    }

    if (activeScope.kind === 'none') {
      if (standaloneProjects.length > 0) {
        return {
          ancestorSegments: segments,
          triggerLabel: 'All',
          triggerKind: 'all',
          dropdownMode: { kind: 'none' },
        };
      }
      return {
        ancestorSegments: [],
        triggerLabel: 'None',
        triggerKind: 'none',
        dropdownMode: { kind: 'root' },
      };
    }

    const firstSeg = segments[0];
    const lastSeg = segments[segments.length - 1];

    if (activeScope.kind === 'initiative') {
      if (!firstSeg || !lastSeg || firstSeg.scope.kind !== 'initiative') {
        return {
          ancestorSegments: [],
          triggerLabel: placeholder || 'Initiative',
          triggerKind: 'initiative',
          dropdownMode: { kind: 'root' },
        };
      }
      const hasChildren = (childCountByInitId.get(activeScope.id) ?? 0) > 0;
      if (hasChildren) {
        return {
          ancestorSegments: segments,
          triggerLabel: 'All',
          triggerKind: 'all',
          dropdownMode: {
            kind: 'initiative',
            id: activeScope.id,
            path: segments.map((s) => s.scope.id),
          },
        };
      }
      const ancestors = segments.slice(0, -1);
      const leafLabel = lastSeg.label;
      const parentSeg = ancestors[ancestors.length - 1];
      if (!parentSeg) {
        return {
          ancestorSegments: [],
          triggerLabel: leafLabel,
          triggerKind: 'initiative',
          dropdownMode: { kind: 'root' },
        };
      }
      return {
        ancestorSegments: ancestors,
        triggerLabel: leafLabel,
        triggerKind: 'initiative',
        dropdownMode: {
          kind: 'initiative',
          id: parentSeg.scope.id,
          path: ancestors.map((s) => s.scope.id),
        },
      };
    }

    // activeScope.kind === 'project'
    if (!firstSeg || !lastSeg || firstSeg.scope.kind === 'workspace') {
      return {
        ancestorSegments: [],
        triggerLabel: placeholder || 'Initiative',
        triggerKind: 'project',
        dropdownMode: { kind: 'root' },
      };
    }

    const ancestors = segments.slice(0, -1);
    const projLabel = lastSeg.label;
    const parentSeg = ancestors[ancestors.length - 1];
    if (parentSeg?.scope.kind === 'initiative') {
      return {
        ancestorSegments: ancestors,
        triggerLabel: projLabel,
        triggerKind: 'project',
        dropdownMode: {
          kind: 'initiative',
          id: parentSeg.scope.id,
          path: ancestors.filter((s) => s.scope.kind === 'initiative').map((s) => s.scope.id),
        },
      };
    }

    return {
      ancestorSegments: ancestors,
      triggerLabel: projLabel,
      triggerKind: 'project',
      dropdownMode: { kind: 'none' },
    };
  }, [isUnresolvedScope, activeScope, placeholder, standaloneProjects.length, segments, childCountByInitId]);

  const openPopover = useCallback(() => {
    setQuery('');
    setHighlightedIndex(0);
    setOpen(true);
  }, []);

  const closePopover = useCallback((opts?: { returnFocus?: boolean }) => {
    setOpen(false);
    setQuery('');
    if (opts?.returnFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    requestAnimationFrame(() => searchInputRef.current?.focus());
    const onMouseDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        closePopover();
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [open, closePopover]);

  const rootInitiatives = useMemo(() => {
    const byId = initiativesById;
    const ancestorPathAndNames = (node: InitiativeNode) => {
      const ids: string[] = [];
      const names: string[] = [];
      const seen = new Set<string>([node.id]);
      let currId = node.parentInitiativeId;
      while (currId && !seen.has(currId)) {
        seen.add(currId);
        const parent = byId.get(currId);
        if (!parent) break;
        ids.push(parent.id);
        names.push(parent.name);
        currId = parent.parentInitiativeId;
      }
      ids.reverse();
      names.reverse();
      return {
        path: [...ids, node.id],
        subtitle: names.length > 0 ? names.join(' / ') : undefined,
      };
    };

    return [...initiatives]
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
      .map((init) => {
        const { path, subtitle } = ancestorPathAndNames(init);
        return compact({
          init,
          path,
          subtitle,
        });
      });
  }, [initiatives, initiativesById]);

  const { specialItems, mergedItems } = useMemo(() => {
    const trimmed = query.trim().toLowerCase();

    if (dropdownMode.kind === 'root') {
      const noneItems: DropdownItem[] =
        !trimmed || 'none'.includes(trimmed) ? [{ kind: 'none', id: '__none__', name: 'None' }] : [];

      const matchedInits: DropdownItem[] = rootInitiatives
        .filter(({ init }) => {
          if (!trimmed) return true;
          const hay = `${init.name} ${init.slugId || ''}`.toLowerCase();
          return hay.includes(trimmed);
        })
        .map(({ init, path, subtitle }) =>
          compact({
            kind: 'initiative' as const,
            id: init.id,
            name: init.name,
            subtitle,
            initiativePath: path,
          }),
        );

      return { specialItems: noneItems, mergedItems: matchedInits };
    }

    if (dropdownMode.kind === 'none') {
      const allItems: DropdownItem[] =
        !trimmed || trimmed === 'all'
          ? [{ kind: 'all', id: '__all__', name: 'All', targetScope: { kind: 'none', id: '' } }]
          : [];

      const matchedProjs: DropdownItem[] = standaloneProjects
        .filter((p) => !trimmed || p.name.toLowerCase().includes(trimmed))
        .map((p) => ({
          kind: 'project' as const,
          id: p.id,
          name: p.name,
          initiativePath: [],
        }));

      return { specialItems: allItems, mergedItems: matchedProjs };
    }

    // dropdownMode.kind === 'initiative'
    const parentId = dropdownMode.id;
    const parentPath = dropdownMode.path;

    const allItems: DropdownItem[] =
      !trimmed || trimmed === 'all'
        ? [
            {
              kind: 'all',
              id: '__all__',
              name: 'All',
              targetScope: { kind: 'initiative', id: parentId },
              initiativePath: parentPath,
            },
          ]
        : [];

    const childInits: DropdownItem[] = initiatives
      .filter((i) => i.parentInitiativeId === parentId)
      .filter((i) => {
        if (!trimmed) return true;
        const hay = `${i.name} ${i.slugId || ''}`.toLowerCase();
        return hay.includes(trimmed);
      })
      .map((i) => ({
        kind: 'initiative' as const,
        id: i.id,
        name: i.name,
        initiativePath: [...parentPath, i.id],
      }));

    const childProjs: DropdownItem[] = projects
      .filter((p) => p.initiativeIds.includes(parentId))
      .filter((p) => !trimmed || p.name.toLowerCase().includes(trimmed))
      .map((p) => ({
        kind: 'project' as const,
        id: p.id,
        name: p.name,
        initiativePath: parentPath,
      }));

    const combined = [...childInits, ...childProjs].sort(
      (a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id),
    );

    return { specialItems: allItems, mergedItems: combined };
  }, [query, dropdownMode, rootInitiatives, standaloneProjects, initiatives, projects]);

  const flatItems = useMemo(() => [...specialItems, ...mergedItems], [specialItems, mergedItems]);

  const safeHighlightIndex = flatItems.length === 0 ? -1 : Math.min(highlightedIndex, flatItems.length - 1);
  const activeOptionId = safeHighlightIndex >= 0 ? `${listboxId}-opt-${safeHighlightIndex}` : undefined;

  useEffect(() => {
    if (!open || safeHighlightIndex < 0) return;
    optionRefs.current[safeHighlightIndex]?.scrollIntoView({ block: 'nearest' });
  }, [open, safeHighlightIndex]);

  const selectItem = useCallback(
    (item: DropdownItem) => {
      if (item.kind === 'none') {
        onSelectScope({ kind: 'none', id: '' });
      } else if (item.kind === 'all') {
        onSelectScope(item.targetScope, item.initiativePath);
      } else {
        onSelectScope(
          { kind: item.kind, id: item.id },
          item.initiativePath.length > 0 ? item.initiativePath : undefined,
        );
      }
      closePopover({ returnFocus: true });
    },
    [onSelectScope, closePopover],
  );

  const handleAncestorClick = useCallback(
    (idx: number) => {
      const seg = ancestorSegments[idx];
      if (!seg) return;
      const isSameAsActive = seg.scope.kind === activeScope.kind && seg.scope.id === activeScope.id;
      if (!isSameAsActive) {
        const path = ancestorSegments
          .slice(0, idx + 1)
          .filter((s) => s.scope.kind === 'initiative')
          .map((s) => s.scope.id);
        onSelectScope(seg.scope, path.length > 0 ? path : undefined);
        closePopover();
        return;
      }
      if (idx === 0) {
        onSelectScope({ kind: 'workspace', id: '' });
      } else {
        const parentSeg = ancestorSegments[idx - 1];
        if (parentSeg) {
          const parentPath = ancestorSegments
            .slice(0, idx)
            .filter((s) => s.scope.kind === 'initiative')
            .map((s) => s.scope.id);
          onSelectScope(parentSeg.scope, parentPath.length > 0 ? parentPath : undefined);
        }
      }
      closePopover();
    },
    [ancestorSegments, activeScope.kind, activeScope.id, onSelectScope, closePopover],
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) return;
    if (e.key === 'Tab') {
      setTimeout(() => {
        if (!containerRef.current?.contains(document.activeElement)) {
          closePopover();
        }
      }, 0);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePopover({ returnFocus: true });
      return;
    }
    const inSearchInput = e.target === searchInputRef.current;
    if (!inSearchInput) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (flatItems.length > 0) {
        setHighlightedIndex((prev) => (prev + 1) % flatItems.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (flatItems.length > 0) {
        setHighlightedIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
      }
      return;
    }
    const highlightedItem = safeHighlightIndex >= 0 ? flatItems[safeHighlightIndex] : undefined;
    if (e.key === 'Enter' && highlightedItem) {
      e.preventDefault();
      selectItem(highlightedItem);
    }
  };

  return (
    <div ref={containerRef} role="presentation" className="flex items-center gap-0.5 min-w-0" onKeyDown={handleKeyDown}>
      <nav aria-label="Workspace navigation" className="flex items-center gap-0.5 min-w-0">
        {ancestorSegments.map((seg, idx) => {
          const isActiveSegment = seg.scope.kind === activeScope.kind && seg.scope.id === activeScope.id;
          const ancestorTitle = isActiveSegment
            ? idx === 0
              ? 'Back to Initiative selector'
              : `Back to ${ancestorSegments[idx - 1]?.label ?? 'parent'}`
            : seg.label;
          return (
            <Fragment key={`${seg.scope.kind}:${seg.scope.id || 'root'}`}>
              {idx > 0 && <span className="text-text-muted text-xs select-none px-0.5">/</span>}
              <button
                type="button"
                onClick={() => {
                  handleAncestorClick(idx);
                }}
                className="flex items-center gap-1 h-7 px-1.5 rounded text-xs text-text-secondary hover:bg-bg-hover hover:text-text-primary transition-colors cursor-pointer max-w-[140px] md:max-w-[180px] min-w-0 truncate"
                title={ancestorTitle}
              >
                {seg.scope.kind === 'none' && <NoneIcon />}
                <span className="truncate">{seg.label}</span>
              </button>
            </Fragment>
          );
        })}

        {ancestorSegments.length > 0 && <span className="text-text-muted text-xs select-none px-0.5">/</span>}

        <div className="relative min-w-0">
          <button
            ref={triggerRef}
            type="button"
            data-testid="folder-breadcrumb-trigger"
            aria-expanded={open}
            aria-controls={open ? popoverId : undefined}
            onClick={() => {
              if (open) closePopover();
              else openPopover();
            }}
            className="flex items-center gap-1.5 h-8 px-2 rounded-md text-sm font-medium text-text-primary hover:bg-bg-hover transition-colors cursor-pointer max-w-[240px] min-w-0"
            title={triggerLabel}
          >
            {triggerKind === 'none' && <NoneIcon />}
            <span className="truncate">{triggerLabel}</span>
            <ChevronDown size={11} strokeWidth={1.5} className="text-text-muted shrink-0" aria-hidden="true" />
          </button>

          {open && (
            <div
              id={popoverId}
              role="dialog"
              aria-label={dropdownMode.kind === 'root' ? 'Select initiative' : 'Browse initiatives and projects'}
              className="absolute left-0 top-full mt-1.5 w-[340px] max-w-[calc(100vw-24px)] bg-bg-card border border-border-primary rounded-lg shadow-xl z-50 overflow-hidden"
            >
              {/* Search input */}
              <div className="p-2 border-b border-border-secondary relative">
                <input
                  ref={searchInputRef}
                  type="text"
                  role="combobox"
                  aria-label="Search initiatives and projects"
                  aria-expanded={open}
                  aria-controls={listboxId}
                  aria-activedescendant={activeOptionId}
                  autoComplete="off"
                  spellCheck={false}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setHighlightedIndex(0);
                  }}
                  placeholder={dropdownMode.kind === 'root' ? 'Search initiatives…' : 'Search initiatives & projects…'}
                  className="w-full pl-2.5 pr-7 py-1.5 text-xs bg-bg-primary border border-border-secondary rounded-md text-text-primary placeholder:text-text-muted focus:outline-none focus:border-accent"
                />
                {query && (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label="Clear search"
                    onClick={() => {
                      setQuery('');
                      setHighlightedIndex(0);
                      searchInputRef.current?.focus();
                    }}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center rounded text-text-muted hover:text-text-primary hover:bg-bg-hover cursor-pointer"
                  >
                    <X size={12} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                )}
              </div>

              {/* Options list */}
              <div id={listboxId} role="listbox" className="max-h-[320px] overflow-y-auto py-1">
                {flatItems.length === 0 ? (
                  <div className="px-3 py-4 text-center text-xs text-text-muted">
                    {dropdownMode.kind === 'root' ? 'No matching initiatives' : 'No matching initiatives or projects'}
                  </div>
                ) : (
                  <>
                    {specialItems.map((item, idx) => {
                      const isActive =
                        item.kind === 'none'
                          ? activeScope.kind === 'none'
                          : item.kind === 'all'
                            ? activeScope.kind === item.targetScope.kind && activeScope.id === item.targetScope.id
                            : false;
                      const isHighlighted = idx === safeHighlightIndex;
                      return (
                        <button
                          ref={(el) => {
                            optionRefs.current[idx] = el;
                          }}
                          id={`${listboxId}-opt-${idx}`}
                          key={item.id}
                          type="button"
                          tabIndex={-1}
                          role="option"
                          aria-selected={isActive}
                          onClick={() => {
                            selectItem(item);
                          }}
                          className={`w-[calc(100%-8px)] mx-1 px-2.5 py-1.5 rounded-md flex items-center gap-2 text-left cursor-pointer ${
                            isHighlighted ? 'bg-bg-hover' : 'hover:bg-bg-hover/70'
                          }`}
                        >
                          {item.kind === 'none' ? (
                            <NoneIcon className={isActive ? 'text-accent-text shrink-0' : 'text-text-muted shrink-0'} />
                          ) : (
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${isActive ? 'bg-accent' : 'bg-border-secondary'}`}
                              aria-hidden="true"
                            />
                          )}
                          <span
                            className={`text-xs truncate flex-1 ${
                              isActive ? 'font-semibold text-accent-text' : 'text-text-primary'
                            }`}
                          >
                            {item.name}
                          </span>
                          {isActive && (
                            <Check
                              size={12}
                              strokeWidth={1.5}
                              className="text-accent-text shrink-0"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })}

                    {mergedItems.length > 0 && (
                      <div className={specialItems.length > 0 ? 'mt-1 pt-1 border-t border-border-secondary/60' : ''}>
                        {mergedItems.map((item, idx) => {
                          if (item.kind !== 'initiative' && item.kind !== 'project') return null;
                          const flatIdx = specialItems.length + idx;
                          const isActive = activeScope.kind === item.kind && activeScope.id === item.id;
                          const isHighlighted = flatIdx === safeHighlightIndex;
                          const subtitle = item.kind === 'initiative' ? item.subtitle : undefined;
                          return (
                            <button
                              ref={(el) => {
                                optionRefs.current[flatIdx] = el;
                              }}
                              id={`${listboxId}-opt-${flatIdx}`}
                              key={`${item.kind}:${item.id}`}
                              type="button"
                              tabIndex={-1}
                              role="option"
                              aria-selected={isActive}
                              onClick={() => {
                                selectItem(item);
                              }}
                              className={`w-[calc(100%-8px)] mx-1 px-2.5 py-1.5 rounded-md flex items-center gap-2 text-left cursor-pointer ${
                                isHighlighted ? 'bg-bg-hover' : 'hover:bg-bg-hover/70'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full shrink-0 ${isActive ? 'bg-accent' : 'bg-border-secondary'}`}
                                aria-hidden="true"
                              />
                              <div className="min-w-0 flex-1">
                                <div
                                  className={`text-xs truncate ${
                                    isActive ? 'font-semibold text-accent-text' : 'text-text-primary'
                                  }`}
                                >
                                  {item.name}
                                </div>
                                {subtitle && <div className="text-[10px] text-text-muted truncate">{subtitle}</div>}
                              </div>
                              {isActive && (
                                <Check
                                  size={12}
                                  strokeWidth={1.5}
                                  className="text-accent-text shrink-0"
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </nav>
    </div>
  );
}
