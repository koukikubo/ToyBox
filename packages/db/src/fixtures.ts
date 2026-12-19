/** pg の Pool と Client のどちらでも使えるように、query だけを求める */
export type Queryable = {
  query<R extends Record<string, unknown> = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: R[]; rowCount: number | null }>;
};

/**
 * テストのデータを作る（13 §5：テストごとにコードで作る。本物の人の情報は使わない）。
 * 管理者の接続で、制約は通る形で直接入れる。
 */
export class Fixtures {
  private n = 0;
  private regionId?: string;
  private categoryId?: string;

  constructor(private readonly db: Queryable) {}

  private next() {
    this.n += 1;
    return this.n;
  }

  async region(): Promise<string> {
    this.regionId ??= (
      await this.db.query<{ id: string }>(
        // 同じ DB を複数のテストで使っても重ならないよう、あれば使い回す
        "insert into app.regions (name) values ('テスト地区') on conflict (name) do update set name = excluded.name returning id",
      )
    ).rows[0].id;
    return this.regionId;
  }

  async category(): Promise<string> {
    this.categoryId ??= (
      await this.db.query<{ id: string }>(
        "insert into app.categories (name) values ('のりもの') on conflict (name) do update set name = excluded.name returning id",
      )
    ).rows[0].id;
    return this.categoryId;
  }

  async household(): Promise<string> {
    const regionId = await this.region();
    const { rows } = await this.db.query<{ id: string }>(
      "insert into app.households (region_id, display_name) values ($1, $2) returning id",
      [regionId, `家庭${this.next()}`],
    );
    return rows[0].id;
  }

  async child(householdId: string): Promise<string> {
    const { rows } = await this.db.query<{ id: string }>(
      "insert into app.child_profiles (household_id, nickname, birth_month, avatar) values ($1, $2, '2019-04-01', 'lion') returning id",
      [householdId, `子${this.next()}`],
    );
    return rows[0].id;
  }

  /** 保護者（Supabase Auth の利用者 ID と、PIN のハッシュ） */
  async guardian(householdId: string, authUserId: string, pinHash: string | null = null): Promise<string> {
    const { rows } = await this.db.query<{ id: string }>(
      "insert into app.guardians (household_id, auth_user_id, pin_hash) values ($1, $2, $3) returning id",
      [householdId, authUserId, pinHash],
    );
    return rows[0].id;
  }

  /** 招待コード（既定は、別の家庭が発行した14日の期限のもの） */
  async invitation(opts: { code?: string; expiresAt?: string; used?: boolean } = {}): Promise<string> {
    const issuer = await this.household();
    const code = opts.code ?? `INV${this.next()}${Math.random().toString(36).slice(2, 10)}`.toUpperCase();
    await this.db.query(
      `insert into app.invitations (code, issued_by_household_id, expires_at, used_at, created_at)
       values ($1, $2, coalesce($3::timestamptz, now() + interval '14 days'), $4, now() - interval '1 day')`,
      [code, issuer, opts.expiresAt ?? null, opts.used ? new Date() : null],
    );
    return code;
  }

  /** 家庭と子供1人をまとめて作る */
  async family(): Promise<{ householdId: string; childId: string }> {
    const householdId = await this.household();
    return { householdId, childId: await this.child(householdId) };
  }

  async listing(owner: { householdId: string; childId: string }, status = "published"): Promise<string> {
    const categoryId = await this.category();
    const { rows } = await this.db.query<{ id: string }>(
      `insert into app.listings (household_id, child_profile_id, category_id, name, condition, status, published_at)
       values ($1, $2, $3, $4, 'good', $5, now()) returning id`,
      [owner.householdId, owner.childId, categoryId, `おもちゃ${this.next()}`, status],
    );
    return rows[0].id;
  }

  /** 交換を、指定した状態（既定は相手の保護者の承認待ち）で作る */
  async exchange(input: {
    requester: { householdId: string; childId: string };
    partner: { householdId: string; childId: string };
    give: string[];
    get: string[];
    status?: string;
  }): Promise<string> {
    const { rows } = await this.db.query<{ id: string }>(
      `insert into app.exchanges
         (requester_household_id, requester_child_id, partner_household_id, partner_child_id, status, step_deadline_at)
       values ($1, $2, $3, $4, $5, now() + interval '3 days') returning id`,
      [
        input.requester.householdId,
        input.requester.childId,
        input.partner.householdId,
        input.partner.childId,
        input.status ?? "pending_partner_parent",
      ],
    );
    const id = rows[0].id;
    for (const [side, ids] of [
      ["give", input.give],
      ["get", input.get],
    ] as const) {
      for (const listingId of ids) {
        await this.db.query("insert into app.exchange_items (exchange_id, listing_id, side) values ($1, $2, $3)", [
          id,
          listingId,
          side,
        ]);
      }
    }
    return id;
  }
}
