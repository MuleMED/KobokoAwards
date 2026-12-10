import { expect, test } from "@playwright/test";

const edition = "00000000-0000-7000-8000-000000000208";
const category = "00000000-0000-7000-8000-000000000208";
const nominee = "00000000-0000-7000-8000-000000000209";
const vote = "00000000-0000-7000-8000-000000000210";

async function mockVoting(page: import("@playwright/test").Page, state: "open" | "paused" | "closed" = "open", signedIn = true, googleSignInAvailable = true, showWhenClosed = false) {
  await page.route("**/api/v1/public/vote-pages", (route) => route.fulfill({ json: { items: [{ slug: "fake-test-awards", name: "Fake Test Awards", year: 2026, state }] } }));
  await page.route(/\/api\/v1\/public\/voting\/status(\?.*)?$/, (route) => route.fulfill({ json: {
    available: true, google_sign_in_available: googleSignInAvailable, edition_id: edition, name: "Fake Test Awards", year: 2026, state,
    timezone: "Africa/Kampala", voting_opens_at_utc: "2026-12-01T05:00:00Z",
    voting_closes_at_utc: "2026-12-30T09:00:00Z", voting_opens_at_eat: "2026-12-01T08:00:00+03:00",
    voting_closes_at_eat: "2026-12-30T12:00:00+03:00", show_vote_page_when_closed: showWhenClosed, show_public_results: true,
  } }));
  await page.route(/\/api\/v1\/public\/voting\/categories(\?.*)?$/, (route) => route.fulfill({ json: { items: [{ id: category, name: "Fake Category", display_order: 1 }] } }));
  await page.route("**/api/v1/public/voting/nominees?**", (route) => route.fulfill({ json: { items: [{ id: nominee, category_id: category, name: "Fake Nominee", bio: "Fixture only", images: [] }] } }));
  await page.route("**/api/v1/editions/*/public/tallies", (route) => route.fulfill({ json: { edition_id: edition, frozen: false, results_published: false, items: [{ category_id: category, category: "Fake Category", nominee_id: nominee, nominee: "Fake Nominee", votes: 5, percentage: 100 }] } }));
  await page.route("**/api/v1/auth/voter/me", (route) => signedIn
    ? route.fulfill({ json: { id: "fake-voter-id", email: "voter@example.invalid" } })
    : route.fulfill({ status: 401, json: { error: { code: "unauthorized", message: "Authentication is required." } } }));
  await page.route("**/api/v1/voter/voting/eligibility?**", (route) => route.fulfill({ json: { can_vote: true, reason: "eligible", next_eligible_at_utc: null, timezone: "Africa/Kampala" } }));
  await page.route("**/api/v1/auth/voter/csrf", (route) => route.fulfill({ json: { csrf_token: "fake-csrf-token" } }));
  await page.route("**/api/v1/voter/voting/votes", (route) => route.fulfill({ status: 201, json: { vote_id: vote, cast_at_utc: "2026-12-01T05:30:00Z", confirmation_url: "/api/v1/voter/voting/confirmation/" + vote } }));
  await page.route("**/api/v1/voter/voting/confirmation/" + vote, (route) => route.fulfill({ json: { vote_id: vote, cast_at_utc: "2026-12-01T05:30:00Z", category_id: category, category: "Fake Category", nominee_id: nominee, nominee: "Fake Nominee" } }));
}

