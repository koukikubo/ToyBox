"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { RequireParent } from "@/components/parent-gate";
import { EmptyNote, ParentPage } from "@/components/ui";
import { useAccount } from "@/lib/account";
import { avatarEmoji } from "@/lib/avatar";
import type { Me } from "@/lib/api";

/** P-01 保護者のホーム（最小。承認待ちや取引は第6段階の③で足す） */
export default function ParentHome() {
  return <RequireParent>{(me) => <Home me={me} />}</RequireParent>;
}

function Home({ me }: { me: Me }) {
  const { switchToChild } = useAccount();
  const router = useRouter();
  return (
    <ParentPage title="ホーム" household={me.household.displayName}>
      {me.unreadNotifications > 0 && (
        <p className="toy-card bg-sun-light p-4 font-bold">🔔 まだ読んでいないお知らせが {me.unreadNotifications} 件あります</p>
      )}

      <section className="toy-card space-y-3 p-5">
        <h2 className="text-lg font-extrabold">子供の画面にする</h2>
        <p className="text-sm text-ink-soft">子供にスマホを渡す前に、使う子供を選んでください。保護者の画面に戻るには PIN が要ります。</p>
        {me.children.length === 0 ? (
          <EmptyNote>まだ子供が登録されていません。</EmptyNote>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {me.children.map((c) => (
              <button
                key={c.id}
                className="toy-btn flex-col gap-1 py-4"
                onClick={async () => {
                  await switchToChild(c.id);
                  router.push("/child/");
                }}
              >
                <span className="text-4xl" aria-hidden>{avatarEmoji(c.avatar)}</span>
                <span className="font-extrabold">{c.nickname}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <nav className="grid gap-3">
        <Link href="/parent/children/" className="toy-btn justify-between">👧 子供の登録・変更 <span aria-hidden>›</span></Link>
        <Link href="/parent/invitations/" className="toy-btn justify-between">✉️ 招待コード <span aria-hidden>›</span></Link>
        <Link href="/parent/settings/" className="toy-btn justify-between">⚙️ 設定 <span aria-hidden>›</span></Link>
      </nav>
    </ParentPage>
  );
}
