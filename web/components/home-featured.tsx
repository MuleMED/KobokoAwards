"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { defaultEventISO, upcomingEventISO } from "@/lib/live-event";
import { eatDate, votingAPI } from "@/lib/voting-api";


export function HomeHeroVideo() {
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const syncPlayback = () => {
      if (motionPreference.matches) {
        video.pause();
        return;
      }
      void video.play().catch(() => undefined);
    };

    syncPlayback();
    motionPreference.addEventListener("change", syncPlayback);
    return () => motionPreference.removeEventListener("change", syncPlayback);
  }, []);

  return (
    <div className="home-hero-media" aria-hidden="true">
      <video ref={videoRef} autoPlay muted loop playsInline preload="metadata" disablePictureInPicture>
        <source src="/kea-featured.mp4" type="video/mp4" />
      </video>
    </div>
  );
}

function countdownParts(milliseconds: number) {
  const totalMinutes = Math.max(0, Math.floor(milliseconds / 60_000));
  return {
    days: Math.floor(totalMinutes / (24 * 60)),
    hours: Math.floor((totalMinutes % (24 * 60)) / 60),
    minutes: totalMinutes % 60,
  };
}

type LiveEvent = { title: string; atUTC: string; venue?: string | null; watchURL?: string | null; year: number };

const calendarStamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");

