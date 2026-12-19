"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, childMode, errorMessage, type Me } from "@/lib/api";
import { useAccount, useMe } from "@/lib/account";
import { ErrorText, Loading, Logo, PinPad } from "./ui";

/**
 * 保護者の画面を守る（P-11、11 §2.4）。保護者モードでなければ PIN を求める。
 * パスキーでログインした直後なら、PIN なしで入る（D-046、D-051）
 */
export function RequireParent({ children }: { children: (me: Me) => ReactNode }) {
  const me = useMe();
  const { enterParent } = useAccount();
  const router = useRouter();
  const tried = useRef(false);
  const [trying, setTrying] = useState(true);

  useEffect(() => {
    if (!me || me.mode === "parent" || tried.current) {
      if (me) setTrying(false);
      return;
    }
    tried.current = true;
    enterParent()
      .catch(() => undefined)
      .finally(() => setTrying(false));
  }, [me, enterParent]);

  if (!me || trying) return <Loading />;
  if (me.household.status === "withdrawn") return <Withdrawn />;
  if (me.mode !== "parent") return <PinScreen onCancel={hasChild(me) ? () => router.push("/child/") : undefined} />;
  return <>{children(me)}</>;
}

/** 子供モードで使う子供が選ばれていて、まだ家庭にいるか */
function hasChild(me: Me): boolean {
  const id = childMode.get();
  return !!id && me.children.some((c) => c.id === id);
}

function Withdrawn() {
  const { signOut } = useAccount();
  return (
    <div className="space-y-4 p-6 text-center">
      <Logo />
      <p className="font-bold">この家庭は退会しました。ご利用ありがとうございました。</p>
      <button className="toy-btn" onClick={() => void signOut()}>ログアウト</button>
    </div>
  );
}

/** PIN の入力（P-11） */
export function PinScreen({ onCancel }: { onCancel?: () => void }) {
  const { enterParent, signOut } = useAccount();
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);

  const press = async (d: string) => {
    setError(null);
    const next = (pin + d).slice(0, 4);
    setPin(next);
    if (next.length < 4) return;
    try {
      await enterParent(next);
    } catch (e) {
      setPin("");
      if (e instanceof ApiError && e.code === "pin_locked") setLocked(true);
      setError(errorMessage(e));
    }
  };

  return (
    <div className="bg-pop-stripes flex min-h-dvh flex-col items-center justify-center p-5">
      <div className="toy-card w-full max-w-sm p-6">
        <h1 className="text-xl font-extrabold">保護者の確認</h1>
        <p className="mt-1 text-sm text-ink-soft">PIN（4桁の数字）を入れてください</p>
        <div className="mt-4">
          <PinPad length={pin.length} onDigit={(d) => void press(d)} onBack={() => setPin(pin.slice(0, -1))} onCancel={onCancel} />
        </div>
        <div className="mt-3 min-h-6">
          <ErrorText error={error} />
        </div>
        {locked && (
          <button
            className="toy-btn toy-btn-blue mt-3 w-full"
            onClick={async () => {
              await signOut();
              router.replace("/login/");
            }}
          >
            パスキーでログインし直す
          </button>
        )}
      </div>
    </div>
  );
}
