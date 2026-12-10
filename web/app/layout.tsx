import type { Metadata } from "next";
import { Poppins } from "next/font/google";
import { QueryProvider } from "./providers";

// One typeface across the website and the admin console.
const poppins = Poppins({ subsets: ["latin"], weight: ["300", "400", "500", "600", "700", "800"], display: "swap", variable: "--font-poppins" });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? process.env.NEXT_PUBLIC_PUBLIC_SITE_URL ?? "http://localhost:3000"),
  icons: { icon: "/icon.png" },
  title: { default: "Koboko Entertainment Awards", template: "%s | Koboko Entertainment Awards" },
  description: "Celebrating talent and entertainment excellence with the Koboko Entertainment Awards.",
  openGraph: {
    type: "website",
    siteName: "Koboko Entertainment Awards",
    title: "Koboko Entertainment Awards",
    description: "Celebrating talent and entertainment excellence.",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-scroll-behavior="smooth" className={poppins.variable}>
      <body>
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
