"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ErrorText, Field, GuestPage, InfoText } from "@/components/ui";
import { api, ApiError, errorMessage, type Region } from "@/lib/api";
import { passkeyErrorMessage, signInWithToken, supabase } from "@/lib/supabase";

/**
 * G-03 登録（FR-001, 002, 006、D-051）。
 * 招待コード・メールアドレス・地域・同意 → 1回だけのトークンでログイン → パスキーを作る → 家庭を作る
 */
const TERMS_VERSION = process.env.NEXT_PUBLIC_TERMS_VERSION ?? "draft";

export default function Signup() {
  const router = useRouter();
  const [step, setStep] = useState<"form" | "passkey">("form");
  const [regions, setRegions] = useState<Region[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ items: Region[] }>("/v1/regions", { auth: false })
      .then((r) => setRegions(r.items))
      .catch((e) => setError(errorMessage(e)));
  }, []);

  async function submit(form: FormData) {
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const { tokenHash } = await api<{ tokenHash: string }>("/v1/signup", {
        method: "POST",
        auth: false,
        body: {
          invitationCode: String(form.get("code") ?? ""),
          email: String(form.get("email") ?? ""),
          regionId: String(form.get("region") ?? ""),
          termsVersion: TERMS_VERSION,
          agreeToTerms: form.get("agree") === "on",
        },
      });
      if (!(await signInWithToken(tokenHash))) throw new Error("token");
      setStep("passkey");
    } catch (e) {
      if (e instanceof ApiError && e.fields) setFields(e.fields);
      setError(e instanceof ApiError ? e.message : "うまくいきませんでした。時間をおいてためしてください");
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
    router.push("/signup/household/");
  }

  if (step === "passkey") {
    return (
      <GuestPage title="パスキーを作る">
        <InfoText>
          パスキーは、パスワードの代わりになる鍵です。このスマホの顔認証や指紋、画面のロックでログインできるようになります。
        </InfoText>
        <p className="text-sm">次のボタンを押すと、スマホの確認の画面が出ます。</p>
        <ErrorText error={error} />
        <button className="toy-btn toy-btn-lg toy-btn-blue w-full" disabled={busy} onClick={() => void createPasskey()}>
          パスキーを作る
        </button>
      </GuestPage>
    );
  }

  return (
    <GuestPage title="招待コードで登録">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(new FormData(e.currentTarget));
        }}
      >
        <Field label="招待コード" hint="招待してくれた家庭から受け取ったコード" error={fields.invitationCode}>
          <input name="code" required autoComplete="off" autoCapitalize="characters" className="toy-input w-full font-mono uppercase" />
        </Field>
        <Field label="メールアドレス" hint="ログインの ID に使います。メールは届きません" error={fields.email}>
          <input name="email" type="email" required autoComplete="username webauthn" className="toy-input w-full" />
        </Field>
        <Field label="住んでいる地域" hint="いまは試験の地域の方だけが登録できます" error={fields.regionId}>
          <select name="region" required className="toy-input w-full" defaultValue="">
            <option value="" disabled>選んでください</option>
            {regions.map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </select>
        </Field>
        <label className="flex items-start gap-2 text-sm font-bold">
          <input name="agree" type="checkbox" required className="mt-0.5 h-5 w-5" />
          <span>
            <Link href="/terms/" className="underline">利用規約・プライバシーポリシー・安全のための約束</Link>
            に同意し、選んだ地域に住んでいます
          </span>
        </label>
        <ErrorText error={error} />
        <button className="toy-btn toy-btn-lg toy-btn-red w-full" disabled={busy}>次へ</button>
      </form>
    </GuestPage>
  );
}
