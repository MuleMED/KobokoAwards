import { expect, test } from "@playwright/test";

const current = "00000000-0000-7000-8000-000000000026";
const past = "00000000-0000-7000-8000-000000000024";

async function mockPublicAPI(page: import("@playwright/test").Page) {
  // Pin the voting schedule so these checks never depend on a locally running API.
  await page.route("**/api/v1/public/voting/status**", async (route) => {
    await route.fulfill({ json: { available: true, edition_id: current, name: "KEA Awards", state: "scheduled", timezone: "Africa/Kampala", show_public_results: true, show_vote_page_when_closed: false, server_time_utc: "2026-11-25T10:00:00Z", voting_opens_at_utc: "2026-12-01T05:00:00Z", voting_closes_at_utc: "2026-12-30T09:00:00Z", voting_opens_at_eat: "2026-12-01T08:00:00+03:00", voting_closes_at_eat: "2026-12-30T12:00:00+03:00", year: 2026, event: { title: null, at_utc: "2026-12-31T16:00:00Z", venue: "Koboko", watch_url: "https://youtube.com/@kea" } } });
  });
  await page.route("**/api/v1/public/editions**", async (route) => {
    await route.fulfill({ json: { items: [
      { id: current, name: "KEA Awards", year: 2026, edition_number: 3, status: "active" },
      { id: past, name: "KEA Awards", year: 2024, edition_number: 2, status: "archived" },
    ], total: 2, limit: 100, offset: 0 } });
  });
  await page.route("**/api/v1/public/editions/*/**", async (route) => {
    const url = new URL(route.request().url());
    const id = url.pathname.split("/").at(-2);
    const item = id === past
      ? { id: "past-cat", name: "Past Category", description: "Archived edition fixture", display_order: 1 }
      : { id: "current-cat", name: "Current Category", description: "Current edition fixture", image_url: "/hero_image.png", display_order: 1 };
    const items = url.pathname.endsWith("/categories") ? [item]
      : url.pathname.endsWith("/nominees") ? [{ id: `${id}-nominee`, category_id: item.id, name: id === past ? "Past Nominee Fixture" : "Current Nominee Fixture", bio: "A published nominee biography fixture.", links: id === past ? {} : { youtube: "https://youtube.com/@fixture", spotify: "https://open.spotify.com/artist/fixture" }, images: [{ url: "/abouta-image.png", alt_text: "Published nominee portrait", display_order: 1 }] }]
      : [];
    await route.fulfill({ json: { items, total: items.length, limit: 100, offset: 0 } });
  });
  await page.route("**/api/v1/public/content**", async (route) => {
    await route.fulfill({ json: { items: [{ content_key: "public.profile", body: {
      announcement_text: "Explore the 2026 Koboko Entertainment Awards",
      homepage_heading: "Koboko Entertainment Awards", homepage_tagline: "Your Talent. Your Stage. Your Recognition.",
      community_name: "Salia Musala", community_description: "Approved community copy.",
      mission_heading: "Our Mission", mission_copy: "Approved mission copy.",
      homepage_contact_heading: "Get in touch", homepage_contact_copy: "For partnership and sponsorship enquiries, contact KEA.",
    } }], total: 1, limit: 100, offset: 0 } });
  });
}

