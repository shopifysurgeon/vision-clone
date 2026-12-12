export const STATUSES = [
  { id: "backlog", name: "Backlog", color: "#9a9aa3", collapsed: true },
  { id: "todo", name: "To do", color: "#4b6bdc" },
  { id: "prog", name: "In progress", color: "#e39b1b" },
  { id: "rfr", name: "Ready for review", color: "#7a4bdc" },
  { id: "rev", name: "In review", color: "#c03fd9" },
  { id: "ship", name: "Ready to ship", color: "#1f9d6a", collapsed: true },
  { id: "blocked", name: "Blocked", color: "#d93f3f", collapsed: true },
  { id: "done", name: "Done", color: "#5a5a62", collapsed: true },
] as const;
export type StatusId = (typeof STATUSES)[number]["id"];
export const statusOf = (id: string) => STATUSES.find((s) => s.id === id) ?? STATUSES[1];
export const isStatus = (id: string): id is StatusId => STATUSES.some((s) => s.id === id);
export const DISCIPLINES = ["UI development", "Design", "UX research", "QA"];
export const PRIORITIES = ["P0", "P1", "P2", "P3"];
