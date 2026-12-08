import { describe, expect, it } from 'vitest';
import { makeInitiative } from '@/test/factories';
import { buildInitiativeHierarchy } from './initiativeTree';

describe('buildInitiativeHierarchy', () => {
  it('groups top-level roots and nested children sorted alphabetically and promotes orphans to roots', () => {
    const zRoot = makeInitiative({ id: 'z-root', name: 'Zulu Program' });
    const aRoot = makeInitiative({ id: 'a-root', name: 'Alpha Program' });
    const bChild = makeInitiative({ id: 'b-child', name: 'Beta Track', parentInitiativeId: 'a-root' });
    const aChild = makeInitiative({ id: 'a-child', name: 'Apex Track', parentInitiativeId: 'a-root' });
    const orphan = makeInitiative({ id: 'orphan', name: 'Orphan Track', parentInitiativeId: 'missing-parent' });

    const byId = new Map([
      [zRoot.id, zRoot],
      [aRoot.id, aRoot],
      [bChild.id, bChild],
      [aChild.id, aChild],
      [orphan.id, orphan],
    ]);

    const { roots, childrenByParent } = buildInitiativeHierarchy(byId);

    expect(roots.map((r) => r.id)).toEqual(['a-root', 'orphan', 'z-root']);
    expect(childrenByParent.get('a-root')?.map((c) => c.id)).toEqual(['a-child', 'b-child']);
    expect(childrenByParent.has('missing-parent')).toBe(false);
  });
});
