import type { Metadata } from "next";
import { AccountSettings } from "@/components/account-settings";

export const metadata: Metadata = { title: "Akun Saya", robots: { index: false, follow: false } };

export default function AccountPage() {
  return <AccountSettings />;
}
