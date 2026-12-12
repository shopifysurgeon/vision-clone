import { db } from "./db";
import { statusOf } from "./status";

/** Everything the chats may know about a task, as plain text for the prompt. */
export async function taskContext(key: string) {
  const t = await db.task.findUniqueOrThrow({
    where: { key },
    include: {
      workspace: { include: { members: { include: { user: true } } } },
      assignee: true, reviewers: { include: { user: true } }, pullRequests: true, plans: true,
      activity: { include: { actor: true }, orderBy: { createdAt: "asc" } },
      linksFrom: { include: { to: true } }, linksTo: { include: { from: true } },
    },
  });
  const links = [...t.linksFrom.map((l) => l.to), ...t.linksTo.map((l) => l.from)];
  const text = [
    `Task ${t.key}: ${t.title}`,
    `Workspace: ${t.workspace.name}${t.workspace.repo ? ` (theme repo ${t.workspace.repo})` : ""}`,
    `Status: ${statusOf(t.status).name} · Priority: ${t.priority} · Type: ${t.type} · Discipline: ${t.discipline}`,
    `Assignee: ${t.assignee?.name ?? "none"} · Reviewers: ${t.reviewers.map((r) => r.user.name).join(", ") || "none"}`,
    `Due: ${t.dueDate?.toISOString().slice(0, 10) ?? "none"} · Release: ${t.release ?? "none"}`,
    `Team members: ${t.workspace.members.map((m) => `${m.user.name} (${m.role})`).join(", ")}`,
    "",
    "Description:", t.description || "(empty)",
    "",
    "Linked tasks:", ...(links.length ? links.map((l) => `- ${l.key} ${l.title} [${statusOf(l.status).name}]`) : ["(none)"]),
    "",
    "Pull requests:", ...(t.pullRequests.length ? t.pullRequests.map((p) => `- ${p.repo}#${p.number} [${p.state}] ${p.title}`) : ["(none)"]),
    "",
    "Plans:", ...(t.plans.length ? t.plans.map((p) => `- ${p.path}`) : ["(none)"]),
    "",
    "Activity, oldest first:",
    ...t.activity.map((a) => `- ${a.createdAt.toISOString().slice(0, 10)} ${a.actor?.name ?? a.actorName ?? "Vision"}: ${a.kind === "comment" ? `commented: ${a.body}` : a.body}`),
  ].join("\n");
  return { task: t, text, people: t.workspace.members.map((m) => m.user) };
}
