import { DEMO_PARENT_PIN } from "@toy/shared";
import { StoreProvider } from "@/lib/demo-store";

/**
 * 見本で試す（G-02、D-042）。見本のデータだけを使い、API と DB にはつながない。
 * どの画面でも「見本です」の帯と、見本の PIN を出す（UX-09）
 */
export default function DemoLayout({ children }: { children: React.ReactNode }) {
  return (
    <StoreProvider>
      <p role="note" className="flex items-center justify-center gap-2 border-b-[3px] border-ink bg-sun px-3 py-1.5 text-center text-xs font-bold">
        <span className="toy-sticker bg-white">みほん</span>
        実際のおもちゃや家庭ではありません（PIN：{DEMO_PARENT_PIN}）
      </p>
      {children}
    </StoreProvider>
  );
}
