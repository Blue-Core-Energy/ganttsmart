import { describe, expect, expectTypeOf, it } from 'vitest';
import { compact } from './compact';

describe('compact', () => {
  it('omits own properties with undefined values and keeps defined falsy/null values', () => {
    const input = {
      id: 'ENG-1',
      count: 0,
      empty: '',
      flag: false,
      nullable: null as string | null | undefined,
      omitted: undefined as string | undefined,
      maybe: undefined as number | undefined,
    };

    const out = compact(input);

    expect(out).toEqual({
      id: 'ENG-1',
      count: 0,
      empty: '',
      flag: false,
      nullable: null,
    });
    expect('omitted' in out).toBe(false);
    expect('maybe' in out).toBe(false);
    expect(Object.keys(out)).toEqual(['id', 'count', 'empty', 'flag', 'nullable']);
  });

  it('ignores inherited prototype properties and returns a fresh shallow copy', () => {
    const proto = { inherited: 'from-proto' };
    const obj = Object.assign(Object.create(proto) as Record<string, unknown>, {
      own: 'value',
      missing: undefined,
    });

    const out = compact(obj);

    expect(out).toEqual({ own: 'value' });
    expect('inherited' in out).toBe(false);
    expect(out).not.toBe(obj);
  });

  it('narrows optional types cleanly under exactOptionalPropertyTypes', () => {
    interface Target {
      required: string;
      optStr?: string;
      optNull?: string | null;
    }

    const maybeStr = 'hello' as string | undefined;
    const maybeNull = null as string | null | undefined;
    const input = {
      required: 'a',
      optStr: maybeStr,
      optNull: maybeNull,
    };
    const out = compact(input);
    const assigned: Target = out;

    expectTypeOf(out).toEqualTypeOf<Target>();
    expect(assigned).toEqual({ required: 'a', optStr: 'hello', optNull: null });
  });
});
