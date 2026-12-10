"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { publicAPI } from "@/lib/public-api";
import { PublishedAnnouncementBar, SocialIconLinks, WhatsAppChannelCTA, WhatsAppChannelLink } from "@/components/website-profile";

// The admin console lives in this app at /admin. A plain <a> (not <Link>) gives it a full page
// load, so the public stylesheet is never carried into the console.
const MEMBER_LOGIN_URL = "/admin/login";

/** Year of the active awards edition, from the API rather than hardcoded. */
function useActiveEditionYear(): number | null {
  const editions = useQuery({ queryKey: ["public", "editions"], queryFn: publicAPI.editions, staleTime: 60_000 });
  const list = editions.data ?? [];
  return (list.find((edition) => edition.status === "active") ?? list[0])?.year ?? null;
}

type MenuItem = { href: string; title: string; description?: string };

const RECOGNISE: MenuItem[] = [
  { href: "/awards", title: "Awards", description: "This edition's award categories and how to take part." },
  { href: "/rules", title: "Rules & Guidelines", description: "Eligibility, nomination requirements and voting regulations." },
  { href: "/nominees", title: "Nominees", description: "Discover this edition's nominated artists and creatives." },
  { href: "/sponsors", title: "Partners & Sponsors", description: "Our partners, sponsors and supporting organisations." },
];
const MORE: MenuItem[] = [
  { href: "/gallery", title: "Gallery", description: "Photographs and highlights from KEA events." },
  { href: "/events", title: "Events", description: "Award ceremonies, activities and upcoming events." },
  { href: "/contact", title: "Contact" },
];

function NavMenu({ label, items, className, onNavigate }: { label: string; items: MenuItem[]; className: string; onNavigate?: () => void }) {
  const pathname = usePathname();
  const active = items.some((item) => item.href === pathname);
  return (
    // Opening one menu closes the others (the shared name does this natively; onToggle covers older browsers).
    <details className={`nav-menu ${className}`} name="site-nav" onToggle={(event) => {
      const opened = event.currentTarget;
      if (opened.open) document.querySelectorAll<HTMLDetailsElement>("details.nav-menu[open]").forEach((menu) => { if (menu !== opened) menu.open = false; });
    }}>
      <summary aria-current={active ? "page" : undefined}>{label} <span aria-hidden="true" className="menu-chevron" /></summary>
      <div className="nav-submenu">
        {items.map((item) => (
          <Link key={item.href} href={item.href} onClick={onNavigate} aria-current={item.href === pathname ? "page" : undefined}>
            <strong>{item.title}</strong>
            {item.description && <span>{item.description}</span>}
          </Link>
        ))}
      </div>
    </details>
  );
}

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return <>
    <Link href="/about" aria-current={pathname === "/about" ? "page" : undefined} onClick={onNavigate}>About</Link>
    <NavMenu label="Recognise" className="nav-recognise" items={RECOGNISE} onNavigate={onNavigate} />
    <Link href="/stories" aria-current={pathname.startsWith("/stories") ? "page" : undefined} onClick={onNavigate}>News</Link>
    <NavMenu label="More" className="nav-more" items={MORE} onNavigate={onNavigate} />
  </>;
}

export function PublicHeader() {
  const [menuOpen, setMenuOpen] = useState(false);
  const year = useActiveEditionYear();
  const close = () => setMenuOpen(false);

  useEffect(() => {
    if (!menuOpen) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setMenuOpen(false);
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  return (
    <div className="site-masthead">
      <div className="topline">
        <div className="topline-inner">
          <p className="topline-brand"><span>{year ? `KEA ${year}` : "KEA"}</span><span>KEA Foundation</span></p>
          <SocialIconLinks />
        </div>
      </div>
      <div className="site-header-wrap">
        <header className="site-header">
          <Link href="/" className="site-logo" aria-label="Koboko Entertainment Awards home">
            <Image src="/kea-logo.png" width={198} height={104} alt="Koboko Entertainment Awards" priority />
          </Link>
          <nav className="desktop-navigation" aria-label="Main navigation">
            <NavLinks />
          </nav>
          <div className="header-actions">
            <a className="member-login-link" href={MEMBER_LOGIN_URL}>Member Login</a>
            <WhatsAppChannelCTA />
            <button
              className="menu-toggle"
              type="button"
              aria-label={menuOpen ? "Close navigation" : "Open navigation"}
              aria-expanded={menuOpen}
              aria-controls="mobile-navigation"
              onClick={() => setMenuOpen((open) => !open)}
            >
              <span aria-hidden="true" className={menuOpen ? "menu-icon menu-icon-open" : "menu-icon"}><i /><i /></span>
            </button>
          </div>
        </header>
        {menuOpen && <nav className="mobile-navigation" id="mobile-navigation" aria-label="Mobile navigation">
          <div className="mobile-navigation-links">
            <NavLinks onNavigate={close} />
            <a className="member-login-link" href={MEMBER_LOGIN_URL}>Member Login</a>
            <WhatsAppChannelCTA />
          </div>
        </nav>}
      </div>
    </div>
  );
}

export function PublicFooter() {
  return (
    <footer className="site-footer">
      <span>© 2026 Koboko Entertainment Awards. All rights reserved.</span>
      <nav aria-label="Footer navigation">
        <Link href="/contact">Contact</Link>
        <Link href="/terms">Terms</Link>
        <Link href="/privacy">Privacy Policy</Link>
        <Link href="/cookies">Cookie Policy</Link>
        <WhatsAppChannelLink className="footer-whatsapp" label="WhatsApp channel" />
      </nav>
    </footer>
  );
}

export function PublicShell({ children }: { children: React.ReactNode; active?: string }) {
  return <div className="public-site"><PublicHeader /><PublishedAnnouncementBar />{children}<PublicFooter /></div>;
}

export function PageTitle({ kicker, children }: { kicker?: string; children: React.ReactNode }) {
  return <div className="page-title">{kicker && <p className="eyebrow">{kicker}</p>}<h1>{children}</h1></div>;
}

export function StatePanel({ children, kind = "info" }: { children: React.ReactNode; kind?: "info" | "error" }) {
  return <div className={`state-panel state-panel-${kind}`} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}
