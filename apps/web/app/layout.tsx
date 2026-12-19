import type { Metadata, Viewport } from "next";
import { M_PLUS_Rounded_1c } from "next/font/google";
import "./globals.css";

// 丸みのある書体。ビルド時に取り込み、自分のドメインから配信する（外部への読み込みを増やさない）
const rounded = M_PLUS_Rounded_1c({
  weight: ["500", "700", "800"],
  subsets: ["latin"],
  variable: "--font-rounded",
  display: "swap",
  preload: false,
});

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
  themeColor: "#5ec8f2",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ja" className={rounded.variable}>
      <body>
        <div className="app-column mx-auto min-h-dvh max-w-md">{children}</div>
      </body>
    </html>
  );
}
