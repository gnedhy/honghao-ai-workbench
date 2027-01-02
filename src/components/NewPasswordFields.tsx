import { PasswordField } from "./PasswordField";

export const PASSWORD_MIN_LENGTH = 12;
export const newPasswordReady = (password: string, confirm: string) => password.length >= PASSWORD_MIN_LENGTH && password === confirm;

export const passwordStrength = (password: string): "较弱" | "一般" | "较高" => {
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^a-zA-Z0-9]/].filter(kind => kind.test(password)).length;
  return /^(.)\1+$/.test(password) || /^(1234567890?|password|qwerty|admin)/i.test(password) ? "较弱" : kinds >= 3 ? "较高" : "一般";
};

/** 新密码够不够长、两次一不一样，边输边写在一行里。 */
export const passwordHint = (password: string, confirm: string) => {
  const missing = PASSWORD_MIN_LENGTH - password.length;
  if (!password) return `至少 ${PASSWORD_MIN_LENGTH} 位`;
  if (missing > 0) return `还差 ${missing} 位`;
  return `长度够了，安全性${passwordStrength(password)}${confirm ? password === confirm ? "，两次一致" : "，两次不一样" : "，再输一遍"}`;
};

export function NewPasswordFields({ password, confirm, onPassword, onConfirm, disabled }: {
  password: string; confirm: string; onPassword: (value: string) => void; onConfirm: (value: string) => void; disabled?: boolean;
}) {
  const common = { autoComplete: "new-password", maxLength: 1000, disabled, required: true } as const;
  return <>
    <PasswordField label="新密码" value={password} onChange={onPassword} {...common} />
    <PasswordField label="再输一遍" value={confirm} onChange={onConfirm} {...common} />
    <p className="login__hint new-password-hint" role="status">{passwordHint(password, confirm)}</p>
  </>;
}
