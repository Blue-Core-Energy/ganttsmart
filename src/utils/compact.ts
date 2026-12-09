type RequiredKeys<T> = {
  [K in keyof T]-?: undefined extends T[K] ? never : K;
}[keyof T];

type OptionalKeys<T> = {
  [K in keyof T]-?: undefined extends T[K] ? K : never;
}[keyof T];

type Prettify<T> = {
  [K in keyof T]: T[K];
};

type Compacted<T extends object> = Prettify<
  {
    [K in RequiredKeys<T>]: T[K];
  } & {
    [K in OptionalKeys<T>]?: Exclude<T[K], undefined>;
  }
>;

/**
 * Shallowly copies `obj`, omitting any own properties whose value is `undefined`.
 * Uses a monomorphic `for...in` loop to avoid `Object.entries`/`Object.fromEntries` allocations on hot paths.
 */
export function compact<T extends object>(obj: T): Compacted<T> {
  const result: Partial<T> = {};
  for (const key in obj) {
    if (Object.hasOwn(obj, key)) {
      const value = obj[key];
      if (value !== undefined) {
        result[key] = value;
      }
    }
  }
  return result as Compacted<T>;
}
