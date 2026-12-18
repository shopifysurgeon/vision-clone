import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import "./globals.css";
import { SESSION_COOKIE } from "@/lib/auth/cookie";
import { validSession } from "@/lib/auth/session";
import { logout } from "@/lib/auth/actions";

export const metadata: Metadata = { title: "Vision Clone", description: "AI PM dashboard for Shopify theme work" };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const signedIn = await validSession((await cookies()).get(SESSION_COOKIE)?.value);
  return (
    <html lang="en">
      <body className="min-h-screen font-sans antialiased">
        <header className="flex items-center gap-6 border-b border-line bg-card px-6 py-3">
          <Link href="/" className="flex items-center gap-2 text-xl font-bold">
            <span className="grid size-6 place-items-center rounded-full border-[3px] border-ink"><span className="size-2 rounded-full bg-ink" /></span>
            Vision
          </Link>
          {signedIn && (
            <>
              <nav className="flex gap-5 text-sm text-mute">
                <Link href="/" className="font-semibold text-ink">Teams</Link>
                <Link href="/settings" className="hover:text-ink">Settings</Link>
              </nav>
              <form action={logout} className="ml-auto">
                <button className="text-sm text-mute hover:text-ink">Sign out</button>
              </form>
            </>
          )}
        </header>
        <main className="mx-auto max-w-[1500px] px-6 pb-16 pt-5">{children}</main>
      </body>
    </html>
  );
}
