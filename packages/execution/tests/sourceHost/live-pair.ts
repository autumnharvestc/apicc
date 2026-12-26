type Owned = { close(): Promise<void> };

/** Only independent setup is parallel. Protocol tests keep their own mutable
 * service and install root, and run sequentially against the same pair. */
export function preparePair<A extends Owned, B extends Owned>(app: () => Promise<A>, source: () => Promise<B>) {
  const installation = Promise.resolve().then(app);
  const service = Promise.resolve().then(source);
  let closing: Promise<void> | undefined;
  const dispose = async () => {
    // Attach cleanup to each promise immediately, including late arrivals.
    const results = await Promise.allSettled([service, installation].map(job =>
      job.then(value => value.close(), () => undefined)));
    const failed = results.flatMap(item => item.status === "rejected" ? [item.reason] : []);
    if (failed.length) throw new AggregateError(failed, "Git fixture cleanup failed");
  };
  const close = () => closing ??= dispose();
  const ready = Promise.all([installation, service]).then(
    ([app, source]) => ({ app, source }),
    async (error: unknown): Promise<never> => {
      try { await close(); }
      catch (cleanup) { throw new AggregateError([error, cleanup], "Git fixture setup and cleanup failed"); }
      throw error;
    });
  return { ready, close };
}
