// Failed sign-ins are counted in memory, per client address and overall. A restart clears
// the counts, which is fine for one owner on one server: scrypt already makes each guess slow.
const WINDOW_MS = 15 * 60 * 1000;
const PER_CLIENT = 5;   // failures per address per 15 minutes
const OVERALL = 30;     // failures from all addresses per 15 minutes

type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

function bucket(key: string, now: number) {
  let b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    b = { count: 0, resetAt: now + WINDOW_MS };
    buckets.set(key, b);
  }
  return b;
}

/** Minutes until the client may try again, or 0 if it may try now. */
export function lockedFor(client: string, now = Date.now()): number {
  for (const [key, max] of [[`c:${client}`, PER_CLIENT], ["all", OVERALL]] as const) {
    const b = bucket(key, now);
    if (b.count >= max) return Math.max(1, Math.ceil((b.resetAt - now) / 60000));
  }
  return 0;
}

export function recordFailure(client: string, now = Date.now()) {
  bucket(`c:${client}`, now).count++;
  bucket("all", now).count++;
  if (buckets.size > 10000) for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
}

export function recordSuccess(client: string) {
  buckets.delete(`c:${client}`);
}

/**
 * The visitor's address. Behind a Cloudflare tunnel every request reaches the app from
 * localhost, so Cloudflare's own header is the real address; it overwrites any value a
 * visitor sends.
 */
export function clientAddress(headers: Headers) {
  return headers.get("cf-connecting-ip") ?? headers.get("x-forwarded-for")?.split(",")[0].trim() ?? headers.get("x-real-ip") ?? "local";
}
