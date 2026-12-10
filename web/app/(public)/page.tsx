import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { HomeJournalSection, HomePartnerMarquee, PublicSponsorStrip } from "@/components/public-content";
import { HomeHeroVideo, HomeVotingBoard } from "@/components/home-featured";
import { HomeHeroIntro, HomeMissionBlock, ContactPromo } from "@/components/website-profile";
import { PublicShell } from "@/components/public-shell";
import { VotingInfoLink } from "@/components/voting-info-link";

export const metadata: Metadata = {
  title: { absolute: "Koboko Entertainment Awards" },
  description: "A platform celebrating creative talent in the Salia Musala community.",
};

export default function HomePage() {
  return <PublicShell>
    <main>
      <section className="home-hero" aria-label="Koboko Entertainment Awards featured video">
        <HomeHeroVideo />
      </section>

      <HomeHeroIntro />

      <section className="home-featured" aria-label="Featured KEA coverage">
        <HomePartnerMarquee />

        <div className="home-feature-grid" aria-label="Featured sections">
          <Link className="home-feature home-feature-awards" href="/awards">
            <Image src="/awards-stage.jpg" alt="Koboko Entertainment Awards stage" fill sizes="(max-width: 760px) 100vw, 50vw" />
            <span className="home-feature-copy"><strong>Explore the 2026 awards</strong><span>View awards</span></span>
          </Link>
          <Link className="home-feature home-feature-stories" href="/stories">
            <Image src="/awards-audience.jpg" alt="Guests at an awards event" fill sizes="(max-width: 760px) 100vw, 25vw" />
            <span className="home-feature-copy"><strong>Stories and updates</strong><span>Read KEA stories</span></span>
          </Link>
          <VotingInfoLink className="home-feature home-feature-vote" openLabel={<span className="home-feature-copy"><strong>VOTE NOW</strong><span>Voting is open</span></span>}
            closedLabel={<span className="home-feature-copy"><strong>VOTING CLOSED</strong><span>Voting is closed</span></span>}>
            <span className="home-feature-copy"><strong>HOW TO VOTE</strong><span>Voting information</span></span>
          </VotingInfoLink>
        </div>
      </section>

      <HomeVotingBoard />

      <HomeMissionBlock />

      <HomeJournalSection />
      <PublicSponsorStrip />

      <ContactPromo />
    </main>
  </PublicShell>;
}
