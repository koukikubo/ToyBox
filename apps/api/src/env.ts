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
  /** Supabase のプロジェクトの URL（https://<project>.supabase.co） */
  SUPABASE_URL: string;
  /** Supabase の秘密鍵（利用者を作る・消すのに使う。Workers の秘密の設定だけに置く） */
  SUPABASE_SECRET_KEY: string;
  /** いまの利用規約の版。登録のときに、この版への同意を求める（FR-002） */
  TERMS_VERSION: string;
  /** 写真の置き場（Workers KV。D-067） */
  IMAGES: KVNamespace;
  /** ログインした利用者ごとの回数の制限（D-062）。設定がない環境では数えない */
  REQUEST_LIMITER?: RateLimit;
  /** 画面のドメイン（CORS で許可する） */
  ALLOWED_ORIGIN: string;
};

/** 管理画面の Worker（toy-admin）の設定（11 §6、D-055）。wrangler.admin.jsonc */
export type AdminEnv = {
  HYPERDRIVE: Hyperdrive;
  /** GitHub の OAuth アプリの Client ID（公開してよい値。D-068）。設定するまでは not-configured */
  GITHUB_CLIENT_ID: string;
  /** GitHub の OAuth アプリの Client secret（Workers の秘密の設定だけに置く） */
  GITHUB_CLIENT_SECRET?: string;
  /** 管理画面のログインの印（Cookie）の署名に使う秘密の値（同上。替えると全員ログアウトになる） */
  ADMIN_SESSION_SECRET?: string;
  /** 写真を配る API のアドレス（https://toy-api.<アカウント>.workers.dev） */
  API_ORIGIN: string;
};
