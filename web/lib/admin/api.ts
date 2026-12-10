// The admin console's link to the backend. Its contract is in ADMIN_API_CONTRACT.md.
// Mock mode and the API base URL are shared with the public website (lib/api.ts).
import { API_BASE, USE_MOCK_API } from "@/lib/api";

export { USE_MOCK_API };

/** The website's public address, used for links admins copy and share. */
export const PUBLIC_SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3100").replace(/\/$/, "");

/** fetch() against the backend API; `path` starts with "/", e.g. "/admin/editions". */
export async function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  if (USE_MOCK_API) {
    const { mockFetch } = await import("@/mocks/admin-handler");
    return mockFetch(path, init);
  }
  return fetch(`${API_BASE}${path}`, { credentials: "include", cache: "no-store", ...init });
}
