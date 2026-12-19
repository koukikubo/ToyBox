"use client";

import Link from "next/link";
import { Logo } from "@/components/ui";
import { useStore } from "@/lib/store";

// G-01 ようこそ（12 §3.1）。見本で試すか、登録・ログインに進む
const PROMISES = [
  { icon: "🤝", title: "手渡しで交換", text: "近くの家庭と、子供と保護者が一緒に会って交換します" },
  { icon: "🙆", title: "子供が決める", text: "おもちゃをもらう子供が「いいよ」と言ったときだけ進みます" },
  { icon: "🛡️", title: "保護者が見守る", text: "交換も出品も、保護者が確かめてから相手に届きます" },
];

export default function Welcome() {
  const { session } = useStore();
  return (
    <div className="bg-pop-dots min-h-dvh px-5 pb-12 pt-10">
      <div className="text-center">
        <Logo size="lg" />
        <p className="mt-4 text-lg font-bold">遊ばなくなったおもちゃを、<br />次の誰かの宝物に。</p>
        <div className="mt-6 text-6xl" aria-hidden>🚂 🧸 🧩</div>
      </div>

      <ul className="mt-8 space-y-3">
        {PROMISES.map((p) => (
          <li key={p.title} className="toy-card flex items-start gap-3 p-4">
            <span className="text-3xl" aria-hidden>{p.icon}</span>
            <div>
              <p className="font-extrabold">{p.title}</p>
              <p className="text-sm text-ink-soft">{p.text}</p>
            </div>
          </li>
        ))}
      </ul>

      <div className="mt-8 grid gap-3">
        <Link href={session.mode === "child" ? "/child/" : "/parent/"} className="toy-btn toy-btn-lg toy-btn-red">
          見本で試してみる
        </Link>
        <button className="toy-btn" disabled title="本番で使えます">
          招待コードで登録（準備中）
        </button>
        <button className="toy-btn" disabled title="本番で使えます">
          ログイン（準備中）
        </button>
        <p className="text-center text-xs text-ink-soft">登録には、すでに使っている家庭からの招待コードが必要です。</p>
      </div>
    </div>
  );
}