/** The awards ceremony countdown: "2026 Live Event", watch link, calendar menu and DD:HH:MM. */
export function HomeVotingBoard() {
  const [now, setNow] = useState<number | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const status = useQuery({ queryKey: ["voting", "status"], queryFn: () => votingAPI.status(), retry: false, refetchInterval: 60_000 });

  useEffect(() => {
    const update = () => setNow(Date.now());
    update();
    const timer = window.setInterval(update, 1_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!menuOpen) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [menuOpen]);

  const data = status.data;
  const year = data?.year ?? new Date().getFullYear();
  // No date set by an admin yet: the awards night defaults to 31 December, 19:00 EAT.
  const fallbackAt = data?.year ? defaultEventISO(data.year) : now !== null ? upcomingEventISO(now) : null;
  const atUTC = data?.event?.at_utc ?? fallbackAt;
  const event: LiveEvent | null = atUTC
    ? { title: data?.event?.title?.trim() || `${atUTC.slice(0, 4)} Live Event`, atUTC, venue: data?.event?.venue, watchURL: data?.event?.watch_url, year }
    : null;
  const title = event?.title ?? `${year} Live Event`;
  const start = event ? Date.parse(event.atUTC) : NaN;
  const live = Number.isFinite(start) && now !== null && now >= start;
  const parts = countdownParts(Number.isFinite(start) && now !== null ? start - now : 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  const digits = Number.isFinite(start) ? [pad(parts.days), pad(parts.hours), pad(parts.minutes)] : ["--", "--", "--"];
  const spoken = !Number.isFinite(start) ? `The date of the ${title} will be announced.`
    : live ? `The ${title} has started.` : `${parts.days} days, ${parts.hours} hours and ${parts.minutes} minutes until the ${title}.`;

  const end = start + 3 * 60 * 60 * 1000;
  const details = `Koboko Entertainment Awards ${title}.${event?.watchURL ? ` Watch: ${event.watchURL}` : ""}`;
  const google = new URL("https://calendar.google.com/calendar/render");
  google.searchParams.set("action", "TEMPLATE");
  google.searchParams.set("text", `KEA ${title}`);
  if (Number.isFinite(start)) google.searchParams.set("dates", `${calendarStamp(start)}/${calendarStamp(end)}`);
  google.searchParams.set("details", details);
  if (event?.venue) google.searchParams.set("location", event.venue);
  const outlook = new URL("https://outlook.live.com/calendar/0/deeplink/compose");
  outlook.searchParams.set("subject", `KEA ${title}`);
  if (Number.isFinite(start)) { outlook.searchParams.set("startdt", new Date(start).toISOString()); outlook.searchParams.set("enddt", new Date(end).toISOString()); }
  outlook.searchParams.set("body", details);
  if (event?.venue) outlook.searchParams.set("location", event.venue);
  const downloadICS = () => {
    const escape = (text: string) => text.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, "\\n");
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//KEA//Live Event//EN", "BEGIN:VEVENT", `UID:kea-live-${year}@kea`, `DTSTAMP:${calendarStamp(now ?? start)}`,
      `DTSTART:${calendarStamp(start)}`, `DTEND:${calendarStamp(end)}`, `SUMMARY:${escape(`KEA ${title}`)}`, `DESCRIPTION:${escape(details)}`,
      ...(event?.venue ? [`LOCATION:${escape(event.venue)}`] : []), "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: `kea-${year}-live-event.ics` });
    link.click();
    URL.revokeObjectURL(url);
    setMenuOpen(false);
  };
  const watchHref = event?.watchURL || "/events";
  const external = /^https?:/.test(watchHref);

  return (
    <section className="home-voting-window" aria-labelledby="home-live-title">
      <div className="voting-board-inner">
        <div className="voting-window-copy">
          <h2 id="home-live-title">{title}</h2>
          {!Number.isFinite(start) ? <p className="voting-window-schedule">Date to be announced</p> : event?.venue ? <p className="voting-window-schedule">{event.venue}</p> : null}
          <div className="voting-board-actions">
            <a className="live-pill live-pill-light" href={watchHref} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
              {live ? "Watch live" : "How to Watch"}<span className="live-pill-icon" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M5 11 11 5M6 5h5v5" /></svg></span>
            </a>
            {Number.isFinite(start) && !live && (
              <div className="live-calendar" ref={menuRef}>
                <button type="button" className="live-pill live-pill-gold" aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)}>
                  Add to Calendar<span className="live-pill-icon" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="m5 7 3 3 3-3" /></svg></span>
                </button>
                {menuOpen && (
                  <div className="live-calendar-menu" role="menu">
                    <a role="menuitem" href={google.toString()} target="_blank" rel="noopener noreferrer" onClick={() => setMenuOpen(false)}>Google Calendar</a>
                    <a role="menuitem" href={outlook.toString()} target="_blank" rel="noopener noreferrer" onClick={() => setMenuOpen(false)}>Outlook</a>
                    <button role="menuitem" type="button" onClick={downloadICS}>Apple Calendar (.ics)</button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="voting-countdown" role="timer" aria-label={spoken}>
          {[["Days", digits[0]], ["Hours", digits[1]], ["Minutes", digits[2]]].flatMap(([label, value], index) => [
            ...(index > 0 ? [<b key={`${label}-colon`} className="live-colon" aria-hidden="true">:</b>] : []),
            <div key={label}><strong>{value}</strong><span>{label}</span></div>,
          ])}
        </div>
      </div>
    </section>
  );
}

export function VotingSchedule() {
  const status=useQuery({queryKey:["voting","status"],queryFn:()=>votingAPI.status(),retry:false,refetchInterval:5000});
  if(!status.data?.available)return null;
  return <section className="event-timeline" aria-labelledby="event-timeline-title"><div><p className="eyebrow">{status.data.year} awards</p><h2 id="event-timeline-title">Voting dates</h2></div><dl><div><dt>Opens</dt><dd>{eatDate(status.data.voting_opens_at_utc)} <span>{status.data.voting_opens_at_utc??"Not scheduled"} UTC</span></dd></div><div><dt>Closes</dt><dd>{eatDate(status.data.voting_closes_at_utc)} <span>{status.data.voting_closes_at_utc??"Not scheduled"} UTC</span></dd></div></dl><Link className="button button-light" href="/vote">{status.data.state==="open"?"Vote now":status.data.state==="closed"?"Voting closed":"Voting information"}</Link></section>;
}
