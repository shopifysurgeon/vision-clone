import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// The app's one secret key (32 bytes). It encrypts stored tokens and signs session cookies.
// It comes from VISION_SECRET_KEY (64 hex characters) if set; otherwise one is generated
// on first run into .vision/secret.key (gitignored). Losing that file means every
// connection has to be made again and everyone is signed out.
// Kept free of "server-only" so the middleware can import it too.
let cached: Buffer | null = null;

export function secretKey(): Buffer {
  if (cached) return cached;
  const fromEnv = process.env.VISION_SECRET_KEY;
  if (fromEnv) {
    if (!/^[0-9a-f]{64}$/i.test(fromEnv)) throw new Error("VISION_SECRET_KEY must be 64 hex characters");
    return (cached = Buffer.from(fromEnv, "hex"));
  }
  const file = path.resolve(".vision", "secret.key");
  let key: Buffer;
  try {
    key = Buffer.from(fs.readFileSync(file, "utf8").trim(), "hex");
  } catch {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const fresh = crypto.randomBytes(32);
    try {
      fs.writeFileSync(file, fresh.toString("hex"), { mode: 0o600, flag: "wx" });
      key = fresh;
    } catch {
      // Another request wrote it first: use that one.
      key = Buffer.from(fs.readFileSync(file, "utf8").trim(), "hex");
    }
  }
  if (key.length !== 32) throw new Error(`${file} is not a valid key`);
  return (cached = key);
}

/** A separate key for one purpose, so the session-signing key is never the encryption key. */
export function derivedKey(purpose: string): Buffer {
  return crypto.createHmac("sha256", secretKey()).update(`vision-clone:${purpose}`).digest();
}
