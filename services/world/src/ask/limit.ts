type Options = { perVisitor: number; overall: number; windowMs: number; now?: () => number };

/** Counts allowed requests over a sliding window, per visitor and for everyone together. */
export function createRateLimit({ perVisitor, overall, windowMs, now = Date.now }: Options) {
  let recent: { visitor: string; at: number }[] = [];
  return function allow(visitor: string): boolean {
    const at = now();
    recent = recent.filter((r) => r.at > at - windowMs);
    if (recent.length >= overall || recent.filter((r) => r.visitor === visitor).length >= perVisitor) return false;
    recent.push({ visitor, at });
    return true;
  };
}
