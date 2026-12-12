import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";

const run = promisify(execFile);

export const workdir = () => path.resolve(process.env.VISION_WORKDIR ?? ".workspaces");
export const repoDir = (chatId: string) => path.join(workdir(), chatId, "repo");
export const uploadsDir = (chatId: string) => path.join(workdir(), chatId, "uploads");

function remote(repo: string) {
  const token = process.env.GITHUB_TOKEN;
  return token ? `https://x-access-token:${token}@github.com/${repo}.git` : `https://github.com/${repo}.git`;
}

export async function git(cwd: string, ...args: string[]) {
  const { stdout } = await run("git", args, { cwd, maxBuffer: 20 * 1024 * 1024 });
  return stdout.trim();
}

/** Clones the workspace repo for this chat once, on branch task/<KEY>. */
export async function ensureCheckout(chatId: string, repo: string, branch: string) {
  const dir = repoDir(chatId);
  try {
    await fs.access(path.join(dir, ".git"));
    return dir;
  } catch {}
  await fs.mkdir(path.dirname(dir), { recursive: true });
  await run("git", ["clone", "--depth", "50", remote(repo), dir], { maxBuffer: 50 * 1024 * 1024 });
  const remoteHas = await git(dir, "ls-remote", "--heads", "origin", branch);
  if (remoteHas) {
    await git(dir, "fetch", "--depth", "50", "origin", `${branch}:${branch}`);
    await git(dir, "checkout", branch);
  } else {
    await git(dir, "checkout", "-b", branch);
  }
  await git(dir, "config", "user.name", "Vision Build");
  await git(dir, "config", "user.email", "vision-build@users.noreply.github.com");
  return dir;
}

/** Commits any changes and pushes the task branch. Never pushes main. */
export async function commitAndPush(dir: string, branch: string, message: string) {
  if (/^(main|master)$/.test(branch)) throw new Error("Refusing to push to the default branch");
  await git(dir, "add", "-A");
  const status = await git(dir, "status", "--porcelain");
  if (status) await git(dir, "commit", "-m", message);
  await git(dir, "push", "-u", "origin", branch);
}

export async function openPullRequest(repo: string, branch: string, title: string, body: string) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("GITHUB_TOKEN is not set");
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" };
  const owner = repo.split("/")[0];
  const existing = await fetch(`https://api.github.com/repos/${repo}/pulls?head=${owner}:${branch}&state=open`, { headers }).then((r) => r.json());
  if (Array.isArray(existing) && existing[0]) return existing[0] as { number: number; html_url: string; title: string };
  const repoInfo = await fetch(`https://api.github.com/repos/${repo}`, { headers }).then((r) => r.json());
  const res = await fetch(`https://api.github.com/repos/${repo}/pulls`, {
    method: "POST", headers, body: JSON.stringify({ title, body, head: branch, base: repoInfo.default_branch ?? "main" }),
  });
  if (!res.ok) throw new Error(`GitHub refused the pull request: ${res.status} ${await res.text()}`);
  return (await res.json()) as { number: number; html_url: string; title: string };
}
