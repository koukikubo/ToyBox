import { GuestPage } from "@/components/ui";

/** G-08 利用規約・プライバシーポリシー・安全のための約束（FR-002）。本文は公開の前に用意する */
export default function Terms() {
  return (
    <GuestPage title="利用規約など" back="/signup/">
      <div className="toy-card space-y-2 p-5 text-sm">
        <p className="font-extrabold">準備中です</p>
        <p>利用規約・プライバシーポリシー・安全のための約束は、試験運用を始める前にここに載せます。</p>
      </div>
    </GuestPage>
  );
}
