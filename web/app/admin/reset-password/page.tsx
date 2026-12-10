"use client";

import Image from "next/image";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { adminAPI } from "@/lib/admin/admin-api";

const input = "w-full rounded-sm border border-outline px-3.5 py-2.5 text-body-md outline-none focus:border-festive-amber focus:ring-1 focus:ring-festive-amber";

/** Opened from a password-reset or invitation email: choose a new password. */
function ResetForm() {
  const token = useSearchParams().get("token") ?? "";
  const [password, setPassword] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    if (password.length < 12) return setError("Use at least 12 characters.");
    if (password !== repeat) return setError("The two passwords do not match.");
    setBusy(true);
    try {
      await adminAPI.confirmPasswordReset(token, password);
      setDone(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!token) return <p role="alert" className="rounded-sm bg-danger-bg px-3 py-2 text-body-sm text-on-danger-bg">This link is incomplete. Open the link from your email again, or ask for a new one on the sign-in page.</p>;
  if (done) return <div className="flex flex-col gap-gutter-md">
    <p role="status" className="rounded-sm bg-success-bg px-3 py-2 text-body-sm text-on-success-bg">Your password is set. You can sign in now.</p>
    <Link href="/admin/login" className="w-full rounded-sm bg-festive-amber px-4 py-3 text-center text-label-md font-semibold text-on-festive-amber">Go to sign in</Link>
  </div>;
  return (
    <form onSubmit={submit} className="flex flex-col gap-gutter-md" noValidate>
      <label className="flex flex-col gap-gutter-xs">
        <span className="text-label-md font-semibold text-on-festive-card">New password</span>
        <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={input} />
        <span className="text-body-sm text-muted-text">At least 12 characters.</span>
      </label>
      <label className="flex flex-col gap-gutter-xs">
        <span className="text-label-md font-semibold text-on-festive-card">Repeat the password</span>
        <input type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} className={input} />
      </label>
      {error && <p role="alert" className="rounded-sm bg-danger-bg px-3 py-2 text-body-sm text-on-danger-bg">{error}</p>}
      <button type="submit" disabled={busy} className="mt-gutter-xs w-full rounded-sm bg-festive-amber px-4 py-3 text-label-md font-semibold text-on-festive-amber transition-opacity hover:opacity-90 disabled:opacity-60">
        {busy ? "Please wait…" : "Set password"}
      </button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <main className="flex min-h-screen w-full items-center justify-center bg-on-festive-card p-gutter-lg">
      <section className="flex w-full max-w-[460px] flex-col gap-gutter-lg rounded-md border-t-4 border-festive-amber bg-surface-card p-gutter-xl sm:p-10">
        <div className="flex justify-center py-gutter-xs">
          <span className="rounded-md bg-on-festive-card px-5 py-3"><Image src="/kea-logo.png" alt="Koboko Entertainment Awards" width={176} height={88} priority className="h-[72px] w-auto" /></span>
        </div>
        <div className="flex flex-col gap-gutter-xs">
          <h1 className="text-headline-lg text-on-festive-card">Choose your password</h1>
          <p className="text-body-sm text-muted-text">For the Koboko Entertainment Awards admin console.</p>
        </div>
        <Suspense fallback={null}><ResetForm /></Suspense>
      </section>
    </main>
  );
}
