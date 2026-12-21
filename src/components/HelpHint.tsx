import {Info} from "lucide-react";
import s from "./HelpHint.module.css";
export function HelpHint({label,detail}: {label?:string;detail:string}) {
  return <span className={s.root} data-tooltip={detail} data-tooltip-tap tabIndex={0} aria-label={detail}>{label}<Info size={14} aria-hidden="true"/></span>;
}
