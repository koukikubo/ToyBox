"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, ApiError, childMode, errorMessage, PARENT_MODE_EXPIRED, parentKey, type Me } from "./api";
import { isConfigured } from "./config";
import { supabase } from "./supabase";

/**
 * ログインの状態と、自分の家庭（GET /v1/me）。
 * - signedOut：ログインしていない
 * - registering：ログインしたが、家庭をまだ作っていない（登録の途中）
 * - ready：使える
 * - error：読み込めなかった（つながらない、サーバーの不調、回数の制限など）。もう一度ためせる
 */
type State =
  | { status: "loading" }
  | { status: "signedOut" }
  | { status: "registering" }
  | { status: "ready"; me: Me }
  | { status: "error"; message: string };

type Account = {
  state: State;
  reload: () => Promise<void>;
  /** PIN か、パスキーでログインした直後なら PIN なしで、保護者モードに入る */
  enterParent: (pin?: string) => Promise<void>;
  /** 子供モードに切り替える（保護者モードの鍵をサーバーで無効にする） */
  switchToChild: (childId: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const Ctx = createContext<Account | null>(null);

export function AccountProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: "loading" });

  const reload = useCallback(async (): Promise<void> => {
    if (!isConfigured) return setState({ status: "signedOut" });
    const { data } = await supabase().auth.getSession();
    if (!data.session) return setState({ status: "signedOut" });
    try {
      setState({ status: "ready", me: await api<Me>("/v1/me") });
    } catch (e) {
      if (e instanceof ApiError && e.code === "not_registered") return setState({ status: "registering" });
      if (e instanceof ApiError && e.code === "child_invalid") {
        // 選んでいた子供が、別の端末で削除された。選び直してもらう
        childMode.clear();
        return reload();
      }
      if (e instanceof ApiError && e.status === 401) {
        await supabase().auth.signOut();
        return setState({ status: "signedOut" });
      }
      // ここで止めると、画面がずっと「よみこみちゅう」になる。理由を出し、もう一度ためせるようにする
      setState({ status: "error", message: errorMessage(e) });
    }
  }, []);

  useEffect(() => {
    void reload();
    if (!isConfigured) return;
    const { data } = supabase().auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") void reload();
    });
    const onExpired = () => void reload();
    window.addEventListener(PARENT_MODE_EXPIRED, onExpired);
    // 保護者モードのまま30分さわらなければ、画面の側でも閉じる（子供に渡したとき、保護者の画面を見せたままにしない）
    const checkIdle = () => {
      if (parentKey.get() && parentKey.idleTooLong()) {
        parentKey.clear();
        void reload();
      }
    };
    const timer = window.setInterval(checkIdle, 30 * 1000);
    document.addEventListener("visibilitychange", checkIdle);
    return () => {
      data.subscription.unsubscribe();
      window.removeEventListener(PARENT_MODE_EXPIRED, onExpired);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", checkIdle);
    };
  }, [reload]);

  const value = useMemo<Account>(
    () => ({
      state,
      reload,
      async enterParent(pin) {
        const r = await api<{ parentModeKey: string }>("/v1/parent-mode", {
          method: "POST",
          body: pin ? { pin } : { afterLogin: true },
        });
        parentKey.set(r.parentModeKey);
        await reload();
      },
      async switchToChild(childId) {
        await api("/v1/parent-mode", { method: "DELETE" }).catch(() => undefined);
        parentKey.clear();
        childMode.set(childId);
        await reload();
      },
      async signOut() {
        parentKey.clear();
        childMode.clear();
        await supabase().auth.signOut();
        setState({ status: "signedOut" });
      },
    }),
    [state, reload],
  );
  return (
    <Ctx.Provider value={value}>
      {state.status === "error" ? (
        <LoadError
          message={state.message}
          onRetry={() => {
            setState({ status: "loading" });
            void reload();
          }}
        />
      ) : children}
    </Ctx.Provider>
  );
}

export function useAccount(): Account {
  const a = useContext(Ctx);
  if (!a) throw new Error("AccountProvider の中で使ってください");
  return a;
}

/**
 * ログインと登録が済んでいることを確かめ、済んでいなければ移動する。
 * 済んでいれば自分の家庭を返す
 */
export function useMe(): Me | null {
  const { state } = useAccount();
  const router = useRouter();
  useEffect(() => {
    if (state.status === "signedOut") router.replace("/login/");
    if (state.status === "registering") router.replace("/signup/household/");
  }, [state.status, router]);
  return state.status === "ready" ? state.me : null;
}

/** 読み込めなかったときの画面。子供が見ることもあるので、やさしい言葉にする */
function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="mx-auto flex min-h-[60dvh] max-w-md flex-col items-center justify-center gap-4 p-6 text-center" role="alert">
      <p className="text-5xl" aria-hidden>
        📡
      </p>
      <p className="text-xl font-extrabold">いま つながりにくいよ</p>
      <p className="text-sm font-bold text-ink-soft">{message}</p>
      <button
        className="toy-btn toy-btn-lg toy-btn-green w-full"
        onClick={onRetry}
      >
        もういちど ためす
      </button>
    </div>
  );
}
