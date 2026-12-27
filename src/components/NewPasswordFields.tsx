import { Check, X } from "lucide-react";

export const PASSWORD_MIN_LENGTH = 12;
export const newPasswordReady = (password: string, confirm: string) => password.length >= PASSWORD_MIN_LENGTH && password === confirm;

/** 新密码和确认新密码：各自符合要求打绿勾，不符合打红叉并写明差在哪。 */
export function NewPasswordFields({ password, confirm, onPassword, onConfirm, disabled, autoFocus }: {
  password: string; confirm: string; onPassword: (value: string) => void; onConfirm: (value: string) => void; disabled?: boolean; autoFocus?: boolean;
}) {
  const missing = PASSWORD_MIN_LENGTH - password.length;
  const field = (label: string, value: string, change: (value: string) => void, ok: boolean, text: string, focus = false) => <label><span>{label}</span>
    <input type="password" aria-label={label} autoComplete="new-password" required maxLength={1000} autoFocus={focus} disabled={disabled} aria-invalid={Boolean(value) && !ok} value={value} onChange={event => change(event.target.value)} />
    {value && <span className="password-advice" data-match={ok} role="status">{ok ? <Check size={14} aria-hidden="true" /> : <X size={14} aria-hidden="true" />}{text}</span>}</label>;
  return <>
    {field("新密码", password, onPassword, missing <= 0, missing <= 0 ? "长度符合要求" : `至少 ${PASSWORD_MIN_LENGTH} 位，还差 ${missing} 位`, autoFocus)}
    {field("确认新密码", confirm, onConfirm, confirm === password, confirm === password ? "两次一致" : "两次不一致")}
  </>;
}
