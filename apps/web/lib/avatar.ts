import { AVATARS, isAvatarKey } from "@toy/shared";

/** アバターのキー（lion など）を絵文字にする */
export function avatarEmoji(key: string): string {
  return isAvatarKey(key) ? AVATARS[key] : "🧸";
}
