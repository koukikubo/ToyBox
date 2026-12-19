/** Workers の設定と秘密情報（11 §9、10 §9.4） */
export type Env = {
  /** DB への接続（ADR-04：Workers → Hyperdrive → Supabase） */
  HYPERDRIVE: Hyperdrive;
  /** Supabase Auth のトークンの発行者（https://<project>.supabase.co/auth/v1） */
  AUTH_ISSUER: string;
  /** Supabase Auth の公開鍵（https://<project>.supabase.co/auth/v1/.well-known/jwks.json） */
  AUTH_JWKS_URL: string;
  /** 保護者モードの鍵と PIN のハッシュに使う秘密の値（Workers の秘密の設定だけに置く） */
  PARENT_MODE_SECRET: string;
  /** 画面のドメイン（CORS で許可する） */
  ALLOWED_ORIGIN: string;
};
