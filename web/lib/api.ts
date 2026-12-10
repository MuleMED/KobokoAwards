// The one place this website talks to the backend (../api, a Go service; contract in API_CONTRACT.md).
// In the browser, NEXT_PUBLIC_API_BASE_URL is usually "/api/v1", which next.config.ts forwards to the
// backend. On the server (sitemap), a relative base is resolved against API_ORIGIN.
// Set NEXT_PUBLIC_API_BASE_URL to the backend, or NEXT_PUBLIC_USE_MOCK_API=true to run on the
// labelled demo data in mocks/ while the backend is not available.

export const USE_MOCK_API = process.env.NEXT_PUBLIC_USE_MOCK_API === "true";
export const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "").replace(/\/$/, "");

if (!USE_MOCK_API && !API_BASE) {
  console.warn("NEXT_PUBLIC_API_BASE_URL is not set and mock mode is off: API requests will fail.");
}

/** fetch() against the backend API; `path` starts with "/", e.g. "/public/editions". */
export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  if (USE_MOCK_API) {
    const { mockFetch } = await import("@/mocks/handler");
    return mockFetch(path, init);
  }
  const base = typeof window === "undefined" && API_BASE.startsWith("/")
    ? `${(process.env.API_ORIGIN ?? "http://localhost:8080").replace(/\/$/, "")}${API_BASE}`
    : API_BASE;
  return fetch(`${base}${path}`, init);
}

/** Absolute URL for links the browser follows directly (Google sign-in, SSE). */
export function apiURL(path: string): string {
  return `${API_BASE}${path}`;
}
