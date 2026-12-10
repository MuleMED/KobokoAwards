"use client";

import Image from "next/image";
import Link from "next/link";
import { VotingInfoLink } from "@/components/voting-info-link";
import { useQuery } from "@tanstack/react-query";
import { publicAPI, type PublicSiteContent } from "@/lib/public-api";

export type WebsiteProfile = {
  announcement_text: string;
  homepage_heading: string;
  homepage_tagline: string;
  community_name: string;
  community_description: string;
  mission_heading: string;
  mission_copy: string;
  telephone: string;
  mobile: string;
  homepage_contact_heading: string;
  homepage_contact_copy: string;
  about_intro_heading: string;
  about_intro_copy: string;
  facebook_url: string;
  instagram_url: string;
  youtube_url: string;
  tiktok_url: string;
  x_url: string;
  whatsapp_channel_url: string;
  whatsapp_channel_text: string;
};

const defaultWebsiteProfile: WebsiteProfile = {
  announcement_text: "",
  homepage_heading: "Koboko Entertainment Awards",
  homepage_tagline: "Koboko's Biggest Night in Entertainment · Music | Film | Comedy | Fashion | Dance",
  community_name: "Salia Musala",
  community_description: "one cross-border Kakwa community across Uganda, South Sudan and the DR Congo, celebrated together on one stage.",
  mission_heading: "Koboko's biggest night in entertainment",
  mission_copy: "The Koboko Entertainment Awards celebrate the music, film, comedy, fashion and dance of Salia Musala, the Kakwa community that spans Uganda, South Sudan and the DR Congo. Nominees come from all three countries, and fans everywhere get a fair, open way to have their say.",
  telephone: "",
  mobile: "",
  homepage_contact_heading: "Get in touch",
  homepage_contact_copy: "For partnership, sponsorship and ticket enquiries, contact KEA.",
  about_intro_heading: "About KEA",
  about_intro_copy: "The Koboko Entertainment Awards (KEA) is Koboko's biggest night in entertainment, honouring talent across music, film, comedy, fashion and dance. Its nominees come from the Kakwa communities of Uganda, South Sudan and the DR Congo. Together they are Salia Musala, one community across three countries, and KEA brings them to one stage.\n\nThis website is the official nominations and voting platform for the Koboko Entertainment Awards 2026. Fans vote with a Google account, one vote per category every 24 hours, and KEA publishes the results once they are confirmed.",
  facebook_url: "",
  instagram_url: "",
  youtube_url: "",
  tiktok_url: "",
  x_url: "",
  whatsapp_channel_url: "https://whatsapp.com/channel/0029VbEcsXc6xCSP0bTsSm0D",
  whatsapp_channel_text: "Follow the Koboko Entertainment Awards 🏆 channel on WhatsApp",
};