test("homepage feature band links to existing awards, journal, and voting content", async ({ page }) => {
  await mockPublicAPI(page);
  await page.route(/\/api\/v1\/public\/(editions\/[^/]+\/)?sponsors(\?|$)/, async (route) => {
    await route.fulfill({ json: { items: [
      { id: "admin-sponsor-fixture", name: "Admin Published Sponsor Fixture", level: "Media Partner", logo_url: null, display_order: 1 },
      { id: "admin-sponsor-two", name: "Second Published Sponsor Fixture", level: "Community Partner", logo_url: "/abouta-image.png", display_order: 2 },
      { id: "admin-sponsor-three", name: "Third Published Sponsor Fixture", logo_url: "/hero_image.png", display_order: 3 },
    ], total: 3, limit: 100, offset: 0 } });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Categories", exact: true })).toHaveCount(0);
  // The utility strip's edition year comes from the active edition, not a hardcoded value.
  await expect(page.locator(".topline-brand").first()).toHaveText("KEA 2026KEA Foundation");
  await expect(page.getByRole("heading", { name: "Koboko Entertainment Awards" })).toBeVisible();
  await expect(page.getByText("Annual entertainment awards for Koboko and West Nile.")).toHaveCount(0);
  const video = page.locator(".home-hero video");
  await expect(video).toHaveJSProperty("controls", false);
  await expect(video).toHaveJSProperty("muted", true);
  await expect(video).toHaveJSProperty("loop", true);
  await expect(video).toHaveJSProperty("autoplay", true);
  await expect(video).toHaveAttribute("playsinline", "");
  await expect(video.locator("source")).toHaveAttribute("src", "/kea-featured.mp4");
  await video.evaluate((element: HTMLVideoElement) => element.load());
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.duration)).toBeGreaterThan(0);
  const liveEvent = page.getByRole("region", { name: "2026 Live Event" });
  await expect(liveEvent).not.toContainText("19:00 EAT");
  await expect(liveEvent.getByRole("link", { name: "How to Watch" })).toHaveAttribute("href", "https://youtube.com/@kea");
  await expect(liveEvent.getByRole("timer")).toContainText("Days");
  // Each label sits centred under its number.
  for (const cell of await liveEvent.locator(".voting-countdown > div").all()) {
    const [n, l] = await Promise.all([cell.locator("strong").boundingBox(), cell.locator("span").boundingBox()]);
    expect(Math.abs((n!.x + n!.width / 2) - (l!.x + l!.width / 2))).toBeLessThan(2);
    expect(l!.y).toBeGreaterThan(n!.y + n!.height - 1);
  }
  await liveEvent.getByRole("button", { name: "Add to Calendar" }).click();
  await expect(liveEvent.getByRole("menuitem", { name: "Google Calendar" })).toHaveAttribute("href", /dates=20261231T160000Z%2F20261231T190000Z/);
  await expect(liveEvent.getByRole("menuitem", { name: "Apple Calendar (.ics)" })).toBeVisible();
  await page.keyboard.press("Escape");
  const marquee = page.getByRole("img", { name: /KEA Awards 2026/ });
  await expect(marquee).toHaveAttribute("aria-label", /Admin Published Sponsor Fixture/);
  await expect(marquee).toHaveAttribute("aria-label", /Second Published Sponsor Fixture/);
  await expect(marquee).not.toHaveAttribute("aria-label", /Third Published Sponsor Fixture/);
  const firstGroup = marquee.locator(".partner-marquee-group").first();
  await expect(firstGroup.locator(".marquee-title").first()).toHaveText("KEA Awards 2026");
  await expect(firstGroup.locator(".marquee-admin-name").first()).toHaveText("Admin Published Sponsor Fixture");
  await expect(firstGroup.locator(".marquee-logo-admin").first()).toBeVisible();
  const animation = await marquee.locator(".partner-marquee-track").evaluate((element) => {
    const style = getComputedStyle(element);
    return { timing: style.animationTimingFunction, iterations: style.animationIterationCount };
  });
  expect(animation).toEqual({ timing: "linear", iterations: "infinite" });
  const logoSection = page.locator(".sponsor-section");
  const groups = logoSection.locator(".sponsor-group");
  await expect(groups).toHaveCount(2);
  await expect(groups.first().getByRole("heading", { name: "Partners" })).toBeVisible();
  await expect(groups.first().getByAltText("Second Published Sponsor Fixture logo")).toBeVisible();
  await expect(groups.last().getByRole("heading", { name: "Sponsors" })).toBeVisible();
  await expect(groups.last().getByAltText("Third Published Sponsor Fixture logo")).toBeVisible();
  const frameSizes = await logoSection.locator(".public-sponsor-logo-frame").evaluateAll((frames) => frames.map((frame) => `${frame.clientWidth}x${frame.clientHeight}`));
  expect(new Set(frameSizes).size).toBe(1);
  const logos = logoSection.locator(".public-sponsor-logo-frame img");
  await expect(logos.first()).toHaveAttribute("data-trimmed", "true");
  await expect(logos.last()).toHaveAttribute("data-trimmed", "true");
  const logoAreas = await logos.evaluateAll((images) => images.map((image) => image.clientWidth * image.clientHeight));
  expect(Math.min(...logoAreas) / Math.max(...logoAreas)).toBeGreaterThan(0.8);
  await expect(page.getByRole("link", { name: /Explore the 2026 awards/ })).toHaveAttribute("href", "/awards");
  await expect(page.getByRole("link", { name: /Stories and updates/ })).toHaveAttribute("href", "/stories");
  await expect(page.getByRole("link", { name: /HOW TO VOTE/ })).toHaveAttribute("href", "/vote");
});

