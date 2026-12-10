import { ConsoleShell } from "@/components/admin/shell";

export default function ConsoleLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <ConsoleShell>{children}</ConsoleShell>;
}
