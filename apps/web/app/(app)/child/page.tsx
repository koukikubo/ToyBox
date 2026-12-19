"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PinScreen } from "@/components/parent-gate";
import { Loading, Logo } from "@/components/ui";
import { useMe } from "@/lib/account";
import { childMode } from "@/lib/api";
import { avatarEmoji } from "@/lib/avatar";

/**
 * 子供の画面（C-01）。おもちゃを見る・出す・交換する画面は第6段階の②で作る。
 * 保護者の画面へ戻るボタンは、子供がうっかり押さないよう 1 秒長押しにする（11 §2.4）
 */
export default function ChildHome() {
  const me = useMe();
  const router = useRouter();
  const [pin, setPin] = useState(false);
  const [childId, setChildId] = useState<string | null>(null);

  useEffect(() => setChildId(childMode.get()), []);
  const child = me?.children.find((c) => c.id === childId);

  useEffect(() => {
    if (me?.mode === "parent") router.replace("/parent/");
  }, [me, router]);

  if (!me) return <Loading />;
  if (pin || !child) return <PinScreen onCancel={child ? () => setPin(false) : undefined} />;

  return (
    <div className="bg-pop-dots min-h-dvh pb-12">
      <header className="flex items-center justify-between border-b-[3px] border-ink bg-white px-4 py-3">
        <Logo />
        <LongPress onDone={() => setPin(true)} />
      </header>
      <main className="space-y-4 p-5 text-center">
        <p className="text-7xl" aria-hidden>{avatarEmoji(child.avatar)}</p>
        <h1 className="text-3xl font-extrabold">{child.nickname} さん、こんにちは！</h1>
        <div className="toy-card p-5">
          <p className="font-bold">おもちゃを みる・だす がめんは、いま つくっているところです。</p>
        </div>
      </main>
    </div>
  );
}

/** 1 秒押し続けると保護者の確認へ */
function LongPress({ onDone }: { onDone: () => void }) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pressing, setPressing] = useState(false);
  const start = () => {
    setPressing(true);
    timer.current = setTimeout(onDone, 1000);
  };
  const stop = () => {
    setPressing(false);
    if (timer.current) clearTimeout(timer.current);
  };
  return (
    <button
      className={`toy-btn select-none text-xs ${pressing ? "bg-sky-light" : ""}`}
      onPointerDown={start}
      onPointerUp={stop}
      onPointerLeave={stop}
      onContextMenu={(e) => e.preventDefault()}
      aria-label="保護者の画面へ（長押し）"
    >
      👪 おとな（長押し）
    </button>
  );
}