test("voter can submit a vote and receives server confirmation", async ({ page }) => {
  await mockVoting(page);
  await page.goto(`/vote?category=${category}`);
  // Standalone page: the edition is the page heading and the site navbar is not shown.
  await expect(page.getByRole("heading", { level: 1, name: "Fake Test Awards" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main navigation" })).toHaveCount(0);
  await expect(page.locator(".kv-hero").getByText("Voting is open", { exact: true })).toBeVisible();
  await expect(page.getByText(/Closes 30 December 2026 at 12:00 EAT/)).toBeVisible();
  await expect(page.getByText(/one vote per category every 24 hours/).first()).toBeVisible();
  await page.getByRole("button", { name: "Vote for Fake Nominee in Fake Category" }).click();
  await expect(page.getByRole("dialog")).toContainText("Fake Nominee");
  await page.getByRole("button", { name: "Confirm vote" }).click();
  await expect(page.getByText(/Your vote for Fake Nominee in Fake Category was recorded/)).toBeVisible();
  await expect(page.locator(".kv-vote-share")).toHaveText("100%");
  await expect(page.locator(".kv-vote-share")).toHaveAttribute("title", "5 votes");
  await expect(page.getByText("Fixture only")).toHaveCount(0);
});

test("song categories show the song title with the artist name", async ({ page }) => {
  await mockVoting(page);
  await page.route("**/api/v1/public/voting/categories*", (route) => route.fulfill({ json: { items: [{ id: category, name: "Fake Song Category", display_order: 1, nominee_kind: "song" }] } }));
  await page.route("**/api/v1/public/voting/nominees?**", (route) => route.fulfill({ json: { items: [{ id: nominee, category_id: category, name: "Fake Singer", work_title: "Fake Song", bio: "Fixture only", images: [] }] } }));
  await page.goto("/vote");
  const card = page.locator(".kv-card");
  await expect(card.locator(".kv-card-title strong")).toHaveText("Fake Song");
  await expect(card).toContainText("Fake Singer");
  await page.getByRole("button", { name: /^Vote for Fake Song/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Fake Song — Fake Singer");
});

test("category filter and search narrow the ballot", async ({ page }) => {
  await mockVoting(page);
  const second = "00000000-0000-7000-8000-000000000211";
  await page.route("**/api/v1/public/voting/categories*", (route) => route.fulfill({ json: { items: [
    { id: category, name: "Fake Category", display_order: 1 },
    { id: second, name: "Second Fake Category", display_order: 2 },
  ] } }));
  await page.route("**/api/v1/public/voting/nominees?**", (route) => {
    const id = new URL(route.request().url()).searchParams.get("category_id");
    return route.fulfill({ json: { items: id === second
      ? [{ id: "00000000-0000-7000-8000-000000000212", category_id: second, name: "Second Fake Nominee", bio: "Fixture only", images: [] }]
      : [{ id: nominee, category_id: category, name: "Fake Nominee", bio: "Fixture only", images: [] }] } });
  });
  await page.goto("/vote");
  await expect(page.getByRole("heading", { name: "Fake Category", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Second Fake Category", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Categories" }).click();
  const menu = page.getByRole("navigation", { name: "Voting categories" });
  await expect(menu.getByRole("button")).toHaveCount(3);
  await menu.getByRole("button", { name: "Second Fake Category" }).click();
  await expect(page).toHaveURL(new RegExp(`category=${second}`));
  await expect(page.getByRole("button", { name: /^Vote for Fake Nominee/ })).toHaveCount(0);
  await page.getByRole("button", { name: /^Vote for Second Fake Nominee/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Second Fake Category");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Second Fake Category", exact: true }).click();
  await page.getByRole("navigation", { name: "Voting categories" }).getByRole("button", { name: "All categories" }).click();
  await page.getByRole("searchbox", { name: "Find a nominee" }).fill("second");
  await expect(page.getByRole("button", { name: /^Vote for Fake Nominee/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Vote for Second Fake Nominee/ })).toBeVisible();
  await page.getByRole("searchbox", { name: "Find a nominee" }).fill("nobody");
  await expect(page.getByRole("heading", { name: "No matching nominees" })).toBeVisible();
});

test("paused voting shows Google-only sign-in and disables voting", async ({ page }) => {
  await mockVoting(page, "paused", false);
  await page.goto("/vote");
  await expect(page.locator(".kv-hero").getByText("Voting is paused", { exact: true })).toBeVisible();
  await expect(page.getByText("Voting is paused. Your category cooldown continues during a pause.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Vote for Fake Nominee/ })).toBeDisabled();
  await page.getByRole("button", { name: "Sign in", exact: true }).first().click();
  await expect(page.getByRole("link", { name: /continue with google/i })).toHaveAttribute("href", /auth\/voter\/google\/start/);
});

test("unconfigured Google sign-in explains why a preview ballot cannot be submitted", async ({ page }) => {
  await mockVoting(page, "open", false, false);
  await page.goto("/vote");
  await expect(page.locator(".kv-hero").getByText("Voting is open", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /continue with google/i })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toHaveCount(0);
  await expect(page.getByText(/Google voter sign-in is not configured for this preview yet/)).toBeVisible();
  await expect(page.getByText("Voting unlocks once Google sign-in is connected.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Vote for Fake Nominee/ })).toBeDisabled();
});

test("signed-out voters are sent through Google before the vote is submitted", async ({ page }) => {
  await mockVoting(page, "open", false);
  await page.goto("/vote");
  await page.getByRole("button", { name: /^Vote for Fake Nominee/ }).click();
  await expect(page.getByRole("dialog")).toContainText("continue with Google");
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible();
});

test("a failed or cancelled Google sign-in explains itself, without any code step", async ({ page }) => {
  await mockVoting(page, "open", false);
  await page.goto("/vote?signin=cancelled");
  await expect(page.getByRole("status").filter({ hasText: "Sign-in was cancelled" })).toBeVisible();
  await page.goto("/vote?signin=expired");
  await expect(page.getByRole("alert").filter({ hasText: "took too long or was already used" })).toBeVisible();
  await page.goto("/vote?signin=unverified");
  await expect(page.getByRole("alert").filter({ hasText: "must be verified" })).toBeVisible();
  await expect(page.getByText(/one-time code|verification code|OTP/i)).toHaveCount(0);
  // Once signed in, an old reason left in the address is not shown.
  await mockVoting(page, "open", true);
  await page.goto("/vote?signin=failed");
  await expect(page.getByText("Signed in with Google")).toBeVisible();
  await expect(page.getByText("Google sign-in did not complete")).toHaveCount(0);
});

test("closed voting keeps its links but labels them closed", async ({ page }) => {
  await mockVoting(page, "closed", false);
  await page.goto("/");
  await expect(page.locator(".home-feature-vote")).toContainText("VOTING CLOSED");
  await expect(page.locator(".home-feature-vote")).not.toContainText("VOTE NOW");
  await expect(page.locator(".home-hero-intro").getByRole("link", { name: "Voting closed" })).toHaveAttribute("href", "/vote");
  await page.goto("/contact");
  await expect(page.locator("main").getByRole("link", { name: /Vote|Voting/ })).toHaveCount(0);
  await page.goto("/vote");
  await expect(page).toHaveURL(/\/awards\?notice=voting-closed/);
});

test("a category cooldown shows a live countdown and blocks its vote buttons", async ({ page }) => {
  await mockVoting(page, "open", true);
  // Leave margin inside the 23h 59m display bucket for parallel-suite startup.
  const nextEligible = new Date(Date.now() + 23 * 60 * 60 * 1000 + 59 * 60 * 1000 + 50_000).toISOString();
  await page.route("**/api/v1/voter/voting/eligibility?**", (route) => route.fulfill({ json: { can_vote: false, reason: "cooldown", next_eligible_at_utc: nextEligible, timezone: "Africa/Kampala" } }));
  await page.goto("/vote");
  await expect(page.locator(".kv-category").getByText("Voted ✓", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Categories" }).click();
  await expect(page.getByRole("navigation", { name: "Voting categories" }).getByRole("button", { name: /Fake Category · Voted ✓/ })).toBeVisible();
  await expect(page.getByText(/next vote in 23h 59m/).first()).toBeVisible();
  await expect(page.locator("main")).not.toContainText("UTC");
  await expect(page.getByRole("button", { name: /^Vote for Fake Nominee/ })).toBeDisabled();
});

test("when a cooldown ends the page asks the server again, even if the phone clock is wrong", async ({ page }) => {
  await mockVoting(page, "open", true);
  // The phone's clock is a day behind; the server says 2 seconds remain.
  await page.clock.install({ time: Date.now() - 24 * 60 * 60 * 1000 });
  let calls = 0;
  await page.route("**/api/v1/voter/voting/eligibility?**", (route) => {
    calls += 1;
    return route.fulfill({ json: calls === 1
      ? { can_vote: false, reason: "cooldown", next_eligible_at_utc: new Date(Date.now() + 2000).toISOString(), seconds_remaining: 2, timezone: "Africa/Kampala" }
      : { can_vote: true, reason: "eligible", next_eligible_at_utc: null, seconds_remaining: 0, timezone: "Africa/Kampala" } });
  });
  await page.goto("/vote");
  await expect(page.getByRole("button", { name: /^Vote for Fake Nominee/ })).toBeDisabled();
  await page.clock.runFor(3500);
  await expect(page.getByRole("button", { name: /^Vote for Fake Nominee/ })).toBeEnabled();
  expect(calls).toBe(2);
  await expect(page.getByText(/next vote in -/)).toHaveCount(0);
});

test("tapping a nominee opens the photo popup with vote and share", async ({ page }) => {
  await mockVoting(page);
  await page.goto("/vote/fake-test-awards");
  await expect(page.getByRole("heading", { level: 1, name: "Fake Test Awards" })).toBeVisible();
  await page.getByRole("button", { name: "About Fake Nominee" }).click();
  const popup = page.getByRole("dialog", { name: "Fake Nominee" });
  await expect(popup).toContainText("Fake Category");
  await expect(popup.getByRole("button", { name: "Vote for Fake Nominee" })).toBeVisible();
  await expect(popup.getByRole("button", { name: "Share Fake Nominee" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(popup).toHaveCount(0);
});

test("with several vote pages, /vote lets the voter choose one", async ({ page }) => {
  await mockVoting(page);
  await page.route("**/api/v1/public/vote-pages", (route) => route.fulfill({ json: { items: [
    { slug: "fake-test-awards", name: "Fake Test Awards", year: 2026, state: "open" },
    { slug: "fake-choice", name: "Fake People's Choice", year: 2026, state: "scheduled" },
  ] } }));
  await page.goto("/vote");
  await expect(page.getByRole("heading", { level: 1, name: "Choose a vote page" })).toBeVisible();
  await expect(page.getByRole("link", { name: /Fake People's Choice/ })).toHaveAttribute("href", "/vote/fake-choice");
  await page.getByRole("link", { name: /Fake Test Awards/ }).click();
  await expect(page).toHaveURL(/\/vote\/fake-test-awards$/);
  await expect(page.getByRole("heading", { level: 1, name: "Fake Test Awards" })).toBeVisible();
});

test("a closed vote page is a black thank-you page, without the voting board", async ({ page }) => {
  await mockVoting(page, "closed", false, true, true);
  await page.goto("/vote");
  const closed = page.locator("main.kv-closed");
  await expect(closed.getByRole("heading", { level: 1, name: "Voting has closed" })).toBeVisible();
  await expect(closed).toContainText("Thank you for visiting.");
  await expect(closed).toContainText("Fake Test Awards");
  await expect(closed).toHaveCSS("background-color", "rgb(0, 0, 0)");
  await expect(closed.getByRole("link", { name: "Explore the KEA website" })).toHaveAttribute("href", "/");
  await expect(closed.getByRole("navigation", { name: "Explore KEA" }).getByRole("link")).toHaveCount(5);
  // None of the voting board.
  await expect(page.getByText("Fake Nominee")).toHaveCount(0);
  await expect(page.getByPlaceholder("Find a nominee")).toHaveCount(0);
  await expect(page.locator(".kv-hero")).toHaveCount(0);
});
