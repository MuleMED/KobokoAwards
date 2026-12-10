import type { Metadata } from "next";
import Image from "next/image";
import { AboutFAQs, PublicSponsorStrip } from "@/components/public-content";
import { PublicShell } from "@/components/public-shell";
import { PublishedAboutIntro, PublishedMission, WhatsAppChannelSection } from "@/components/website-profile";
import { VotingSchedule } from "@/components/home-featured";

export const metadata: Metadata = {
  title: "About",
  description: "Learn about the Koboko Entertainment Awards and its purpose.",
};

const purposes = [
  { title: "Recognize", text: "Honour outstanding talent, creativity and achievement in the entertainment industry." },
  { title: "Empower", text: "Support emerging artists and creatives as they develop their work." },
  { title: "Celebrate", text: "Showcase the music, arts and culture that bring our communities together." },
  { title: "Preserve", text: "Promote and protect cultural heritage through music, arts and creative expression." },
];

export default function AboutPage() {
  return <PublicShell active="/about">
    <main className="about-page">
      <section className="about-title-band">
        <p>Music | Film | Comedy | Fashion | Dance</p>
        <h1>Koboko&apos;s Biggest Night in Entertainment</h1>
      </section>
      <PublishedAboutIntro />

      <section className="about-stage" aria-label="Live performance">
        <Image src="/hero_image.png" alt="Live performance at a music event" fill sizes="100vw" />
        <div><p className="eyebrow">Koboko Entertainment Awards 2026</p><h2>Nominations and voting platform.</h2></div>
      </section>

      <PublishedMission />

      <section className="purpose-section section-light" aria-labelledby="purpose-title">
        <div className="purpose-panel">
          <h2 id="purpose-title">Our purpose</h2>
          <div className="purpose-grid">{purposes.map((item) => <article key={item.title} className="purpose-card"><h3>{item.title}</h3><p>{item.text}</p></article>)}</div>
        </div>
      </section>

      <WhatsAppChannelSection />

      <section className="faq-section" aria-labelledby="faq-title">
        <div className="faq-heading"><p className="eyebrow">Questions and answers</p><h2 id="faq-title">Frequently asked questions</h2><p>Find answers about the Koboko Entertainment Awards.</p></div>
        <AboutFAQs />
      </section>
      <VotingSchedule />
      <PublicSponsorStrip />
    </main>
  </PublicShell>;
}
