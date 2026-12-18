import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();

const people = [
  { name: "Alex Lee", handle: "alex", color: "#4b6bdc" },
  { name: "Sam Kim", handle: "sam", color: "#1f9d6a" },
  { name: "Riya Patel", handle: "riya", color: "#c0612b" },
  { name: "Jo Moreno", handle: "jo", color: "#7a4bdc" },
];

type Seed = { n: number; t: string; s: string; p: string; d: string; a?: string; due?: string; desc?: string; prs?: [number, string, string][]; rv?: string[]; type?: string };
const tasks: Seed[] = [
  { n: 12, t: "Author pages: replace bio drawer with a page per author", s: "todo", p: "P2", d: "UI development", a: "riya", due: "2026-12-19", desc: "Each blog author gets a page at /pages/authors/<name> with photo, bio and their articles.\n\nFigma: https://www.figma.com/design/example/Blog?node-id=1-2" },
  { n: 15, t: "Blog listing: show author name under each article", s: "backlog", p: "P3", d: "UI development", desc: "Small follow-up to author pages." },
  { n: 18, t: "Search results page says no results when only articles match", s: "prog", p: "P1", d: "UI development", a: "sam", due: "2026-12-15", type: "bug", desc: "Searching a phrase shows articles in the fly-out, but View all results shows nothing. We meant to hide FAQs, not all articles.", prs: [[41, "NWS-18 Show article results on search page", "open"]], rv: ["alex"] },
  { n: 21, t: "Evergreen landing page: three variants from Figma", s: "prog", p: "P2", d: "Design", a: "alex", due: "2026-12-22", desc: "Build User-led, Expert-led and Free gift variants. Content edits happen in the theme editor, so template JSON must ship too.", prs: [[38, "NWS-21 Landing page sections", "open"], [35, "NWS-21 First draft", "closed"]] },
  { n: 24, t: "Update hero images on three product pages", s: "rfr", p: "P1", d: "UI development", a: "jo", due: "2026-12-12", desc: "New hero photos from the shoot. Swap on the three bundle PDPs.", prs: [[43, "NWS-24 Hero images", "open"]], rv: ["sam"] },
  { n: 27, t: "Price mismatch between landing page and product card", s: "rfr", p: "P1", d: "QA", a: "sam", type: "bug", desc: "Compare-at price shows on the card but not on the landing page block." },
  { n: 30, t: "Investigate holiday sale page speed", s: "todo", p: "P2", d: "UX research", due: "2026-12-18", desc: "Largest paint is 4.1s on mobile. Find the heaviest sections." },
  { n: 33, t: "FAQ page: search by tag needs storefront API", s: "todo", p: "P2", d: "UI development", a: "jo" },
  { n: 9, t: "Cart drawer: free shipping progress bar", s: "ship", p: "P2", d: "UI development", a: "riya", prs: [[30, "NWS-9 Shipping bar", "merged"]], rv: ["alex"] },
  { n: 6, t: "Waiting on new brand fonts from client", s: "blocked", p: "P3", d: "Design", a: "alex" },
  { n: 3, t: "Set up preview theme and Theme Access", s: "done", p: "P2", d: "UI development", a: "sam" },
];

async function main() {
  await db.$transaction([db.authSession.deleteMany(), db.owner.deleteMany(), db.plan.deleteMany(), db.activity.deleteMany(), db.pullRequest.deleteMany(), db.taskLink.deleteMany(), db.reviewer.deleteMany(), db.task.deleteMany(), db.member.deleteMany(), db.workspace.deleteMany(), db.user.deleteMany()]);
  const users: Record<string, Awaited<ReturnType<typeof db.user.create>>> = Object.fromEntries(await Promise.all(people.map(async (p) => [p.handle, await db.user.create({ data: p })])));
  const ws = await db.workspace.create({
    data: { slug: "northwind", name: "Northwind Supply", keyPrefix: "NWS", nextNumber: 34, description: "Sample client store workspace. Shopify theme work.", repo: "shopifysurgeon/vision-clone-sandbox-theme" },
  });
  for (const u of Object.values(users)) await db.member.create({ data: { userId: u.id, workspaceId: ws.id, role: u.handle === "alex" ? "lead" : "developer" } });
  const byN: Record<number, string> = {};
  for (const [i, t] of tasks.entries()) {
    const key = `NWS-${t.n}`;
    const task = await db.task.create({
      data: {
        key, title: t.t, status: t.s, priority: t.p, discipline: t.d, type: t.type ?? "feature", description: t.desc ?? "", position: i,
        dueDate: t.due ? new Date(t.due + "T12:00:00Z") : null, workspaceId: ws.id, assigneeId: t.a ? users[t.a].id : null,
        activity: { create: [{ kind: "created", body: "created this task", actorId: users.jo.id }] },
        pullRequests: { create: (t.prs ?? []).map(([number, title, state]) => ({ repo: "vision-clone-sandbox-theme", number, title, state, url: `https://github.com/shopifysurgeon/vision-clone-sandbox-theme/pull/${number}` })) },
        reviewers: { create: (t.rv ?? []).map((h) => ({ userId: users[h].id })) },
      },
    });
    byN[t.n] = task.id;
  }
  await db.taskLink.create({ data: { fromId: byN[12], toId: byN[15] } });
  console.log(`Seeded ${tasks.length} tasks in ${ws.name}`);
}
main().finally(() => db.$disconnect());
