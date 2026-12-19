"use client";

// Phase 0 のモック API。状態はブラウザの localStorage に保存する。
// Phase 1 では、この中身を本物の API の呼び出しに差し替える（07_architecture.md §5）。

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createMockState, processDeadlines, STATE_VERSION, type Actor, type AppState, type Mode, type Result } from "@toy/shared";

const STORAGE_KEY = "toy-or-toy-demo";

export interface Session {
  familyId: string;
  mode: Mode;
  childId?: string;
}

interface Stored {
  state: AppState;
  session: Session;
}

interface Store {
  state: AppState;
  session: Session;
  actor: Actor;
  /** 業務ルールの関数を実行し、成功したら保存する。失敗したらエラーメッセージを返す */
  run: (fn: (s: AppState, actor: Actor, newId: string, now: Date) => Result<AppState>) => string | null;
  update: (fn: (s: AppState) => AppState) => void;
  setSession: (s: Session) => void;
  reset: () => void;
}

const Ctx = createContext<Store | null>(null);

function initial(): Stored {
  return { state: createMockState(), session: { familyId: "fA", mode: "parent" } };
}

function load(): Stored {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return initial();
    const parsed = JSON.parse(raw) as Stored;
    if (parsed.state?.version !== STATE_VERSION) return initial();
    // 本番では定期実行で行う期限の処理を、プロトタイプでは読み込み時と操作の前に行う（T-04）
    return { ...parsed, state: processDeadlines(parsed.state, new Date()) };
  } catch {
    return initial();
  }
}

function newId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Stored | null>(null);

  useEffect(() => {
    setData(load());
  }, []);

  useEffect(() => {
    if (data) localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  }, [data]);

  const run = useCallback<Store["run"]>(
    (fn) => {
      if (!data) return "読み込み中です";
      const actor: Actor = { ...data.session };
      const now = new Date();
      const current = processDeadlines(data.state, now);
      const r = fn(current, actor, newId(), now);
      if (!r.ok) {
        if (current !== data.state) setData({ ...data, state: current });
        return r.error;
      }
      setData({ ...data, state: r.value });
      return null;
    },
    [data],
  );

  const store = useMemo<Store | null>(() => {
    if (!data) return null;
    return {
      state: data.state,
      session: data.session,
      actor: { ...data.session },
      run,
      update: (fn) => setData((d) => (d ? { ...d, state: fn(d.state) } : d)),
      setSession: (session) => setData((d) => (d ? { ...d, session } : d)),
      reset: () => setData(initial()),
    };
  }, [data, run]);

  if (!store) {
    return <div className="flex min-h-dvh items-center justify-center text-gray-400">よみこみちゅう…</div>;
  }
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("StoreProvider の中で使ってください");
  return s;
}
