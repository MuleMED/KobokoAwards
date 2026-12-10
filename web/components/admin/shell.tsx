"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useContext, useEffect, useRef, useState } from "react";
import { adminAPI, AdminAPIError } from "@/lib/admin/admin-api";
import { USE_MOCK_API } from "@/lib/admin/api";
import { EditionContext, keys, SessionContext, useAdmin } from "@/lib/admin/hooks";
import { cn } from "@/lib/utils";
import { Icon } from "@/components/admin/ui/icon";
import { Avatar, Loading } from "@/components/admin/ui/misc";
import { useToast } from "@/components/admin/ui/toast";
import { CreateVotePageForm, CreateVotePageModal } from "@/components/admin/create-vote-page";

// Vote page tools work on the selected vote page. Website tools (news and gallery) never depend on one.
const VOTE_PAGE_NAV = [
  { href: "/admin/dashboard", label: "Dashboard", icon: "dashboard" },
  { href: "/admin/manage", label: "Manage", icon: "edit_note" },
  { href: "/admin/voters", label: "Voters", icon: "group" },
  { href: "/admin/results", label: "Results", icon: "pie_chart" },
  { href: "/admin/nominations", label: "Nominations", icon: "diversity_3" },
  { href: "/admin/sponsors", label: "Sponsors", icon: "handshake" },
  { href: "/admin/settings", label: "Settings", icon: "settings" },
];
const WEBSITE_NAV = [
  { href: "/admin/content", label: "Content", icon: "newspaper" },
  { href: "/admin/gallery", label: "Gallery", icon: "photo_library" },
];
const EDITION_KEY = "kea-admin-edition";
const COLLAPSED_KEY = "kea-admin-sidebar-collapsed";

function useClickOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open, close]);
  return ref;
}

export function ConsoleShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const me = useQuery({ queryKey: keys.me, queryFn: adminAPI.me, retry: false });
  const editions = useQuery({ queryKey: keys.editions, queryFn: adminAPI.editions, enabled: me.isSuccess });
  const [selected, setSelected] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    /* eslint-disable react-hooks/set-state-in-effect -- read saved UI preferences once after mount */
    setSelected(localStorage.getItem(EDITION_KEY));
    setCollapsed(localStorage.getItem(COLLAPSED_KEY) === "1");
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- close the mobile drawer on navigation
  useEffect(() => setMobileOpen(false), [pathname]);

  useEffect(() => {
    if (me.error instanceof AdminAPIError && me.error.status === 401) router.replace(`/admin/login?next=${encodeURIComponent(pathname)}`);
  }, [me.error, pathname, router]);

  if (me.isPending || (me.isSuccess && editions.isPending)) return <Loading label="Opening the console…" />;
  if (me.error) return <Loading label="Redirecting to sign in…" />;
  if (editions.error) return <div className="p-8 text-body-md text-on-danger-bg">Could not load vote pages: {(editions.error as Error).message}</div>;
  const list = editions.data ?? [];
  const edition = list.find((x) => x.id === selected) ?? list[0];
  const select = (id: string) => { localStorage.setItem(EDITION_KEY, id); setSelected(id); };
  const websiteRoute = [...WEBSITE_NAV.map((item) => item.href), "/admin/account"].some((href) => pathname === href || pathname.startsWith(`${href}/`));

  const toggleSidebar = () => {
    if (window.matchMedia("(max-width: 1023px)").matches) return setMobileOpen((v) => !v);
    setCollapsed((v) => { localStorage.setItem(COLLAPSED_KEY, v ? "0" : "1"); return !v; });
  };

  return (
    <SessionContext.Provider value={me.data!}>
      <EditionContext.Provider value={edition ? { edition, editions: list, select } : null}>
        {USE_MOCK_API && <div className="no-print bg-warning-bg px-4 py-1.5 text-center text-label-sm text-on-warning-bg">Demo mode: changes are saved in this browser only and nothing is sent to the backend.</div>}
        <div className="flex min-h-screen">
          {mobileOpen && <div className="no-print fixed inset-0 z-30 bg-primary/40 lg:hidden" onClick={() => setMobileOpen(false)} />}
          <Sidebar collapsed={collapsed} mobileOpen={mobileOpen} editionName={edition?.name ?? "No vote page yet"} logo={edition?.logo_url} pathname={pathname} />
          <div className="flex min-w-0 flex-1 flex-col">
            <TopBar onToggle={toggleSidebar} collapsed={collapsed} onCreated={select} />
            <main className="w-full max-w-[1160px] flex-1 p-4 sm:p-gutter-lg">{edition || websiteRoute ? children : <FirstVotePage onCreated={(created) => select(created.id)} />}</main>
          </div>
        </div>
      </EditionContext.Provider>
    </SessionContext.Provider>
  );
}

