"use server";
import { revalidatePath } from "next/cache";
import { db } from "./db";
import { currentUser } from "./session";
import { isStatus, statusOf, PRIORITIES, DISCIPLINES } from "./status";

async function log(taskId: string, kind: string, body: string) {
  const me = await currentUser();
  await db.activity.create({ data: { taskId, kind, body, actorId: me.id } });
}
function refresh(key?: string) {
  revalidatePath("/w/[slug]", "page");
  if (key) revalidatePath(`/tasks/${key}`);
}

export async function moveTask(key: string, status: string, position?: number) {
  if (!isStatus(status)) throw new Error("Unknown status");
  const t = await db.task.findUniqueOrThrow({ where: { key } });
  await db.task.update({ where: { key }, data: { status, ...(position !== undefined ? { position } : {}) } });
  if (t.status !== status) await log(t.id, "status", `moved from ${statusOf(t.status).name} to ${statusOf(status).name}`);
  refresh(key);
}

export async function setAssignee(key: string, userId: string | null) {
  const t = await db.task.update({ where: { key }, data: { assigneeId: userId }, include: { assignee: true } });
  await log(t.id, "assignee", t.assignee ? `assigned to ${t.assignee.name}` : "removed the assignee");
  refresh(key);
}

export async function toggleReviewer(key: string, userId: string) {
  const t = await db.task.findUniqueOrThrow({ where: { key }, include: { reviewers: true } });
  const u = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (t.reviewers.some((r) => r.userId === userId)) {
    await db.reviewer.delete({ where: { taskId_userId: { taskId: t.id, userId } } });
    await log(t.id, "reviewer", `removed ${u.name} as reviewer`);
  } else {
    await db.reviewer.create({ data: { taskId: t.id, userId } });
    await log(t.id, "reviewer", `added ${u.name} as reviewer`);
  }
  refresh(key);
}

/** Posts a comment. "link: NWS-12" in the text links that task, as in Vision. */
export async function addComment(key: string, body: string) {
  const text = body.trim();
  if (!text) return;
  const t = await db.task.findUniqueOrThrow({ where: { key } });
  await log(t.id, "comment", text);
  for (const m of text.matchAll(/link:\s*([A-Z]+-\d+)/gi)) {
    const other = await db.task.findUnique({ where: { key: m[1].toUpperCase() } });
    if (other && other.id !== t.id) {
      await db.taskLink.upsert({ where: { fromId_toId: { fromId: t.id, toId: other.id } }, create: { fromId: t.id, toId: other.id }, update: {} });
      await log(t.id, "link", `linked ${other.key}`);
    }
  }
  refresh(key);
}

export async function unlinkTask(key: string, otherKey: string) {
  const [a, b] = await Promise.all([db.task.findUniqueOrThrow({ where: { key } }), db.task.findUniqueOrThrow({ where: { key: otherKey } })]);
  await db.taskLink.deleteMany({ where: { OR: [{ fromId: a.id, toId: b.id }, { fromId: b.id, toId: a.id }] } });
  await log(a.id, "link", `unlinked ${b.key}`);
  refresh(key);
}

export async function createTask(slug: string, form: FormData) {
  const title = String(form.get("title") ?? "").trim();
  if (!title) return;
  const priority = String(form.get("priority"));
  const discipline = String(form.get("discipline"));
  const due = String(form.get("due") ?? "");
  const ws = await db.workspace.update({ where: { slug }, data: { nextNumber: { increment: 1 } } });
  const me = await currentUser();
  await db.task.create({
    data: {
      key: `${ws.keyPrefix}-${ws.nextNumber - 1}`, title, workspaceId: ws.id,
      description: String(form.get("description") ?? ""),
      priority: PRIORITIES.includes(priority) ? priority : "P2",
      discipline: DISCIPLINES.includes(discipline) ? discipline : DISCIPLINES[0],
      dueDate: due ? new Date(due + "T12:00:00Z") : null,
      position: -Date.now(),
      activity: { create: { kind: "created", body: "created this task", actorId: me.id } },
    },
  });
  refresh();
}

export async function updateDescription(key: string, description: string) {
  const t = await db.task.update({ where: { key }, data: { description } });
  await log(t.id, "description", "updated the description");
  refresh(key);
}
