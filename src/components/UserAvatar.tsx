import { useEffect, useState } from "react";
import "./UserAvatar.css";

/** 账号头像：有企业微信头像时显示图片，没有或加载失败时显示姓名首字。外观尺寸由传入的 className 决定。 */
export function UserAvatar({ user, className }: { user: { id: string; display_name: string; avatar_version?: string | null }; className: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [user.id, user.avatar_version]);
  const picture = user.avatar_version && !failed;
  return <span className={`${className} user-avatar`} data-picture={picture ? "true" : undefined} aria-hidden="true">
    {picture ? <img src={`/api/users/${encodeURIComponent(user.id)}/avatar?v=${encodeURIComponent(user.avatar_version ?? "")}`} alt="" decoding="async" onError={() => setFailed(true)} /> : Array.from(user.display_name)[0]}
  </span>;
}