test("published stories link from the homepage to a readable story page", async ({ page }) => {
  await mockPublicAPI(page);
  await page.route("**/api/v1/public/editions/*/journal**", async (route) => {
    await route.fulfill({ json: { items: [
      { slug: "older-story", title: "Older Story Fixture", excerpt: "Older excerpt.", body: { text: "Older body." }, cover_image_url: null, published_at: "2026-11-20T09:00:00Z" },
      { slug: "newest-story", title: "Newest Story Fixture", excerpt: "Newest excerpt.", body: { text: "First paragraph fixture.\n\nSecond paragraph fixture." }, cover_image_url: "/awards-audience.jpg", published_at: "2026-12-01T09:00:00Z" },
    ], total: 2, limit: 100, offset: 0 } });
  });
  await page.goto("/");
  const journal = page.locator("#journal");
  await expect(journal.getByRole("link", { name: "All stories" })).toHaveAttribute("href", "/stories");
  // Homepage tiles are list items whose whole tile is the link (approved design).
  await expect(journal.locator(".story-tile").first()).toContainText("Newest Story Fixture");
  await expect(journal.getByRole("link", { name: /Newest Story Fixture/ })).toHaveAttribute("href", "/stories/newest-story");
  await page.goto("/stories/newest-story");
  await expect(page).toHaveURL(/\/stories\/newest-story$/);
  await expect(page.getByRole("heading", { level: 1, name: "Newest Story Fixture" })).toBeVisible();
  await expect(page.getByText("First paragraph fixture.")).toBeVisible();
  await expect(page.getByText("Second paragraph fixture.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Older Story Fixture" })).toHaveAttribute("href", "/stories/older-story");
  await page.goto("/stories/missing-story");
  await expect(page.getByText("This story is not available.")).toBeVisible();
});

test("every contact promo says Let's connect and never exposes contact numbers", async ({ page }) => {
  await mockPublicAPI(page);
  await page.route("**/api/v1/public/content**", async (route) => {
    await route.fulfill({ json: { items: [{ content_key: "public.profile", body: {
      homepage_heading: "KEA published heading", homepage_tagline: "Published tagline.",
      announcement_text: "Published announcement", mission_heading: "Published mission",
      mission_copy: "Published mission statement", community_name: "Salia Musala",
      community_description: "Published community description", telephone: "039 2999333", mobile: "0793498846",
      homepage_contact_heading: "Get in touch", homepage_contact_copy: "For partnership, sponsorship and ticket enquiries, contact KEA.",
    } }], total: 1, limit: 100, offset: 0 } });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "KEA published heading" })).toBeVisible();
  for (const path of ["/", "/awards"]) {
    if (path !== "/") await page.goto(path);
    const promo = page.locator(".contact-promo");
    await expect(promo).toHaveCount(1);
    await expect(promo.getByRole("heading", { level: 2 })).toHaveText("Let's connect");
    await expect(promo).toContainText("Have a question, exploring a partnership, or interested in supporting the Koboko Entertainment Awards?");
    await expect(promo).toContainText("let's start a conversation.");
    await expect(promo).not.toContainText("039 2999333");
    await expect(promo).not.toContainText("0793498846");
    await expect(promo.getByRole("link", { name: "Get in touch" })).toHaveAttribute("href", "/contact");
  }
});

