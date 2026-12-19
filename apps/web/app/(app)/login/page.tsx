"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorText, GuestPage } from "@/components/ui";
import { useAccount } from "@/lib/account";
import { passkeyErrorMessage, supabase } from "@/lib/supabase";

/** G-07 ログイン（FR-003、D-051）。パスキーで入る */
export default function Login() {
  const { reload, enterParent } = useAccount();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function signIn() {
    setBusy(true);
    setError(null);
    const { error } = await supabase().auth.signInWithPasskey();
    if (error) {
      setBusy(false);
      return setError(passkeyErrorMessage(error));
    }
    await reload();
    // パスキーでログインした直後は、PIN なしで保護者モードに入れる（D-046、D-051）
    await enterParent().catch(() => undefined);
    router.replace("/parent/");
  }

  return (
    <GuestPage title="ログイン">
      <p className="text-sm">登録のときに作ったパスキー（顔認証・指紋・画面のロック）でログインします。</p>
      <ErrorText error={error} />
      <button className="toy-btn toy-btn-lg toy-btn-blue w-full" disabled={busy} onClick={() => void signIn()}>
        🔑 パスキーでログイン
      </button>
      <div className="toy-card space-y-2 p-4 text-sm">
        <p className="font-extrabold">パスキーの入ったスマホをなくしたとき</p>
        <p>登録のときに控えた復旧コードで、ログインし直せます。</p>
        <Link href="/recover/" className="toy-btn w-full">復旧コードでログイン</Link>
      </div>
    </GuestPage>
  );
}
