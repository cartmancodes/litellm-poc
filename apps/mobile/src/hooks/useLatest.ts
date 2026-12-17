import { useLayoutEffect, useRef } from "react";

/**
 * A ref that holds `value` as of the last commit, for a callback that must read the latest and
 * not close over it (a listener set up once, a result that comes after an await). It is set in
 * a layout effect, in the commit itself: a layout effect declared after this hook, and anything
 * that runs later, sees this commit's value. Not for what a render itself reads.
 */
export function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}
