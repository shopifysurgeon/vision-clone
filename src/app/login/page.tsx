import { redirect } from "next/navigation";
import { LoginForm } from "@/components/AuthForms";
import { ownerExists } from "@/lib/auth/session";
import { safeReturn } from "@/lib/integrations/oauthState";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (!(await ownerExists())) redirect("/setup");
  const { next } = await searchParams;
  return (
    <div className="mx-auto mt-16 max-w-sm">
      <h1 className="mb-1 text-2xl font-bold">Sign in</h1>
      <p className="mb-6 text-sm text-mute">This Vision Clone is private to its owner.</p>
      <LoginForm next={safeReturn(next ?? null, "/")} />
    </div>
  );
}
