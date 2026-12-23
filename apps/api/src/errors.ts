import type { ContentfulStatusCode } from "hono/utils/http-status";

/**
 * API のエラー（11 §3.3）。code は画面が分岐に使う。message は利用者に見せてよい文だけにする。
 * DB のエラーの文言など、内部の情報は入れない（SEC-08、API-SEC-09）。
 */
export class ApiError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export const errors = {
  unauthenticated: () => new ApiError(401, "unauthenticated", "ログインしてください"),
  notRegistered: () => new ApiError(403, "not_registered", "登録が終わっていません"),
  householdInactive: () => new ApiError(403, "household_inactive", "この家庭は、いまは使えません"),
  parentModeRequired: () => new ApiError(403, "parent_mode_required", "保護者の確認が必要です"),
  childModeRequired: () => new ApiError(403, "child_mode_required", "子供の画面から操作してください"),
  childInvalid: () => new ApiError(403, "child_invalid", "子供を選び直してください"),
  recentLoginRequired: () => new ApiError(403, "recent_login_required", "PIN を入れてください"),
  pinIncorrect: () => new ApiError(403, "pin_incorrect", "PIN が違います"),
  pinLocked: () => new ApiError(403, "pin_locked", "PIN を続けて間違えたため、パスキーでログインし直してください"),
  recoveryFailed: () => new ApiError(422, "recovery_failed", "メールアドレスか復旧コードを確かめてください"),
  invitationLimit: () => new ApiError(422, "invitation_limit", "使われていない招待コードは、同時に3つまでです"),
  activeExchangesExist: () =>
    new ApiError(422, "active_exchanges_exist", "進行中の交換があります。交換が終わるか、キャンセルしてから操作してください"),
  invitationInvalid: () => new ApiError(422, "invitation_invalid", "招待コードを確かめてください"),
  signupPaused: () => new ApiError(422, "signup_paused", "いまは新しい登録を受け付けていません"),
  signupNotFound: () => new ApiError(403, "signup_not_found", "登録の期限が切れました。招待コードから、もう一度登録してください"),
  alreadyRegistered: () => new ApiError(409, "already_registered", "この家庭は、すでに登録されています"),
  listingPaused: () => new ApiError(422, "listing_paused", "いまは おもちゃを だすことが できないよ"),
  childNotEligible: () => new ApiError(422, "child_not_eligible", "ちゅうがくせいに なったので、あたらしく おもちゃを だすことは できないよ"),
  listingReserved: () => new ApiError(422, "listing_reserved", "交換中のおもちゃは、直したり取り下げたりできません"),
  listingStateConflict: () => new ApiError(409, "listing_state_conflict", "この出品は、すでに別の状態になっています"),
  exchangePaused: () => new ApiError(422, "exchange_paused", "いまは あたらしい こうかんの もうしこみが できないよ"),
  exchangeRestricted: () =>
    new ApiError(422, "exchange_restricted", "「相手が来なかった」という報告が続いたため、運営が確認するまで新しい申請と承認はできません"),
  exchangeLimit: () => new ApiError(422, "exchange_limit", "こうかんの もうしこみは 3こ までだよ。いまの こうかんが おわるのを まとう"),
  listingCrowded: () => new ApiError(422, "listing_crowded", "この おもちゃには、もうしこみが たくさん きているよ。また あとで みてみよう"),
  duplicateRequest: () => new ApiError(422, "duplicate_request", "おなじ もうしこみが、もう すすんでいるよ"),
  actionNotAllowed: () => new ApiError(403, "action_not_allowed", "この操作はできません"),
  exchangeStateConflict: () => new ApiError(409, "exchange_state_conflict", "この交換は、すでに別の状態になっています"),
  exchangeNotReservable: () =>
    new ApiError(409, "exchange_not_reservable", "おもちゃの一部が、すでに他の交換に使われているか、公開されていません"),
  receiptAlreadyConfirmed: () => new ApiError(409, "receipt_already_confirmed", "すでに受け取りを確認しています"),
  noShowAfterReceipt: () => new ApiError(422, "no_show_after_receipt", "受け取りを確認した交換は、「来なかった」と報告できません"),
  messagesUnavailable: () => new ApiError(409, "messages_unavailable", "メッセージは、交換が成立してから終わるまで使えます"),
  idempotencyKeyReused: () => new ApiError(422, "idempotency_key_reused", "この操作は受け付けられません。画面を読み込み直してください"),
  thanksUnavailable: () => new ApiError(409, "thanks_unavailable", "ありがとうは、こうかんが おわってから おくれるよ"),
  thanksAlreadySent: () => new ApiError(409, "thanks_already_sent", "ありがとうは、もう おくったよ"),
  alreadyReported: () => new ApiError(409, "already_reported", "この通報は、すでに受け付けています"),
  rateLimited: () => new ApiError(429, "rate_limited", "操作が多すぎます。時間をおいて試してください"),
  unavailable: () => new ApiError(503, "unavailable", "うまくいきませんでした。時間をおいて試してください"),
  notFound: () => new ApiError(404, "not_found", "見つかりません"),
  invalid: (fields: Record<string, string>) => new ApiError(400, "invalid_request", "入力を確かめてください", fields),
};
