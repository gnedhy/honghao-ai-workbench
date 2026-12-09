import {useId, type ComponentProps} from "react";
import {Area} from "recharts";

export function PrimaryTrendArea({stroke, ...props}: ComponentProps<typeof Area>) {
  const id = useId();
  return <>
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={stroke} stopOpacity={0.22}/>
        <stop offset="100%" stopColor={stroke} stopOpacity={0}/>
      </linearGradient>
    </defs>
    <Area {...props} stroke={stroke} fill={`url(#${id})`} fillOpacity={1} baseValue="dataMin"/>
  </>;
}