function Sidebar({ collapsed, mobileOpen, editionName, logo, pathname }: { collapsed: boolean; mobileOpen: boolean; editionName: string; logo?: string | null; pathname: string }) {
  const narrow = collapsed && !mobileOpen;
  return (
    <aside className={cn(
      "no-print fixed inset-y-0 left-0 z-40 flex w-[250px] shrink-0 flex-col border-r border-outline bg-surface-card transition-transform lg:sticky lg:top-0 lg:h-screen lg:translate-x-0",
      mobileOpen ? "translate-x-0" : "-translate-x-full",
      narrow && "lg:w-[68px]",
    )}>
      <div className={cn("flex h-16 items-center gap-2.5 border-b border-outline", narrow ? "lg:justify-center lg:px-0" : "", "px-5")}>
        <span className={cn("flex h-10 shrink-0 items-center justify-center rounded-md bg-on-festive-card px-2.5", narrow ? "lg:w-10 lg:px-1" : "")}>
          <Image src="/kea-logo.png" alt="Koboko Entertainment Awards" width={84} height={42} priority className={cn("h-7 w-auto", narrow && "lg:h-auto lg:w-8")} />
        </span>
        <span className={cn("text-label-md font-semibold text-primary", narrow && "lg:hidden")}>Admin</span>
      </div>
      <div className={cn("border-b border-outline px-4 py-4", narrow && "lg:flex lg:justify-center lg:px-0")}>
        <div className={cn("flex items-center gap-3 rounded-md bg-surface-subtle p-2.5", narrow && "lg:bg-transparent lg:p-0")} title={editionName}>
          {logo ? <Image src={logo} alt="" width={36} height={36} className="h-9 w-9 shrink-0 rounded-full border border-outline bg-primary object-contain p-0.5" /> : <Avatar name={editionName} />}
          <span className={cn("truncate text-label-md text-primary", narrow && "lg:hidden")}>{editionName}</span>
        </div>
      </div>
      <nav className={cn("flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-4", narrow && "lg:items-center lg:px-0")} aria-label="Primary">
        {([["Vote page", VOTE_PAGE_NAV], ["Website", WEBSITE_NAV]] as const).map(([heading, items], group) => (
          <div key={heading} className={cn("flex flex-col gap-1", group > 0 && "mt-4", narrow && "lg:items-center")}>
            <span className={cn("px-3 pb-1.5 text-caption uppercase text-muted-text", narrow && "lg:hidden")}>{heading}</span>
            {items.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link key={item.href} href={item.href} title={narrow ? item.label : undefined} aria-current={active ? "page" : undefined}
                  className={cn("flex items-center gap-3 rounded-md px-3 py-2.5 text-label-lg transition-colors duration-state-change", active ? "bg-info-bg text-secondary" : "text-on-surface hover:bg-surface-subtle", narrow && "lg:h-11 lg:w-11 lg:justify-center lg:px-0")}>
                  <Icon name={item.icon} className="text-headline-md" />
                  <span className={cn(narrow && "lg:sr-only")}>{item.label}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
    </aside>
  );
}

function TopBar({ onToggle, collapsed, onCreated }: { onToggle: () => void; collapsed: boolean; onCreated: (id: string) => void }) {
  return (
    <header className="no-print sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-outline bg-surface-card px-4 sm:px-6">
      <button type="button" onClick={onToggle} aria-label={collapsed ? "Expand sidebar" : "Toggle sidebar"} className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-subtle text-on-surface transition-colors hover:bg-surface-muted">
        <Icon name="menu" className="text-headline-md" />
      </button>
      <div className="flex items-center gap-3">
        <EditionMenu onCreated={onCreated} />
        <UserMenu />
      </div>
    </header>
  );
}

function EditionMenu({ onCreated }: { onCreated: (id: string) => void }) {
  const context = useContext(EditionContext);
  const edition = context?.edition;
  const editions = context?.editions ?? [];
  const select = context?.select ?? onCreated;
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const ref = useClickOutside(open, () => setOpen(false));
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} className="inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-label-md text-on-surface transition-colors hover:bg-surface-subtle">
        <span className="hidden sm:inline">Vote Pages</span><Icon name="how_to_vote" className="text-label-lg sm:hidden" /><Icon name="expand_more" className="text-label-lg" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-50 mt-2 w-72 rounded-md border border-outline bg-surface-card py-1.5 shadow-lg">
          <p className="px-3.5 pb-1.5 pt-1 text-caption uppercase text-muted-text">{editions.length ? "Switch vote page" : "No vote pages yet"}</p>
          {editions.map((x) => (
            <button key={x.id} role="menuitemradio" aria-checked={x.id === edition?.id} type="button" onClick={() => { select(x.id); setOpen(false); }} className={cn("flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-label-md hover:bg-surface-subtle", x.id === edition?.id ? "text-secondary" : "text-on-surface")}>
              <span className="truncate">{x.name}</span>{x.id === edition?.id && <Icon name="check" className="text-label-lg" />}
            </button>
          ))}
          <div className="mt-1.5 border-t border-outline pt-1.5">
            <button type="button" role="menuitem" onClick={() => { setOpen(false); setCreating(true); }} className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-label-md text-secondary hover:bg-info-bg">
              <Icon name="add_circle" className="text-label-lg" />Create vote page
            </button>
          </div>
        </div>
      )}
      <CreateVotePageModal open={creating} onClose={() => setCreating(false)} onCreated={(created) => { select(created.id); toast(`${created.name} created. Add its categories in Manage.`); }} />
    </div>
  );
}


