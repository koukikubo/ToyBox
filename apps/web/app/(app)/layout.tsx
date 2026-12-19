import { AccountProvider } from "@/lib/account";

/** 本物の画面（API につなぐ）。見本（/demo/）とは別にする（D-042、D-053） */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <AccountProvider>{children}</AccountProvider>;
}
