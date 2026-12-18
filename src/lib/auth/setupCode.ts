import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// While no owner exists, /setup asks for a one-time code that only someone with access to
// the server can read: it is printed in the terminal running the app and saved in
// .vision/setup-code. That way a stranger who finds the tunnel address first can't claim
// the app. The file is deleted once the owner is created.
const file = () => path.resolve(".vision", "setup-code");

export function setupCode(): string {
  try {
    const code = fs.readFileSync(file(), "utf8").trim();
    if (code) return code;
  } catch {}
  fs.mkdirSync(path.dirname(file()), { recursive: true, mode: 0o700 });
  const code = crypto.randomBytes(5).toString("hex").toUpperCase().replace(/(.{5})/, "$1-");
  try {
    fs.writeFileSync(file(), code, { mode: 0o600, flag: "wx" });
  } catch {
    return fs.readFileSync(file(), "utf8").trim();
  }
  return code;
}

export function announceSetupCode() {
  const code = setupCode();
  console.log(`\n  Vision Clone first-run setup code: ${code}\n  (also saved in ${file()})\n`);
}

export function setupCodeMatches(given: string) {
  const want = Buffer.from(setupCode().replace(/-/g, ""));
  const got = Buffer.from(given.trim().toUpperCase().replace(/[-\s]/g, ""));
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

export function clearSetupCode() {
  fs.rmSync(file(), { force: true });
}
