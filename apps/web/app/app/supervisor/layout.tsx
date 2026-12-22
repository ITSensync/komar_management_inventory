import { SupervisorShell } from "@/components/supervisor-shell";

export default function SupervisorLayout({ children }: { children: React.ReactNode }) {
  return <SupervisorShell>{children}</SupervisorShell>;
}
