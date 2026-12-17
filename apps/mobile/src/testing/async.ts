// Waiting on promises, without a timer. Not imported by the app.

/** Lets the promise chains already started (storage reads, permission checks) run for `turns` turns
 * of the microtask queue. */
export async function settle(turns = 60): Promise<void> {
  for (let i = 0; i < turns; i++) await Promise.resolve();
}
