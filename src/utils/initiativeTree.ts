import type { InitiativeNode } from '@/types';

interface InitiativeHierarchy {
  roots: InitiativeNode[];
  childrenByParent: Map<string, InitiativeNode[]>;
}

/**
 * Group initiatives into top-level `roots` and `childrenByParent`, each sorted alphabetically by name.
 * Initiatives whose `parentInitiativeId` is absent from `initiativesById` are treated as roots.
 */
export function buildInitiativeHierarchy(initiativesById: ReadonlyMap<string, InitiativeNode>): InitiativeHierarchy {
  const childrenByParent = new Map<string, InitiativeNode[]>();
  const roots: InitiativeNode[] = [];

  for (const init of initiativesById.values()) {
    if (!init.parentInitiativeId || !initiativesById.has(init.parentInitiativeId)) {
      roots.push(init);
    } else {
      let list = childrenByParent.get(init.parentInitiativeId);
      if (!list) {
        list = [];
        childrenByParent.set(init.parentInitiativeId, list);
      }
      list.push(init);
    }
  }

  roots.sort((a, b) => a.name.localeCompare(b.name));
  for (const list of childrenByParent.values()) {
    list.sort((a, b) => a.name.localeCompare(b.name));
  }

  return { roots, childrenByParent };
}
