import type { Metadata } from "next";
import { ToastProvider } from "@/components/ui";
export const metadata: Metadata = { title: "Workspace", robots: { index: false, follow: false } };
export default function AppLayout({ children }: { children: React.ReactNode }) { return <ToastProvider>{children}</ToastProvider>; }
