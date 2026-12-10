import type { Metadata } from "next";
import { AdminProviders } from "./providers";
import "./admin.css";

// The admin console: /admin/login and the signed-in pages under app/admin/(console).
// Public links into it are plain <a> tags, so it always loads with only its own stylesheet.
export const metadata: Metadata = {
  title: { absolute: "KEA Admin", template: "%s | KEA Admin" },
  description: "Koboko Entertainment & Media Awards admin console.",
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-page-custom-font, @next/next/google-font-display -- icon font: block avoids flashing ligature names */}
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&display=block" precedence="default" />
      <div className="min-h-screen bg-surface font-sans text-on-surface">
        <AdminProviders>{children}</AdminProviders>
      </div>
    </>
  );
}
