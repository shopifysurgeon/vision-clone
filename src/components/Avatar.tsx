export function Avatar({ user, size = 24 }: { user?: { name: string; color: string } | null; size?: number }) {
  if (!user) return null;
  const initials = user.name.split(" ").map((p) => p[0]).join("").slice(0, 2);
  return (
    <span title={user.name} className="inline-grid shrink-0 place-items-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, background: user.color, fontSize: size * 0.42 }}>{initials}</span>
  );
}
export function StatusPill({ name, color }: { name: string; color: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-card px-2.5 py-0.5 text-[13px] font-medium">
      <span className="size-[7px] rounded-full" style={{ background: color }} />{name}
    </span>
  );
}
