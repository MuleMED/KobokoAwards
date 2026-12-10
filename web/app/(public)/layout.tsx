import "./globals.css";
import { USE_MOCK_API } from "@/lib/api";

// Public website layout.
export default function PublicLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      {USE_MOCK_API && (
        <p role="status" style={{ margin: 0, padding: "6px 16px", background: "#40160f", color: "#f5f3ef", font: "600 12px/1.4 var(--kea-sans)", textAlign: "center" }}>
          Demo mode: showing labelled development fixtures, not real KEA data. No backend is connected.
        </p>
      )}
      {children}
    </>
  );
}
