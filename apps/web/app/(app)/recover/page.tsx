"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ErrorText, Field, GuestPage, InfoText, RecoveryCodeCard } from "@/components/ui";
import { useAccount } from "@/lib/account";
import { api, errorMessage } from "@/lib/api";
import { passkeyErrorMessage, signInWithToken, supabase } from "@/lib/supabase";

/**
 * 復旧コードでログインし直す（D-051）。
 * 前のパスキーは使えなくなるので、新しいパスキーを作り、新しい復旧コードを控えてもらう
 */
export default function Recover() {
  const { reload } = useAccount();
  const router = useRouter();
  const [step, setStep] = useState<"form" | "passkey" | "code">("form");
  const [newCode, setNewCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(form: FormData) {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ tokenHash: string; recoveryCode: string }>("/v1/recovery", {
        method: "POST",
        auth: false,
        body: { email: String(form.get("email") ?? ""), recoveryCode: String(form.get("code") ?? "") },
      });
      if (!(await signInWithToken(r.tokenHash))) throw new Error("token");
      setNewCode(r.recoveryCode);
      setStep("passkey");
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function createPasskey() {
    setBusy(true);
    setError(null);
    const { error } = await supabase().auth.registerPasskey();
    setBusy(false);
    if (error) return setError(passkeyErrorMessage(error));
    setStep("code");
  }

  if (step === "passkey") {
    return (
      <GuestPage title="新しいパスキーを作る">
        <InfoText>前のパスキーは使えなくしました。この端末で新しいパスキーを作ってください。</InfoText>
        <ErrorText error={error} />
        <button className="toy-btn toy-btn-lg toy-btn-blue w-full" disabled={busy} onClick={() => void createPasskey()}>
          パスキーを作る
        </button>
      </GuestPage>
    );
  }
  if (step === "code") {
    return (
      <GuestPage title="新しい復旧コード">
        <InfoText>使った復旧コードは、もう使えません。新しい復旧コードを控えてください。</InfoText>
        <RecoveryCodeCard
          code={newCode}
          doneLabel="はじめる"
          onDone={async () => {
            await reload();
            router.replace("/parent/");
          }}
        />
      </GuestPage>
    );
  }

  return (
    <GuestPage title="復旧コードでログイン" back="/login/">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(new FormData(e.currentTarget));
        }}
      >
        <Field label="メールアドレス">
          <input name="email" type="email" required autoComplete="username" className="toy-input w-full" />
        </Field>
        <Field label="復旧コード" hint="20文字（ハイフンはなくてもかまいません）">
          <input name="code" required autoComplete="off" autoCapitalize="characters" className="toy-input w-full font-mono uppercase" />
        </Field>
        <ErrorText error={error} />
        <button className="toy-btn toy-btn-lg toy-btn-blue w-full" disabled={busy}>ログインする</button>
      </form>
    </GuestPage>
  );
}
