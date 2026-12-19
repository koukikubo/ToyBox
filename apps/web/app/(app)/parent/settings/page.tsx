"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { RequireParent } from "@/components/parent-gate";
import { ErrorText, InfoText, ParentPage, PinPad } from "@/components/ui";
import { useAccount } from "@/lib/account";
import { api, errorMessage, type Me } from "@/lib/api";
import { passkeyErrorMessage, supabase } from "@/lib/supabase";

/** P-10 設定（PIN の変更・パスキーの追加・ログアウト・退会。FR-004、FR-007） */
export default function Settings() {
  return <RequireParent>{(me) => <SettingsPage me={me} />}</RequireParent>;
}

function SettingsPage({ me }: { me: Me }) {
  const { signOut } = useAccount();
  const router = useRouter();
  return (
    <ParentPage title="設定" household={me.household.displayName} back="/parent/">
      <ChangePin />
      <AddPasskey />
      <section className="toy-card space-y-3 p-5">
        <h2 className="text-lg font-extrabold">ログアウト</h2>
        <p className="text-sm text-ink-soft">この端末からログアウトします。次はパスキーでログインします。</p>
        <button
          className="toy-btn w-full"
          onClick={async () => {
            await signOut();
            router.replace("/");
          }}
        >
          ログアウトする
        </button>
      </section>
      <Withdraw />
    </ParentPage>
  );
}

function ChangePin() {
  const [open, setOpen] = useState(false);
  const [first, setFirst] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  const [msg, setMsg] = useState<{ error?: string; info?: string }>({});

  function reset() {
    setFirst(null);
    setPin("");
  }

  async function press(d: string) {
    const next = (pin + d).slice(0, 4);
    setPin(next);
    if (next.length < 4) return;
    if (first === null) {
      setFirst(next);
      setPin("");
      return;
    }
    if (first !== next) {
      reset();
      return setMsg({ error: "2回の PIN が違います。はじめから入れてください" });
    }
    try {
      await api("/v1/me/pin", { method: "PUT", body: { pin: next } });
      setOpen(false);
      setMsg({ info: "PIN を変えました" });
    } catch (e) {
      setMsg({ error: errorMessage(e) });
    }
    reset();
  }

  return (
    <section className="toy-card space-y-3 p-5">
      <h2 className="text-lg font-extrabold">PIN を変える</h2>
      {msg.info && <InfoText>{msg.info}</InfoText>}
      {open ? (
        <>
          <p className="text-sm font-bold">{first === null ? "新しい PIN（4桁の数字）" : "もう一度入れてください"}</p>
          <PinPad
            length={pin.length}
            onDigit={(d) => {
              setMsg({});
              void press(d);
            }}
            onBack={() => setPin(pin.slice(0, -1))}
            onCancel={() => {
              reset();
              setOpen(false);
            }}
          />
          <ErrorText error={msg.error ?? null} />
        </>
      ) : (
        <button className="toy-btn w-full" onClick={() => { setMsg({}); setOpen(true); }}>PIN を変える</button>
      )}
    </section>
  );
}

function AddPasskey() {
  const [msg, setMsg] = useState<{ error?: string; info?: string }>({});
  return (
    <section className="toy-card space-y-3 p-5">
      <h2 className="text-lg font-extrabold">パスキーを追加する</h2>
      <p className="text-sm text-ink-soft">もう1台のスマホやパソコンでもログインできるように、この端末にパスキーを作ります。</p>
      {msg.info && <InfoText>{msg.info}</InfoText>}
      <ErrorText error={msg.error ?? null} />
      <button
        className="toy-btn w-full"
        onClick={async () => {
          setMsg({});
          const { error } = await supabase().auth.registerPasskey();
          setMsg(error ? { error: passkeyErrorMessage(error) } : { info: "パスキーを追加しました" });
        }}
      >
        🔑 パスキーを追加する
      </button>
    </section>
  );
}

function Withdraw() {
  const { signOut } = useAccount();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  return (
    <section className="toy-card space-y-3 border-cherry p-5">
      <h2 className="text-lg font-extrabold">退会する</h2>
      {step === 0 ? (
        <button className="w-full text-sm font-bold text-cherry underline" onClick={() => setStep(1)}>退会について見る</button>
      ) : (
        <>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            <li>出しているおもちゃはすべて取り下げます。</li>
            <li>交換の途中なら、終わるまで退会できません。</li>
            <li>退会すると、この家庭は使えなくなります。元に戻せません。</li>
          </ul>
          <ErrorText error={error} />
          <div className="flex gap-3">
            <button className="toy-btn flex-1" onClick={() => setStep(0)}>やめる</button>
            <button
              className="toy-btn toy-btn-red flex-1"
              onClick={async () => {
                setError(null);
                try {
                  await api("/v1/me", { method: "DELETE" });
                  await signOut();
                  router.replace("/");
                } catch (e) {
                  setError(errorMessage(e));
                }
              }}
            >
              退会する
            </button>
          </div>
        </>
      )}
    </section>
  );
}
