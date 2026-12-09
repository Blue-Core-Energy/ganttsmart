import { useRef, type RefObject } from 'react';

/** Keep a ref synchronized with `value` during render so stable callbacks always read the latest value. */
export function useLatestRef<T>(value: T): RefObject<T> {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}