/** Shown on vote page tools while no vote page exists. Website tools (Content, Gallery) work without one. */
function FirstVotePage({ onCreated }: { onCreated: (edition: { id: string }) => void }) {
  return (
    <section className="card mx-auto w-full max-w-2xl p-6 sm:p-8">
      <div className="mb-6">
        <h1 className="text-headline-lg text-primary">Create your first vote page</h1>
        <p className="mt-1 text-body-md text-muted-text">There are no vote pages yet. Each vote page has its own categories, nominees, voters, results, sponsor board and public link. News and the gallery do not need a vote page: open them from the sidebar at any time.</p>
      </div>
      <CreateVotePageForm onCreated={onCreated} />
    </section>
  );
}

function UserMenu() {
  const admin = useAdmin();
  const router = useRouter();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const ref = useClickOutside(open, () => setOpen(false));
  async function logout() {
    try { await adminAPI.logout(); } finally { client.clear(); router.replace("/admin/login"); }
  }
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} className="inline-flex items-center gap-2 rounded-full border border-outline bg-surface-subtle py-1 pl-1.5 pr-3 transition-colors hover:bg-surface-muted">
        <Avatar src={admin.avatar_url} name={admin.name} className="h-7 w-7 bg-primary text-on-primary" />
        <span className="hidden text-label-md text-on-surface sm:inline">{admin.username}</span>
        <Icon name="expand_more" className="text-label-md text-muted-text" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-50 mt-2 w-60 rounded-md border border-outline bg-surface-card py-1.5 shadow-lg">
          <div className="border-b border-outline px-3.5 py-2">
            <p className="text-label-md text-primary">{admin.name}</p>
            <p className="truncate text-body-sm text-muted-text">{admin.email}</p>
          </div>
          <Link href="/admin/account" role="menuitem" onClick={() => setOpen(false)} className="flex items-center gap-2.5 px-3.5 py-2 text-label-md text-on-surface hover:bg-surface-subtle">
            <Icon name="manage_accounts" className="text-label-lg text-muted-text" />Account Settings
          </Link>
          <button type="button" role="menuitem" onClick={logout} className="flex w-full items-center gap-2.5 px-3.5 py-2 text-label-md text-on-danger-bg hover:bg-danger-bg/50">
            <Icon name="logout" className="text-label-lg" />Log out
          </button>
        </div>
      )}
    </div>
  );
}

