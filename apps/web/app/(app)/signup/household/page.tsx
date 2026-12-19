"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ErrorText, Field, GuestPage, Loading, RecoveryCodeCard } from "@/components/ui";
import { useAccount } from "@/lib/account";
import { api, ApiError, errorMessage } from "@/lib/api";

/** G-06 家庭を作る（FR-001）。表示名と PIN。作ったら復旧コードを見せる（D-051） */
export default function CreateHousehold() {
  const { state, reload, enterParent } = useAccount();
  const router = useRouter();
  const [recoveryCode, setRecoveryCode] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (state.status === "signedOut") router.replace("/signup/");
    if (state.status === "ready" && !recoveryCode) router.replace("/parent/");
  }, [state.status, recoveryCode, router]);

  async function submit(form: FormData) {
    setError(null);
    setFields({});
    const p1 = String(form.get("pin") ?? "");
    if (p1 !== String(form.get("pin2") ?? "")) return setFields({ pin2: "2回目の PIN が違います" });
    setBusy(true);
    try {
      const r = await api<{ recoveryCode: string }>("/v1/households", {
        method: "POST",
        body: { displayName: String(form.get("name") ?? ""), pin: p1 },
      });
      setPin(p1);
      setRecoveryCode(r.recoveryCode);
    } catch (e) {
      if (e instanceof ApiError && e.fields) setFields(e.fields);
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (recoveryCode) {
    return (
      <GuestPage title="登録できました 🎉" back="/">
        <RecoveryCodeCard
          code={recoveryCode}
          doneLabel="子供を登録する"
          onDone={async () => {
            await reload();
            // 決めたばかりの PIN で保護者モードに入る
            await enterParent(pin).catch(() => undefined);
            router.push("/parent/children/?first=1");
          }}
        />
      </GuestPage>
    );
  }
  if (state.status !== "registering") return <Loading />;

  return (
    <GuestPage title="家庭を作る">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(new FormData(e.currentTarget));
        }}
      >
        <Field label="家庭の表示名" hint="交換の相手に見える名前です（20文字まで）。本名でなくてかまいません" error={fields.displayName}>
          <input name="name" required maxLength={20} placeholder="例：やまのおうち" className="toy-input w-full" />
        </Field>
        <Field label="PIN（4桁の数字）" hint="子供の画面から保護者の画面に戻るときに使います。子供に見られないように入れてください" error={fields.pin}>
          <input name="pin" required inputMode="numeric" pattern="\d{4}" maxLength={4} type="password" autoComplete="off" className="toy-input w-full tracking-[0.5em]" />
        </Field>
        <Field label="PIN をもう一度" error={fields.pin2}>
          <input name="pin2" required inputMode="numeric" pattern="\d{4}" maxLength={4} type="password" autoComplete="off" className="toy-input w-full tracking-[0.5em]" />
        </Field>
        <ErrorText error={error} />
        <button className="toy-btn toy-btn-lg toy-btn-red w-full" disabled={busy}>家庭を作る</button>
      </form>
    </GuestPage>
  );
}
