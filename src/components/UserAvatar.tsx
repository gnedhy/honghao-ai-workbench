import { useEffect, useState } from "react";
import "./UserAvatar.css";

/** 预设头像的数量，图片在 public/avatars/001.webp … 100.webp。 */
export const AVATAR_COUNT = 100;
export const avatarUrl = (id: number) => `/avatars/${String(id).padStart(3, "0")}.webp`;

/** 账号头像：显示所选的预设头像，没有或加载失败时显示姓名首字。外观尺寸由传入的 className 决定。 */
export function UserAvatar({ user, className }: { user: { id: string; display_name: string; avatar_id?: number | null }; className: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [user.id, user.avatar_id]);
  const picture = user.avatar_id && !failed;
  return <span className={`${className} user-avatar`} data-picture={picture ? "true" : undefined} aria-hidden="true">
    {picture ? <img src={avatarUrl(user.avatar_id!)} alt="" decoding="async" onError={() => setFailed(true)} /> : Array.from(user.display_name)[0]}
  </span>;
}
