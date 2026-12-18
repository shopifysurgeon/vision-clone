import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// Secrets and tokens are encrypted with AES-256-GCM before they go in the database.
// The key comes from VISION_SECRET_KEY (64 hex characters) if set; otherwise one is
// generated on first run into .vision/secret.key (gitignored). Losing that file means
// every connection has to be made again.
let cached: Buffer | null = null;

function key(): Buffer {
  if (cached) return cached;
  const fromEnv = process.env.VISION_SECRET_KEY;
  if (fromEnv) {
    if (!/^[0-9a-f]{64}$/i.test(fromEnv)) throw new Error("VISION_SECRET_KEY must be 64 hex characters");
    return (cached = Buffer.from(fromEnv, "hex"));
  }
  const file = path.resolve(".vision", "secret.key");
  try {
    cached = Buffer.from(fs.readFileSync(file, "utf8").trim(), "hex");
  } catch {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const fresh = crypto.randomBytes(32);
    try {
      fs.writeFileSync(file, fresh.toString("hex"), { mode: 0o600, flag: "wx" });
      cached = fresh;
    } catch {
      // Another request wrote it first: use that one.
      cached = Buffer.from(fs.readFileSync(file, "utf8").trim(), "hex");
    }
  }
  if (cached.length !== 32) throw new Error(`${file} is not a valid key`);
  return cached;
}

export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), body.toString("base64url")].join(".");
}

export function decrypt(sealed: string): string {
  const [v, iv, tag, body] = sealed.split(".");
  if (v !== "v1" || !iv || !tag || body === undefined) throw new Error("Unreadable encrypted value");
  const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(body, "base64url")), d.final()]).toString("utf8");
}

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
