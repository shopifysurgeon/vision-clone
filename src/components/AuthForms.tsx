"use client";
import { useActionState } from "react";
import { login, setup, type FormState } from "@/lib/auth/actions";

const input = "w-full rounded-md border border-line bg-card px-3 py-2 outline-none focus:border-ink";

function Field({ label, ...props }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium">{label}</span>
      <input className={input} required {...props} />
    </label>
  );
}

function Submit({ pending, children }: { pending: boolean; children: React.ReactNode }) {
  return (
    <button disabled={pending} className="w-full rounded-md bg-ink px-4 py-2 font-semibold text-white disabled:opacity-60">
      {pending ? "One moment…" : children}
    </button>
  );
}

const Error = ({ state }: { state: FormState }) =>
  state?.error ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.error}</p> : null;

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(login, undefined);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      <Field label="Email" name="email" type="email" autoComplete="username" autoFocus defaultValue={state?.values?.email} />
      <Field label="Password" name="password" type="password" autoComplete="current-password" />
      <Error state={state} />
      <Submit pending={pending}>Sign in</Submit>
    </form>
  );
}

export function SetupForm() {
  const [state, action, pending] = useActionState(setup, undefined);
  return (
    <form action={action} className="space-y-4">
      <Field label="Setup code" name="code" autoComplete="off" placeholder="XXXXX-XXXXX" autoFocus defaultValue={state?.values?.code} />
      <Field label="Your name" name="name" autoComplete="name" defaultValue={state?.values?.name} />
      <Field label="Email" name="email" type="email" autoComplete="username" defaultValue={state?.values?.email} />
      <Field label="Password (12 characters or more)" name="password" type="password" autoComplete="new-password" minLength={12} />
      <Field label="Password again" name="confirm" type="password" autoComplete="new-password" minLength={12} />
      <Error state={state} />
      <Submit pending={pending}>Create my account</Submit>
    </form>
  );
}
