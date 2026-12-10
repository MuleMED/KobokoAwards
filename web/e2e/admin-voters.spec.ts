import { expect, test } from "@playwright/test";

// The admin voter directory pages, filters and searches on the server: it never loads every voter.
const edition = "00000000-0000-7000-8000-000000000301";
const voter = (i: number) => ({ id: `00000000-0000-7000-8000-${String(i).padStart(12, "0")}`, email: `voter${String(i).padStart(3, "0")}@example.com`, votes: 2,
  first_vote_at_utc: "2026-12-10T08:00:00Z", last_vote_at_utc: new Date(Date.UTC(2026, 11, 10, 12, 0, 0) - i * 1000).toISOString(), status: "active", flagged: i % 10 === 0 });

test("admin voters load page by page and search on the server", async ({ page }) => {
  await page.route("**/api/v1/auth/admin/me", (route) => route.fulfill({ json: { id: "a1", name: "Test Admin", username: "test", email: "admin@example.invalid", role: "super_admin", status: "active" } }));
  await page.route("**/api/v1/admin/editions?**", (route) => route.fulfill({ json: { items: [{ id: edition, name: "Fake Test Awards", slug: "fake-test-awards", year: 2026, voting_state: "open",
    voting_opens_at_utc: null, voting_closes_at_utc: null, show_public_results: true, nominations_open: false, sponsor_placement: "both", has_unpublished_changes: false, winners_published: false }], total: 1, limit: 100, offset: 0 } }));
  const requests: URL[] = [];
  await page.route(`**/api/v1/admin/editions/${edition}/voters?**`, (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    const q = url.searchParams.get("q");
    if (q) return route.fulfill({ json: { items: [voter(120), voter(121)], next_cursor: null, counts: { all: 150, active: 150, flagged: 15, blocked: 0 } } });
    if (url.searchParams.get("cursor") === "page-2") return route.fulfill({ json: { items: Array.from({ length: 50 }, (_, i) => voter(100 + i)), next_cursor: null } });
    return route.fulfill({ json: { items: Array.from({ length: 100 }, (_, i) => voter(i)), next_cursor: "page-2", counts: { all: 150, active: 150, flagged: 15, blocked: 0 } } });
  });

  await page.goto("/admin/voters");
  await expect(page.getByRole("tab", { name: /all 150/i })).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(100);
  expect(requests.length).toBe(1); // one page, not every voter

  await page.getByRole("button", { name: "Show more voters" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(150);
  await expect(page.getByRole("button", { name: "Show more voters" })).toHaveCount(0);
  expect(requests[1].searchParams.get("cursor")).toBe("page-2");

  await page.getByRole("searchbox", { name: "Search voters" }).fill("VOTER12");
  await expect(page.locator("tbody tr")).toHaveCount(2);
  expect(requests.at(-1)?.searchParams.get("q")).toBe("voter12");
  await expect(page.getByRole("tab", { name: /all 150/i })).toBeVisible();
});
