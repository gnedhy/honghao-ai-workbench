import { useState, type InputHTMLAttributes } from "react";
import "./textField.css";

type FieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "onChange"> & { label: string; value: string; onChange: (value: string) => void };

/** 一格输入：名称在上，圆头灰底的框在下。 */
export function TextField({ label, onChange, ...input }: FieldProps) {
  return <label className="text-field"><span>{label}</span><input {...input} onChange={event => onChange(event.target.value)} /></label>;
}

/** 密码：右边的「显示」「隐藏」切换明文。 */
export function PasswordField({ label, onChange, ...input }: FieldProps) {
  const [shown, setShown] = useState(false);
  return <label className="text-field"><span>{label}</span><span className="text-field__secret">
    <input aria-label={label} {...input} type={shown ? "text" : "password"} onChange={event => onChange(event.target.value)} />
    <button type="button" disabled={input.disabled} aria-label={`${shown ? "隐藏" : "显示"}${label}`} onClick={() => setShown(!shown)}>{shown ? "隐藏" : "显示"}</button>
  </span></label>;
}
