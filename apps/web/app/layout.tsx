import type { Metadata, Viewport } from "next";
import { StoreProvider } from "@/lib/store";
import "./globals.css";

export const metadata: Metadata = {
  title: "Toy or Toy（プロトタイプ）",
  description: "遊ばなくなったおもちゃを、次の誰かの宝物に。",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
  appleWebApp: { capable: true, title: "Toy or Toy" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f59e0b",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>
        <StoreProvider>
          <div className="mx-auto min-h-dvh max-w-md">{children}</div>
        </StoreProvider>
      </body>
    </html>
  );
}