test("homepage and About layout retain their copy and supplied images before CMS publication", async ({ page }) => {
  await page.route("**/api/v1/public/editions**", async (route) => {
    await route.fulfill({ json: { items: [], total: 0, limit: 100, offset: 0 } });
  });
  await page.route("**/api/v1/public/content**", async (route) => {
    await route.fulfill({ json: { items: [], total: 0, limit: 100, offset: 0 } });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Koboko Entertainment Awards" })).toBeVisible();
  await expect(page.getByText("Koboko's Biggest Night in Entertainment · Music | Film | Comedy | Fashion | Dance")).toBeVisible();
  await expect(page.locator(".site-footer").getByRole("link", { name: "WhatsApp channel" })).toHaveAttribute("href", "https://whatsapp.com/channel/0029VbEcsXc6xCSP0bTsSm0D");
  await expect(page.locator(".home-hero")).toBeVisible();
  await expect(page.locator(".home-hero")).toHaveCSS("margin-top", "18px");
  await expect(page.locator(".mission-gallery")).toBeVisible();
  await page.goto("/about");
  await expect(page.locator(".about-intro")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Koboko's Biggest Night in Entertainment", level: 1 })).toBeVisible();
  await expect(page.locator(".about-title-band").getByRole("link")).toHaveCount(0);
  const whatsapp = page.getByRole("region", { name: "Follow KEA on WhatsApp" });
  await expect(whatsapp.getByRole("link", { name: "Follow the channel" })).toHaveAttribute("href", "https://whatsapp.com/channel/0029VbEcsXc6xCSP0bTsSm0D");
  await expect(page.locator(".about-intro")).toContainText("official nominations and voting platform for the Koboko Entertainment Awards 2026");
  await expect(page.getByRole("heading", { name: "About KEA" })).toBeVisible();
  await expect(page.getByAltText("Gold microphone and guitar")).toBeVisible();
});

test("public navigation reaches the awards page and loads current edition data", async ({ page }) => {
  await mockPublicAPI(page);
  await page.goto("/");
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await expect(navigation.locator('a[href="/vote"]')).toHaveCount(0);
  await expect(navigation.getByRole("link", { name: "About", exact: true })).toHaveAttribute("href", "/about");
  await expect(navigation.getByRole("link", { name: "News", exact: true })).toHaveAttribute("href", "/stories");
  // The links sit directly after the logo (left-aligned), in this order.
  await expect(navigation.locator(":scope > a, :scope > details > summary")).toHaveText([/about/i, /recognise/i, /news/i, /more/i]);
  const header = page.locator(".site-header");
  await expect(header.getByRole("link", { name: "Member Login" })).toHaveAttribute("href", "/admin/login");
  await expect(header.getByRole("link", { name: /WhatsApp Channel/ })).toHaveAttribute("href", "https://whatsapp.com/channel/0029VbEcsXc6xCSP0bTsSm0D");
  const moreMenu = navigation.locator(".nav-more > summary");
  // Hydration can reset the <details> menu after an early click on the dev server, so retry.
  const openMore = () => expect(async () => {
    if (!(await navigation.locator(".nav-more").evaluate((el) => (el as HTMLDetailsElement).open))) await moreMenu.click();
    await expect(navigation.getByRole("link", { name: /^Gallery/ })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15000 });
  const recogniseMenu = navigation.locator(".nav-recognise > summary");
  const openRecognise = () => expect(async () => {
    if (!(await navigation.locator(".nav-recognise").evaluate((el) => (el as HTMLDetailsElement).open))) await recogniseMenu.click();
    await expect(navigation.getByRole("link", { name: /^Awards/ })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15000 });
  // Open the menu and read its links in one retry, since hydration can close it in between.
  await expect(async () => {
    await openMore();
    await expect(navigation.locator(".nav-more .nav-submenu a strong")).toHaveText(["Gallery", "Events", "Contact"], { timeout: 1000 });
    await expect(navigation.getByRole("link", { name: /^Events/ })).toHaveAttribute("href", "/events", { timeout: 1000 });
  }).toPass({ timeout: 20000 });
  await expect(async () => {
    await openRecognise();
    await expect(navigation.locator(".nav-recognise .nav-submenu a strong")).toHaveText(["Awards", "Rules & Guidelines", "Nominees", "Partners & Sponsors"], { timeout: 1000 });
    await expect(navigation.getByRole("link", { name: /^Rules & Guidelines/ })).toHaveAttribute("href", "/rules", { timeout: 1000 });
  }).toPass({ timeout: 20000 });
  await expect(page.locator("body")).not.toContainText("↗");
  await expect(async () => {
    await openRecognise();
    await navigation.getByRole("link", { name: /^Awards/ }).click({ timeout: 2000 });
    await expect(page).toHaveURL(/\/awards$/, { timeout: 3000 });
  }).toPass({ timeout: 20000 });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.goto("/");
  await page.getByRole("link", { name: "Explore the awards" }).click();
  await expect(page).toHaveURL(/\/awards$/);
  await expect(page.locator("#category-current-cat").getByRole("heading", { name: "Current Category" })).toBeVisible();
  await expect(page.getByText("Current Nominee Fixture")).toBeVisible();
});

test("edition switching loads only the selected edition's categories and nominees", async ({ page }) => {
  await mockPublicAPI(page);
  await page.goto("/awards");
  await expect(page.locator("#category-current-cat")).toContainText("Current Nominee Fixture");
  await page.getByRole("tab", { name: "2024" }).click();
  await expect(page).toHaveURL(new RegExp(`edition=${past}`));
  await expect(page.locator("#category-past-cat")).toContainText("Past Nominee Fixture");
  await expect(page.getByText("Current Nominee Fixture")).toHaveCount(0);
  await expect(page.getByText("Past edition", { exact: true })).toBeVisible();
});

test("awards overview summarises the edition and how the awards work", async ({ page }) => {
  await mockPublicAPI(page);
  await page.goto("/awards");
  await expect(page.getByText(/Kakwa communities of Uganda, South Sudan and the DR Congo/)).toBeVisible();
  await expect(page.locator(".awards-glance")).toContainText("Categories1");
  await expect(page.locator(".awards-glance")).toContainText("Countries3");
  await expect(page.getByRole("heading", { name: "How the awards work" })).toBeVisible();
  await expect(page.locator(".awards-steps li")).toHaveCount(4);
  await expect(page.locator("#category-current-cat")).toContainText("Artist · 1 nominee");
  await expect(page.locator(".nominee-row")).toHaveCount(0);
});

test("nominees page groups categories with photo tiles and song titles", async ({ page }) => {
  await mockPublicAPI(page);
  await page.route("**/api/v1/public/editions/*/categories**", async (route) => {
    await route.fulfill({ json: { items: [
      { id: "artist-cat", name: "Artist Fixture Category", display_order: 1, nominee_kind: "artist" },
      { id: "song-cat", name: "Song Fixture Category", display_order: 2, nominee_kind: "song" },
    ], total: 2, limit: 100, offset: 0 } });
  });
  await page.route("**/api/v1/public/editions/*/nominees**", async (route) => {
    await route.fulfill({ json: { items: [
      { id: "artist-1", category_id: "artist-cat", name: "Artist Fixture", bio: "Hidden bio fixture.", images: [{ url: "/abouta-image.png", alt_text: "Artist photo", display_order: 1 }] },
      { id: "song-1", category_id: "song-cat", name: "Singer Fixture", work_title: "Song Title Fixture", images: [] },
    ], total: 2, limit: 100, offset: 0 } });
  });
  await page.goto("/nominees");
  await expect(page.getByRole("group", { name: "Filter by category" }).getByRole("button")).toHaveCount(3);
  const artistTile = page.getByRole("link", { name: "Artist Fixture", exact: true });
  await expect(artistTile).toBeVisible();
  await expect(page.getByText("Hidden bio fixture.")).toHaveCount(0);
  await page.locator("#category-song-cat summary").click();
  const songTile = page.locator("#category-song-cat .nominee-tile");
  await expect(songTile.locator("strong")).toHaveText("Song Title Fixture");
  await expect(songTile).toContainText("Singer Fixture");
  await page.getByRole("button", { name: "Song Fixture Category" }).click();
  await expect(page.locator(".nominees-accordion details")).toHaveCount(1);
});

test("selecting a nominee opens a published profile with edition-scoped information", async ({ page }) => {
  await mockPublicAPI(page);
  await page.goto("/awards");
  await page.getByRole("link", { name: "See nominees for Current Category" }).click();
  await expect(page).toHaveURL(/category=current-cat/);
  await page.getByRole("link", { name: "Current Nominee Fixture" }).click();
  await expect(page).toHaveURL(new RegExp(`/nominees/${current}-nominee\\?edition=${current}`));
  await expect(page.getByRole("heading", { name: "Current Nominee Fixture", exact: true })).toBeVisible();
  await expect(page.getByText("Published nominee biography fixture.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Current Category" })).toBeVisible();
  await expect(page.getByText("Results not published")).toBeVisible();
  await expect(page.getByText("Not published", { exact: true })).toBeVisible();
  await expect(page.getByAltText("Published nominee portrait")).toBeVisible();
  // Only the links the admin entered show, as icons.
  const links = page.getByRole("list", { name: "Current Nominee Fixture online" }).getByRole("link");
  await expect(links).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Current Nominee Fixture on YouTube" })).toHaveAttribute("href", "https://youtube.com/@fixture");
  await expect(page.getByRole("link", { name: "Current Nominee Fixture on Spotify" })).toHaveAttribute("target", "_blank");
});

test("trending uses the designed not-found page and vote stays unavailable", async ({ page }) => {
  await page.goto("/trending");
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  await expect(page.getByRole("link", { name: /return home/i })).toBeVisible();
  await page.route("**/api/v1/public/voting/status", (route) => route.fulfill({ json: { available: false, state: "unavailable", timezone: "Africa/Kampala" } }));
  await page.goto("/vote");
  await expect(page.getByText("Voting is not available yet. Please check back when an edition is announced.")).toBeVisible();
});

test("the live event falls back to 31 December, 19:00 EAT, when no date is set", async ({ page }) => {
  await page.route("**/api/v1/public/voting/status**", (route) => route.fulfill({ json: { available: false, state: "unavailable", timezone: "Africa/Kampala" } }));
  await page.route("**/api/v1/public/**", (route) => route.request().url().includes("voting/status") ? route.fallback() : route.fulfill({ json: { items: [], total: 0, limit: 100, offset: 0 } }));
  await page.clock.setFixedTime(new Date("2026-12-10T09:00:00Z"));
  await page.goto("/");
  const liveEvent = page.getByRole("region", { name: "2026 Live Event" });
  await expect(liveEvent).not.toContainText("19:00 EAT");
  await expect(liveEvent.getByRole("timer")).toHaveAttribute("aria-label", /^21 days, 7 hours and 0 minutes/);
});

test("retired pages redirect to their replacements", async ({ page }) => {
  await mockPublicAPI(page);
  for (const [from, to] of [["/legal", "/terms"], ["/membership", "/contact"], ["/faq", "/about"], ["/results", "/vote"], ["/governance", "/awards"]] as const) {
    await page.goto(from);
    await expect(page).toHaveURL(new RegExp(`${to}$`));
  }
});

test("public shell remains usable at a narrow viewport", async ({ page }) => {
  await mockPublicAPI(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open navigation" })).toBeVisible();
  await expect(page.locator(".home-hero")).toHaveCSS("margin-top", "12px");
  // Retry the click: on the dev server the first click can land before hydration.
  await expect(async () => {
    const toggle = page.getByRole("button", { name: /(Open|Close) navigation/ });
    if ((await toggle.getAttribute("aria-label")) === "Open navigation") await toggle.click();
    await expect(page.getByRole("button", { name: "Close navigation" })).toHaveAttribute("aria-expanded", "true", { timeout: 1000 });
  }).toPass({ timeout: 15000 });
  const navigation = page.getByRole("navigation", { name: "Mobile navigation" });
  await expect(navigation).toBeVisible();
  await expect(navigation.getByRole("link", { name: "Member Login" })).toHaveAttribute("href", "/admin/login");
  await expect(navigation.getByRole("link", { name: /WhatsApp Channel/ })).toBeVisible();
  const moreMenu = navigation.locator(".nav-more > summary");
  await expect(moreMenu).toBeVisible();
  await moreMenu.click();
  await expect(navigation.getByRole("link", { name: /^Gallery/ })).toHaveAttribute("href", "/gallery");
  await expect(navigation.getByRole("link", { name: /^Contact/ })).toHaveAttribute("href", "/contact");
  await expect(navigation.getByRole("link", { name: "Vote" })).toHaveCount(0);
  const footerNavigation = page.getByRole("navigation", { name: "Footer navigation" });
  await expect(footerNavigation.getByRole("link", { name: "Contact" })).toHaveAttribute("href", "/contact");
  await expect(footerNavigation.getByRole("link", { name: "Terms" })).toHaveAttribute("href", "/terms");
  await expect(footerNavigation.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("href", "/privacy");
  await expect(footerNavigation.getByRole("link", { name: "Cookie Policy" })).toHaveAttribute("href", "/cookies");
  await expect(footerNavigation.getByRole("link")).toHaveCount(5);
  const overflows = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflows).toBe(false);

  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of ["/", "/about", "/awards", "/rules", "/contact", "/terms", "/cookies", "/vote", "/trending"]) {
      await page.goto(route);
      const hasHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
      expect(hasHorizontalOverflow, `${route} overflows at ${width}px`).toBe(false);
    }
  }
});

test("public directories and editable information pages are reachable", async ({ page }) => {
  await mockPublicAPI(page);
  await page.route(/\/api\/v1\/public\/(editions\/[^/]+\/)?sponsors(\?|$)/, async (route) => {
    await route.fulfill({ json: { items: [
      { id: "partner-1", name: "Published Partner Fixture", description: "Approved partner fixture.", level: "Community Partner", logo_url: "/abouta-image.png", display_order: 1 },
      { id: "sponsor-1", name: "Published Sponsor Fixture", description: "Approved sponsor fixture.", level: "Supporting Sponsor", logo_url: "/hero_image.png", display_order: 2 },
    ], total: 2, limit: 100, offset: 0 } });
  });

  await page.goto("/categories");
  await expect(page.getByRole("heading", { level: 1, name: "Categories" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Current Category" })).toBeVisible();
  await expect(page.locator('img[src="/hero_image.png"]')).toBeVisible();
  await page.goto("/nominees");
  await expect(page.getByRole("heading", { level: 1, name: "Nominees" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Current Nominee Fixture" })).toBeVisible();
  await page.goto("/sponsors");
  await expect(page.getByRole("heading", { name: "Published Partner Fixture" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Partners", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sponsors", exact: true })).toBeVisible();
  await expect(page.locator(".public-sponsor-group").first()).toContainText("Published Partner Fixture");
  await expect(page.locator(".public-sponsor-group").last()).toContainText("Published Sponsor Fixture");
  await expect(page.locator(".public-sponsor-card").first().getByAltText("Published Partner Fixture logo")).toBeVisible();

  // Gallery: an even photo grid without captions; a photo opens full size with its caption.
  await page.goto("/gallery");
  await expect(page.getByRole("heading", { level: 1, name: "Gallery" })).toBeVisible();
  const tiles = page.locator(".gallery-grid .gallery-tile");
  await expect(tiles).toHaveCount(2);
  const [first, second] = await Promise.all([tiles.nth(0).boundingBox(), tiles.nth(1).boundingBox()]);
  expect(Math.abs(first!.height - second!.height)).toBeLessThan(1);
  expect(Math.abs(first!.y - second!.y)).toBeLessThan(1);
  await tiles.first().click();
  await expect(page.getByRole("dialog").getByText("On stage")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  for (const [path, heading, section] of [
    ["/events", "Events & schedule", "Nominations and public voting"],
    ["/terms", "Terms of Service", "8. Voting rules"],
    ["/cookies", "Cookie Policy", "What KEA uses"],
    ["/privacy", "Privacy Policy", "Your rights"],
  ] as const) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: section })).toBeVisible();
    await expect(page.locator("main")).not.toContainText("[EDIT IN ADMIN]");
  }
  await expect(page.locator("main")).toContainText("Data Protection and Privacy Act (Cap. 97)");
  await expect(page.locator("main")).toContainText("Ordinance-Law No. 23/010");
  await expect(page.locator("main")).toContainText("Personal Data Protection Office");
  await expect(page.locator(".rich-text li").first()).toBeVisible();
});

test("published page content replaces the built-in copy, but placeholder drafts do not", async ({ page }) => {
  await mockPublicAPI(page);
  await page.route("**/api/v1/public/content**", async (route) => {
    await route.fulfill({ json: { items: [
      { content_key: "public.terms", title: "Approved Terms Fixture", body: { body: "## Fixture heading\n- Fixture rule\n\nFixture paragraph." } },
      { content_key: "public.privacy", title: "Privacy Policy", body: { body: "[EDIT IN ADMIN] Draft privacy text." } },
    ], total: 2, limit: 100, offset: 0 } });
  });
  await page.goto("/terms");
  await expect(page.getByRole("heading", { level: 1, name: "Approved Terms Fixture" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Fixture heading" })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Fixture rule" })).toBeVisible();
  await expect(page.getByText("8. Voting rules")).toHaveCount(0);
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { level: 2, name: "Your rights" })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("[EDIT IN ADMIN]");
});

test("sitemap includes public pages and robot rules point to it", async ({ page }) => {
  await page.goto("/sitemap.xml");
  await expect(page.locator("body")).toContainText("/gallery");
  await expect(page.locator("body")).toContainText("/terms");
  await expect(page.locator("body")).toContainText("/privacy");
  await expect(page.locator("body")).toContainText("/cookies");
  await expect(page.locator("body")).not.toContainText("/membership");
  await page.goto("/robots.txt");
  await expect(page.locator("body")).toContainText("Sitemap:");
  await expect(page.locator("body")).toContainText("/sitemap.xml");
});

test("admin text renders Markdown: bold, italic and links", async ({ page }) => {
  await mockPublicAPI(page);
  await page.route("**/api/v1/public/content**", async (route) => {
    await route.fulfill({ json: { items: [
      { content_key: "public.terms", title: "Formatted Terms", body: { body: "Some **bold words**, some *italic words* and [a link](https://example.com/kea).\n\n1. First\n2. Second" } },
    ], total: 1, limit: 100, offset: 0 } });
  });
  await page.goto("/terms");
  const copy = page.locator("main .markdown");
  await expect(copy.locator("strong")).toHaveText("bold words");
  await expect(copy.locator("em")).toHaveText("italic words");
  await expect(copy.getByRole("link", { name: "a link" })).toHaveAttribute("href", "https://example.com/kea");
  await expect(copy.locator("ol > li")).toHaveCount(2);
  await expect(copy).not.toContainText("**");
});

test("opening one navigation menu closes the other", async ({ page }) => {
  await mockPublicAPI(page);
  await page.goto("/about");
  const recognise = page.locator(".nav-recognise");
  const more = page.locator(".nav-more");
  await expect(async () => {
    await recognise.locator("> summary").click();
    await expect(recognise).toHaveJSProperty("open", true, { timeout: 1000 });
    await more.locator("> summary").click();
    await expect(more).toHaveJSProperty("open", true, { timeout: 1000 });
    await expect(recognise).toHaveJSProperty("open", false, { timeout: 1000 });
  }).toPass({ timeout: 15000 });
});

test("gallery hides photo titles that are only file names", async ({ page }) => {
  await mockPublicAPI(page);
  await page.route("**/api/v1/public/content**", async (route) => {
    await route.fulfill({ json: { items: [{ content_key: "public.gallery", title: "Gallery", body: { intro: "Moments from KEA.", items: [
      { title: "Screenshot 2026 12 09 at 12.27.59", image_url: "/awards-stage.jpg", alt_text: "Screenshot 2026 12 09 at 12.27.59" },
      { title: "IMG_2041", image_url: "/awards-audience.jpg" },
      { title: "Best Male Artist on stage", image_url: "/awards-stage.jpg" },
    ] } }], total: 1, limit: 100, offset: 0 } });
  });
  await page.goto("/gallery");
  const tiles = page.locator(".gallery-tile");
  await expect(tiles).toHaveCount(3);
  await expect(page.locator("main")).not.toContainText("Screenshot");
  await expect(page.locator(".gallery-grid img").first()).toHaveAttribute("alt", "Photo 1 from the Koboko Entertainment Awards");
  await tiles.first().click();
  await expect(page.getByRole("dialog")).not.toContainText("Screenshot");
  await expect(page.getByRole("dialog").locator("figcaption")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await tiles.nth(2).click();
  await expect(page.getByRole("dialog").locator("figcaption")).toHaveText("Best Male Artist on stage");
});
