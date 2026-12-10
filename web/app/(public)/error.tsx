"use client";

import Link from "next/link";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main className="site-error" role="alert">
    <p className="error-code">Something went wrong</p>
    <h1>This page could not load.</h1>
    <p>Please try again. If the problem continues, return to the home page.</p>
    <button className="button button-red" onClick={() => reset()}>Try again</button>
    <Link href="/">Return home</Link>
  </main>;
}
