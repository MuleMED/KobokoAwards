"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { useState } from "react";
import { adminAPI } from "@/lib/admin/admin-api";
import { USE_MOCK_API } from "@/lib/admin/api";
import { keys } from "@/lib/admin/hooks";
import { Icon } from "@/components/admin/ui/icon";

function safeNext(): string {
  if (typeof window === "undefined") return "/admin/dashboard";
  const next = new URLSearchParams(window.location.search).get("next") ?? "";
  return next.startsWith("/admin/") && next !== "/admin/login" ? next : "/admin/dashboard";
}

export default function LoginPage() {
  const router = useRouter();
  const client = useQueryClient();
  const [mode, setMode] = useState<"signin" | "reset">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "info"; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setMessage({ tone: "error", text: "Enter a valid email address." });
    if (mode === "signin" && !password) return setMessage({ tone: "error", text: "Enter your password." });
    setBusy(true);
    try {
      if (mode === "reset") {
        await adminAPI.requestPasswordReset(email.trim());
        setMessage({ tone: "info", text: "If that email belongs to an administrator, a reset link is on its way." });
      } else {
        const admin = await adminAPI.login(email.trim(), password);
        client.setQueryData(keys.me, admin);
        router.replace(safeNext());
      }
    } catch (err) {
      setMessage({ tone: "error", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen w-full items-center justify-center bg-on-festive-card p-gutter-lg">
      <section className="flex w-full max-w-[460px] flex-col gap-gutter-lg rounded-md border-t-4 border-festive-amber bg-surface-card p-gutter-xl sm:p-10">
        <div className="flex justify-center py-gutter-xs">
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- a full page load keeps the admin and public stylesheets apart */}
          <a href="/" className="rounded-md bg-on-festive-card px-5 py-3" aria-label="Koboko Entertainment Awards website">
            <Image src="/kea-logo.png" alt="" width={176} height={88} priority className="h-[72px] w-auto" />
          </a>
        </div>
        <div className="flex flex-col gap-gutter-xs">
          <h1 className="text-headline-lg text-on-festive-card">{mode === "signin" ? "Admin sign in" : "Reset your password"}</h1>
          <p className="text-body-sm text-muted-text">{mode === "signin" ? "Koboko Entertainment & Media Awards console." : "Enter your admin email and we will send you a reset link."}</p>
        </div>
        {USE_MOCK_API && mode === "signin" && (
          <p className="rounded-sm bg-warning-bg px-3 py-2 text-body-sm text-on-warning-bg">Demo mode: sign in with a demo admin from <code>mocks/store.ts</code> (see the README).</p>
        )}
        <form onSubmit={submit} className="flex flex-col gap-gutter-md" noValidate>
          <label className="flex flex-col gap-gutter-xs">
            <span className="text-label-md font-semibold text-on-festive-card">Email</span>
            <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-full rounded-sm border border-outline px-3.5 py-2.5 text-body-md outline-none focus:border-festive-amber focus:ring-1 focus:ring-festive-amber" />
          </label>
          {mode === "signin" && (
            <label className="flex flex-col gap-gutter-xs">
              <span className="text-label-md font-semibold text-on-festive-card">Password</span>
              <span className="relative">
                <input type={showPassword ? "text" : "password"} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-sm border border-outline px-3.5 py-2.5 pr-11 text-body-md outline-none focus:border-festive-amber focus:ring-1 focus:ring-festive-amber" />
                <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? "Hide password" : "Show password"} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-text hover:text-on-festive-card">
                  <Icon name={showPassword ? "visibility_off" : "visibility"} className="text-title-md" />
                </button>
              </span>
            </label>
          )}
          {message && <p role={message.tone === "error" ? "alert" : "status"} className={`rounded-sm px-3 py-2 text-body-sm ${message.tone === "error" ? "bg-danger-bg text-on-danger-bg" : "bg-success-bg text-on-success-bg"}`}>{message.text}</p>}
          <button type="submit" disabled={busy} className="mt-gutter-xs w-full rounded-sm bg-festive-amber px-4 py-3 text-label-md font-semibold text-on-festive-amber transition-opacity hover:opacity-90 disabled:opacity-60">
            {busy ? "Please wait…" : mode === "signin" ? "Sign in" : "Send reset link"}
          </button>
        </form>
        <div className="flex items-center justify-center gap-gutter-sm text-center text-body-sm text-muted-text">
          <button type="button" onClick={() => { setMode(mode === "signin" ? "reset" : "signin"); setMessage(null); }} className="hover:text-on-festive-card">
            {mode === "signin" ? "Forgot your password?" : "Back to sign in"}
          </button>
          <span aria-hidden="true">·</span>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- full load, so the admin stylesheet is not carried into the website */}
          <a href="/" className="hover:text-on-festive-card">Back to the website</a>
        </div>
      </section>
    </main>
  );
}