function useWebsiteProfile() {
  return useQuery({
    queryKey: ["public", "website-profile"],
    queryFn: async (): Promise<WebsiteProfile> => {
      const items: PublicSiteContent[] = await publicAPI.globalContent();
      const record = items.find((item) => item.content_key === "public.profile");
      if (!record || !record.body || typeof record.body !== "object" || Array.isArray(record.body)) return defaultWebsiteProfile;
      const body = record.body as Record<string, unknown>;
      return Object.fromEntries(Object.keys(defaultWebsiteProfile).map((key) => {
        const val = typeof body[key] === "string" ? (body[key] as string).trim() : "";
        return [key, val || (defaultWebsiteProfile as Record<string, string>)[key]];
      })) as unknown as WebsiteProfile;
    },
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}

const galleryLeft = ["/awards-stage.jpg", "/awards-audience.jpg", "/hero_image.png"];
const galleryRight = ["/abouta-image.png", "/hero_image.png", "/awards-audience.jpg"];

function MovingGalleryColumn({ images, direction }: { images: string[]; direction: "up" | "down" }) {
  return <div className={`mission-gallery-column mission-gallery-${direction}`}>
    <div className="mission-gallery-track" aria-hidden="true">
      {[...images, ...images].map((src, index) => <figure key={`${src}-${index}`}><Image src={src} alt="" fill sizes="(max-width: 760px) 45vw, 22vw" /></figure>)}
    </div>
  </div>;
}

export function HomeHeroIntro() {
  const profile = useWebsiteProfile();
  const copy = profile.data ?? defaultWebsiteProfile;
  return <section className="home-hero-intro" aria-labelledby="home-title">
    <div><h1 id="home-title">{copy.homepage_heading}</h1><p>{copy.homepage_tagline}</p></div>
    <div className="hero-actions"><Link href="/awards" className="button button-red">Explore the awards</Link><VotingInfoLink className="hero-secondary-link" openLabel="Vote now" /></div>
  </section>;
}

export function PublishedAnnouncementBar() {
  const profile = useWebsiteProfile();
  if (!profile.data?.announcement_text) return null;
  return <div className="announcement-wrap"><Link className="announcement-bar" href="/awards">{profile.data.announcement_text}</Link></div>;
}

export function HomeMissionBlock() {
  const profile = useWebsiteProfile();
  const copy = profile.data ?? defaultWebsiteProfile;
  if (!copy.mission_copy) return null;
  return <section className="home-mission" aria-labelledby="home-mission-title">
    <div className="home-mission-copy"><h2 id="home-mission-title">{copy.mission_heading}</h2><p>{copy.mission_copy}</p>
      <p className="mission-community"><strong>{copy.community_name}</strong> — {copy.community_description}</p><Link href="/about" className="text-link">About the awards</Link></div>
    <div className="mission-gallery" role="img" aria-label="Performances and audiences at Koboko Entertainment Awards">
      <MovingGalleryColumn images={galleryLeft} direction="up" /><MovingGalleryColumn images={galleryRight} direction="down" />
    </div>
  </section>;
}

export function PublishedMission() {
  const profile = useWebsiteProfile();
  const copy = profile.data ?? defaultWebsiteProfile;
  if (!copy.mission_copy) return null;
  return <section className="mission-section" aria-labelledby="mission-title"><div><h2 id="mission-title">{copy.mission_heading}</h2></div>
    <div><p className="mission-pending">{copy.mission_copy}</p><p>{copy.community_name} — {copy.community_description}</p></div></section>;
}

export function PublishedAboutIntro() {
  const profile = useWebsiteProfile();
  const copy = profile.data ?? defaultWebsiteProfile;
  if (!copy.about_intro_copy) return null;
  return <section className="about-intro"><div className="about-copy"><h2>{copy.about_intro_heading}</h2>
    {copy.about_intro_copy.split(/(?:\n|\\n)\s*(?:\n|\\n)/).filter(Boolean).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
  </div><figure className="about-photo"><Image src="/abouta-image.png" alt="Gold microphone and guitar" fill priority sizes="(max-width: 760px) 100vw, 44vw" /></figure></section>;
}

export function PublishedContactDetails() {
  const profile = useWebsiteProfile();
  const copy = profile.data ?? defaultWebsiteProfile;
  const numbers = [["Telephone", copy.telephone], ["Mobile", copy.mobile]].filter((entry) => entry[1].trim());
  return <div className="contact-details" aria-live="polite"><h3>Contact information</h3>
    {numbers.length ? numbers.map(([label, number]) => <p key={label}>{label}: <a href={`tel:${number.replaceAll(" ", "")}`}>{number}</a></p>) : <p>Contact information is not currently published.</p>}
  </div>;
}

export function PublishedContactIntro() {
  const profile = useWebsiteProfile();
  const copy = profile.data?.homepage_contact_copy;
  return copy ? <p>{copy}</p> : null;
}

function safeHttpURL(value: string) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

export function WhatsAppChannelLink({ className = "whatsapp-channel", label }: { className?: string; label?: string }) {
  const profile = useWebsiteProfile();
  const copy = profile.data ?? defaultWebsiteProfile;
  const href = safeHttpURL(copy.whatsapp_channel_url);
  if (!href) return null;
  return <a className={className} href={href} target="_blank" rel="noopener noreferrer">
    <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3Z"/></svg>
    <span>{label ?? copy.whatsapp_channel_text}</span>
  </a>;
}

/** The navbar's gold call to action for the configured official WhatsApp Channel invitation. */
export function WhatsAppChannelCTA() {
  const profile = useWebsiteProfile();
  const href = safeHttpURL((profile.data ?? defaultWebsiteProfile).whatsapp_channel_url);
  if (!href) return null;
  return <a className="whatsapp-cta" href={href} target="_blank" rel="noopener noreferrer">
    <span>WhatsApp Channel</span>
    <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15"><path fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>
    <span className="sr-only">(opens in a new tab)</span>
  </a>;
}

const SOCIAL_ICONS: { key: keyof WebsiteProfile; label: string; path: string }[] = [
  { key: "instagram_url", label: "Instagram", path: "M12 7.4a4.6 4.6 0 1 0 0 9.2 4.6 4.6 0 0 0 0-9.2Zm0 7.6a3 3 0 1 1 0-6 3 3 0 0 1 0 6Zm5.9-7.8a1.1 1.1 0 1 1-2.2 0 1.1 1.1 0 0 1 2.2 0ZM21 8.3c-.1-1.5-.4-2.8-1.5-3.8S17.2 3.1 15.7 3c-1.5-.1-6-.1-7.5 0-1.5.1-2.8.4-3.8 1.5S3.1 6.8 3 8.3c-.1 1.5-.1 6 0 7.5.1 1.5.4 2.8 1.5 3.8s2.3 1.4 3.8 1.5c1.5.1 6 .1 7.5 0 1.5-.1 2.8-.4 3.8-1.5s1.4-2.3 1.5-3.8c.1-1.5.1-6 0-7.5Zm-2 9.1a3 3 0 0 1-1.7 1.7c-1.2.5-4 .4-5.3.4s-4.1.1-5.3-.4a3 3 0 0 1-1.7-1.7c-.5-1.2-.4-4-.4-5.3s-.1-4.1.4-5.3a3 3 0 0 1 1.7-1.7C7.9 4.6 10.7 4.7 12 4.7s4.1-.1 5.3.4a3 3 0 0 1 1.7 1.7c.5 1.2.4 4 .4 5.3s.1 4.1-.4 5.3Z" },
  { key: "facebook_url", label: "Facebook", path: "M14 13.5h2.5l1-4H14v-2c0-1 0-2 2-2h1.5V2.1A28 28 0 0 0 14.6 2C11.9 2 10 3.7 10 6.7v2.8H7v4h3V22h4v-8.5Z" },
  { key: "tiktok_url", label: "TikTok", path: "M16.6 5.8A4.3 4.3 0 0 1 15.5 3h-3.1v12.4a2.6 2.6 0 1 1-2.6-2.6c.3 0 .5 0 .8.1V9.7a5.7 5.7 0 1 0 4.9 5.7V9a7.4 7.4 0 0 0 4.3 1.4V7.3s-1.9.1-3.2-1.5Z" },
  { key: "x_url", label: "X", path: "M17.8 3h3.1l-6.7 7.6L22 21h-6.2l-4.8-6.3L5.5 21H2.4l7.2-8.2L2 3h6.3l4.4 5.8L17.8 3Zm-1.1 16.2h1.7L7.4 4.7H5.6l11.1 14.5Z" },
  { key: "youtube_url", label: "YouTube", path: "M21.6 7.2a2.5 2.5 0 0 0-1.8-1.8C18.3 5 12 5 12 5s-6.3 0-7.8.4A2.5 2.5 0 0 0 2.4 7.2C2 8.8 2 12 2 12s0 3.2.4 4.8a2.5 2.5 0 0 0 1.8 1.8C5.7 19 12 19 12 19s6.3 0 7.8-.4a2.5 2.5 0 0 0 1.8-1.8c.4-1.6.4-4.8.4-4.8s0-3.2-.4-4.8ZM10 15V9l5.2 3L10 15Z" },
  { key: "whatsapp_channel_url", label: "WhatsApp", path: "M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.3 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3Z" },
];

/** Instagram, Facebook, TikTok, X, YouTube and WhatsApp icons. An icon only appears once its URL is configured. */
export function SocialIconLinks({ className = "social-icons" }: { className?: string }) {
  const profile = useWebsiteProfile();
  const copy = profile.data ?? defaultWebsiteProfile;
  const links = SOCIAL_ICONS.flatMap((icon) => {
    const href = safeHttpURL(copy[icon.key]);
    return href ? [{ ...icon, href }] : [];
  });
  if (!links.length) return null;
  return <nav className={className} aria-label="KEA on social media">
    {links.map((link) => <a key={link.key} href={link.href} target="_blank" rel="noopener noreferrer" aria-label={link.label} title={link.label}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15"><path fill="currentColor" d={link.path} /></svg>
    </a>)}
  </nav>;
}

/** A full-width "follow us" band for the WhatsApp channel. */
export function WhatsAppChannelSection() {
  const profile = useWebsiteProfile();
  const copy = profile.data ?? defaultWebsiteProfile;
  if (!safeHttpURL(copy.whatsapp_channel_url)) return null;
  return <section className="whatsapp-section" aria-labelledby="whatsapp-title">
    <div className="whatsapp-section-copy">
      <p className="eyebrow">Stay in the loop</p>
      <h2 id="whatsapp-title">Follow KEA on WhatsApp</h2>
      <p>Get nomination news, voting reminders, event updates and the winners as soon as they are announced, straight to your phone.</p>
      <WhatsAppChannelLink label="Follow the channel" />
    </div>
    <div className="whatsapp-section-card" aria-hidden="true">
      <span className="whatsapp-section-avatar"><Image src="/kea-logo.png" width={198} height={104} alt="" /></span>
      <strong>Koboko Entertainment Awards 🏆</strong>
      <span>WhatsApp channel</span>
      <p>Music · Film · Comedy · Fashion · Dance</p>
    </div>
  </section>;
}

export function PublishedSocialLinks() {
  const profile = useWebsiteProfile();
  const links = [
    ["WhatsApp channel", profile.data?.whatsapp_channel_url ?? defaultWebsiteProfile.whatsapp_channel_url],
    ["Facebook", profile.data?.facebook_url],
    ["Instagram", profile.data?.instagram_url],
    ["YouTube", profile.data?.youtube_url],
    ["TikTok", profile.data?.tiktok_url],
    ["X", profile.data?.x_url],
  ].flatMap(([label, href]) => {
    if (typeof href !== "string" || !href.trim()) return [];
    try {
      const parsed = new URL(href);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return [];
      return [{ label: String(label), href: parsed.toString() }];
    } catch {
      return [];
    }
  });
  if (!links.length) return null;
  return <nav className="contact-social-links" aria-label="KEA social media">{links.map((link) => <a key={link.label} href={link.href} rel="noreferrer">{link.label}</a>)}</nav>;
}

/** The one contact promo, used wherever the site invites people to get in touch. */
export function ContactPromo({ className }: { className?: string }) {
  return <section className={className ? `contact-promo ${className}` : "contact-promo"} aria-labelledby="contact-promo-title">
    <div><h2 id="contact-promo-title">Let&apos;s connect</h2></div>
    <p>Have a question, exploring a partnership, or interested in supporting the Koboko Entertainment Awards? We&apos;d love to hear from you. Get in touch with our team and let&apos;s start a conversation.</p>
    <Link href="/contact" className="button button-light">Get in touch</Link>
  </section>;
}
