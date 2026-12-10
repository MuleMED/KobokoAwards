import Link from "next/link";
// Unmatched URLs render here, outside the (public) layout, so load the public styles directly.
import "./(public)/globals.css";
import { VotingInfoLink } from "@/components/voting-info-link";
import { PublicShell } from "@/components/public-shell";

export default function NotFound() {
  return <PublicShell>
    <main className="not-found-page">
      <VotingInfoLink className="not-found-vote-link" openLabel="Vote now" />
      <p className="error-code">404</p>
      <h1>Page not found</h1>
      <p>Let’s get you back to the right page.</p>
      <Link href="/" className="button button-red">Return home</Link>
      <p className="lost-copy"><Link href="/contact">View contact information</Link></p>
      <strong>KOBOKO ENTERTAINMENT AWARDS</strong>
    </main>
  </PublicShell>;
}
