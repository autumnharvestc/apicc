/** Coordinator-only peaks, including drain. Worker leases share the same gate.
 * Buckets use the report clock and the same power-of-two rollup as metrics.ts. */
export function createStressActivity(start: number, observeRequests: boolean) {
  type Peak = { peakActiveVus: number; peakInFlightRequests?: number };
  const blank = (): Peak => ({ peakActiveVus: 0, ...(observeRequests ? { peakInFlightRequests: 0 } : {}) });
  const merge = (into: Peak, vus: number, requests: number) => {
    into.peakActiveVus = Math.max(into.peakActiveVus, vus);
    if (observeRequests) into.peakInFlightRequests = Math.max(into.peakInFlightRequests!, requests);
  };
  const total = blank();
  let width = 1000, previous = start, active = 0, inFlight = 0;
  let buckets = new Map<number, Peak>();
  function accumulate(at: number) {
    while (Math.floor(at / width) >= 120) {
      width *= 2;
      const compact = new Map<number, Peak>();
      for (const [index, peak] of buckets) {
        const next = Math.floor(index / 2), dest = compact.get(next) ?? blank();
        merge(dest, peak.peakActiveVus, peak.peakInFlightRequests ?? 0);
        compact.set(next, dest);
      }
      buckets = compact;
    }
    // Account for an iteration/request that stayed active across a bucket boundary.
    for (let index = Math.floor(previous / width); index < Math.ceil(at / width); index++) {
      const item = buckets.get(index) ?? blank();
      merge(item, active, inFlight);
      buckets.set(index, item);
    }
    previous = at;
  }
  function update(at: number, vus: number, requests: number) {
    accumulate(at);
    active = vus;
    inFlight = requests;
    merge(total, active, inFlight);
    const index = Math.floor(at / width), item = buckets.get(index) ?? blank();
    merge(item, active, inFlight);
    buckets.set(index, item);
  }
  return {
    total,
    vus: (at: number, value: number) => update(at, value, inFlight),
    requests: (at: number, value: number) => update(at, active, value),
    snapshot(targetWidth: number) {
      const result = new Map<number, Peak>();
      if (targetWidth < width) return result; // never assign a coarse peak to a finer interval
      for (const [index, peak] of buckets) {
        const offset = Math.floor(index * width / targetWidth) * targetWidth;
        const dest = result.get(offset) ?? blank();
        merge(dest, peak.peakActiveVus, peak.peakInFlightRequests ?? 0);
        result.set(offset, dest);
      }
      return result;
    },
  };
}
