// The KEA live event (awards night) is on 31 December, 19:00 East Africa Time (16:00 UTC),
// unless an admin sets another date in Settings → General → Live event.

/** 31 December of `year` at 19:00 EAT, as an ISO string in UTC. */
export function defaultEventISO(year: number) {
  return new Date(Date.UTC(year, 11, 31, 16, 0, 0)).toISOString();
}

/** The next 31 December at 19:00 EAT from `now` (this year's, or next year's once it has passed). */
export function upcomingEventISO(now: number) {
  const year = new Date(now).getUTCFullYear();
  const thisYear = defaultEventISO(year);
  return Date.parse(thisYear) > now ? thisYear : defaultEventISO(year + 1);
}
