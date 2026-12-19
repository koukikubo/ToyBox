import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import pg from "pg";

/**
 * テスト用の PostgreSQL 17（13 §5）。CI ではサービスコンテナ、手元では Docker などで起動する。
 * 管理者として接続し、テストのファイルごとに使い捨てのデータベースを作る。
 */
const ADMIN_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:54329/postgres";

/** テストだけで使う API のロールのパスワード（本番の値ではない。本番は管理画面で設定する） */
const TEST_API_PASSWORD = "toy_api_test_only";

const MIGRATIONS_DIR = join(import.meta.dirname, "../../../supabase/migrations");

export type TestDb = {
  /** 管理者（制約を直接確かめる、データを用意する） */
  admin: pg.Pool;
  /** API のロール（toy_api）。本番の API と同じ権限 */
  api: pg.Pool;
  /** 接続先（API のテストで Hyperdrive の代わりに使う） */
  urls: { admin: string; api: string };
  close: () => Promise<void>;
};

export async function createTestDb(): Promise<TestDb> {
  const name = `toy_test_${randomBytes(6).toString("hex")}`;
  const root = new pg.Client({ connectionString: ADMIN_URL });
  await root.connect();
  try {
    await root.query(`create database ${name}`);
  } finally {
    await root.end();
  }

  const adminUrl = withDatabase(ADMIN_URL, name);
  // ロールはクラスター全体で共有されるため、同時に作ると衝突する。準備の間は1つずつにする
  const lock = new pg.Client({ connectionString: ADMIN_URL });
  await lock.connect();
  await lock.query("select pg_advisory_lock(727001)");
  const setup = new pg.Client({ connectionString: adminUrl });
  await setup.connect();
  try {
    await setup.query(SUPABASE_LIKE_ROLES);
    for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
      const sql = readFileSync(join(MIGRATIONS_DIR, file), "utf8");
      await setup.query("begin");
      await setup.query(sql);
      await setup.query("commit");
    }
    await setup.query(`alter role toy_api with login password '${TEST_API_PASSWORD}'`);
  } finally {
    await setup.end();
    await lock.end(); // 接続を閉じると、ロックも外れる
  }

  const admin = new pg.Pool({ connectionString: adminUrl, max: 4 });
  const apiUrl = new URL(adminUrl);
  apiUrl.username = "toy_api";
  apiUrl.password = TEST_API_PASSWORD;
  const api = new pg.Pool({ connectionString: apiUrl.toString(), max: 10 });

  return {
    admin,
    api,
    urls: { admin: adminUrl, api: apiUrl.toString() },
    close: async () => {
      await api.end();
      await admin.end();
      const r = new pg.Client({ connectionString: ADMIN_URL });
      await r.connect();
      try {
        await r.query(`drop database if exists ${name} with (force)`);
      } finally {
        await r.end();
      }
    },
  };
}

function withDatabase(url: string, db: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  return u.toString();
}

/**
 * Supabase にある主なロールを、素の PostgreSQL にも用意する。
 * 「Data API のロールから app スキーマが見えない」ことを確かめるため（SEC-02）。
 */
const SUPABASE_LIKE_ROLES = `
do $$
begin
  if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end;
$$;
`;
