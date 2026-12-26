// beforeAll can time out before the assignment to the suite variable.
// Register the whole operation in advance, including the late completion.
export function fixtureStartup<T extends { close(): Promise<void> }>(create: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  let pending: Promise<T> | undefined;
  let cleanup: Promise<void> | undefined;
  return {
    async start() {
      controller.signal.throwIfAborted();
      if (pending) throw new Error('fixture startup already registered');
      pending = create(controller.signal);
      const value = await pending;
      controller.signal.throwIfAborted();
      return value;
    },
    closePending() {
      controller.abort(new Error('fixture startup cancelled'));
      // A rejected setup owns its partial cleanup and any associated errors.
      // A late success is ours until close() confirms that cleanup finished.
      return cleanup ??= pending?.then(value => value.close()) ?? Promise.resolve();
    },
  };
}
