import type { Metadata } from "next";
import { PublicSponsorStrip } from "@/components/public-content";
import { PageTitle, PublicShell } from "@/components/public-shell";
import { PublishedContactDetails, PublishedContactIntro, PublishedSocialLinks } from "@/components/website-profile";

export const metadata: Metadata = {
  title: "Contact",
  description: "Contact information for the Koboko Entertainment Awards.",
};

export default function ContactPage() {
  return <PublicShell active="/contact">
    <main className="contact-page">
      <PageTitle kicker="Contact">Get in touch</PageTitle>
      <section className="contact-content">
        <div className="contact-copy">
          <h2>We’d love to hear from you</h2>
          <PublishedContactIntro />
          <PublishedContactDetails />
        </div>
      </section>
      <section className="contact-connected" id="newsletter"><h2>Stay connected</h2><p>Updates and announcements will be published here.</p><PublishedSocialLinks />
        <form className="newsletter-form" aria-label="Email updates">
          <label htmlFor="newsletter-email">Subscribe</label>
          <input id="newsletter-email" type="email" placeholder="Email updates are not available yet" disabled />
          <button type="button" disabled title="Email updates are not available yet">Subscribe</button>
        </form>
      </section>
      <PublicSponsorStrip />
    </main>
  </PublicShell>;
}
