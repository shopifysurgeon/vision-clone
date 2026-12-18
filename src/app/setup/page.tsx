import { redirect } from "next/navigation";
import { SetupForm } from "@/components/AuthForms";
import { ownerExists } from "@/lib/auth/session";
import { announceSetupCode } from "@/lib/auth/setupCode";

export const dynamic = "force-dynamic";

/** First run only: once the owner exists this page just sends people to sign in. */
export default async function SetupPage() {
  if (await ownerExists()) redirect("/login");
  announceSetupCode();
  return (
    <div className="mx-auto mt-16 max-w-sm">
      <h1 className="mb-1 text-2xl font-bold">Set up your account</h1>
      <p className="mb-6 text-sm text-mute">
        Vision Clone has one account, yours. Enter the setup code from the terminal running the app
        (also in <code>.vision/setup-code</code>), then choose your sign-in email and password.
      </p>
      <SetupForm />
    </div>
  );
}
