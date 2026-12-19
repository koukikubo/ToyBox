"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useStore } from "@/lib/demo-store";

/** 見本の入口。前に使っていたモードの画面に進む */
export default function DemoEntry() {
  const { session } = useStore();
  const router = useRouter();
  useEffect(() => {
    router.replace(session.mode === "child" ? "/demo/child/" : "/demo/parent/");
  }, [router, session.mode]);
  return null;
}
