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
  pinLocked: () => new ApiError(403, "pin_locked", "PIN を続けて間違えたため、パスワードでログインし直してください"),
  invitationInvalid: () => new ApiError(422, "invitation_invalid", "招待コードを確かめてください"),
  signupPaused: () => new ApiError(422, "signup_paused", "いまは新しい登録を受け付けていません"),
  signupNotFound: () => new ApiError(403, "signup_not_found", "登録の期限が切れました。招待コードから、もう一度登録してください"),
  alreadyRegistered: () => new ApiError(409, "already_registered", "この家庭は、すでに登録されています"),
  listingPaused: () => new ApiError(422, "listing_paused", "いまは おもちゃを だすことが できないよ"),
  childNotEligible: () => new ApiError(422, "child_not_eligible", "12さいに なったので、あたらしく おもちゃを だすことは できないよ"),
  listingReserved: () => new ApiError(422, "listing_reserved", "交換中のおもちゃは、直したり取り下げたりできません"),
  listingStateConflict: () => new ApiError(409, "listing_state_conflict", "この出品は、すでに別の状態になっています"),
  unavailable: () => new ApiError(503, "unavailable", "うまくいきませんでした。時間をおいて試してください"),
  notFound: () => new ApiError(404, "not_found", "見つかりません"),
  invalid: (fields: Record<string, string>) => new ApiError(400, "invalid_request", "入力を確かめてください", fields),
};
