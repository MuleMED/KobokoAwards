// Built-in public copy used until KEA publishes its own version in
// Admin → Pages & news. Anything published in the admin replaces these.
//
// Long text uses a small plain-text format: blank lines separate paragraphs,
// "## " starts a heading, "### " a subheading and "- " a bullet point.

import { cookiePolicy, privacyPolicy, termsOfService } from "@/lib/legal-content";

export const KEA_WHATSAPP_CHANNEL = "https://whatsapp.com/channel/0029VbEcsXc6xCSP0bTsSm0D";

type DirectoryItem = { title: string; description?: string; image_url?: string; alt_text?: string; starts_at?: string; venue?: string };
export type DefaultPage = { title: string; intro?: string; body?: string; items?: DirectoryItem[] };

export const defaultPublicPages: Record<string, DefaultPage> = {
  "public.terms": { title: "Terms of Service", body: termsOfService },
  "public.cookies": { title: "Cookie Policy", body: cookiePolicy },
  "public.rules": {
    title: "Rules & Guidelines",
    intro: "The rules that apply to every Koboko Entertainment Awards edition. KEA publishes edition-specific eligibility details here before nominations open.",
    items: [
      { title: "Eligibility", description: "KEA publishes the eligibility criteria for each edition, including the eligibility period for released or performed work, here before nominations open." },
      { title: "Nominations", description: "Nominations are made in the published categories only. When public nominations are open, every submission is reviewed by KEA staff before it appears as a nominee, and KEA may decline submissions that do not meet the category rules." },
      { title: "Voting", description: "Vote with a verified Google account, once in each category every 24 hours, and only while the voting window shown in East Africa Time is open. Automated, bought or duplicate votes are marked invalid and do not count." },
      { title: "Results", description: "Final counts are frozen when voting closes. Winners are confirmed and published by KEA administrators; they are never announced automatically." },
    ],
  },
  "public.privacy": { title: "Privacy Policy", body: privacyPolicy },
  "public.events": {
    title: "Events & schedule",
    intro: "Confirmed dates, venues and ticket information for the Koboko Entertainment Awards 2026 will be published here as soon as they are announced. Follow the KEA WhatsApp channel to hear first.",
    items: [
      { title: "Nominations and public voting", description: "Vote for your favourites on this website. You can vote once in each category every 24 hours while voting is open. The voting page always shows the current closing time in East Africa Time." },
      { title: "Koboko Entertainment Awards 2026", description: "Koboko's biggest night in entertainment, celebrating music, film, comedy, fashion and dance. The date, venue and ticket details will be announced by KEA." },
    ],
  },
  "public.gallery": {
    title: "Gallery",
    intro: "Moments from the stage, the crowd and the people behind Koboko's music, film, comedy, fashion and dance.",
    items: [
      { title: "On stage", description: "Performers lighting up the KEA stage.", image_url: "/awards-stage.jpg", alt_text: "Performers on the Koboko Entertainment Awards stage" },
      { title: "The crowd", description: "Fans who make Koboko's biggest night in entertainment.", image_url: "/awards-audience.jpg", alt_text: "Audience at the Koboko Entertainment Awards" },
    ],
  },
};

export const defaultFAQs = [
  { question: "How do I vote?", answer: "Open the Vote page, sign in with your Google account, choose a category, select one nominee and press Submit vote. You will be asked to confirm before your vote is recorded." },
  { question: "How many times can I vote?", answer: "You can vote once in each category every 24 hours while voting is open. The 24 hours are counted separately for each category." },
  { question: "Is voting free?", answer: "Yes. Voting is always free. Nobody is allowed to charge you to vote or sell votes." },
  { question: "Why do I need a Google account?", answer: "Google sign-in confirms that each vote comes from a real person with a verified email address. We receive only your email address and Google account identifier, never your password." },
  { question: "Can I change my vote?", answer: "No. Once you confirm a vote it cannot be changed. You can vote again in the same category after 24 hours." },
  { question: "How are the winners decided?", answer: "Only valid votes count. When voting closes the counts are frozen, KEA staff review the results, and an Administrator confirms and publishes the winners on this website." },
  { question: "How do I stay updated?", answer: "Follow the Koboko Entertainment Awards channel on WhatsApp for announcements, reminders and results." },
];
