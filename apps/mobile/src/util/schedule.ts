/** Runs `fn` after `ms`; returns the function that cancels it. */
export type Schedule = (fn: () => void, ms: number) => () => void;

/** The real timer. */
export const timeoutSchedule: Schedule = (fn, ms) => {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
};
