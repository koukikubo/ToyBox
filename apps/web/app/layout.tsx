import type { Metadata, Viewport } from "next";
import "./globals.css";

// 書体は、端末に入っているゴシック体を使う（globals.css。読み込みを増やさない。D-069）

export const metadata: Metadata = {
  title: "Toy or Toy",
  description: "遊ばなくなったおもちゃを、次の誰かの宝物に。",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg", apple: "/icon.svg" },
  appleWebApp: { capable: true, title: "Toy or Toy" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f6f5f1",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja">
      <body>
        {/* 幅は画面ごとに決める：子供とログイン前はスマホの幅の列（.phone-column）、保護者は広く使う（D-069） */}
        {children}
      </body>
    </html>
  );
}
