"""Regenerate tokens.css from tokens.json.
usage: python design-system/build_tokens.py design-system/tokens.json design-system
本项目不用 Tailwind：只生成 CSS 变量。字号随「设置 → 字号」(--ui-font-offset) 联动，默认档与规范值一致。
"""
import json, sys, pathlib
T = json.load(open(sys.argv[1], encoding="utf-8")); out = pathlib.Path(sys.argv[2])
def hx(h): h=h.lstrip('#'); return " ".join(str(int(h[i:i+2],16)) for i in (0,2,4))
def val(t, th): v=t["value"]; return v if isinstance(v,str) else v.get(th, v["light"])
L, D = [], []
for c in T["color"]["tokens"]:
    l, d = val(c,"light"), val(c,"dark"); L.append(f"  --c-{c['name']}: {hx(l)}; /* {l} */")
    if d != l: D.append(f"  --c-{c['name']}: {hx(d)}; /* {d} */")
for s in T["shadow"]["tokens"]:
    l, d = val(s,"light"), val(s,"dark"); L.append(f"  --{s['name']}: {l};")
    if d != l: D.append(f"  --{s['name']}: {d};")
for fam in ("spacing","radius","size"):
    for t in T[fam]["tokens"]: L.append(f"  --{t['name'].replace('.', '_')}: {t['value']};")
CJK = '"Segoe UI Variable", "Microsoft YaHei UI", "PingFang SC", system-ui, sans-serif'
L += [
  f'  --font-display: "Schibsted Grotesk", {CJK};',
  f'  --font-body: "Commissioner", {CJK};',
  '  --font-mono: "Source Code Pro", "Cascadia Code", Consolas, ui-monospace, monospace;',
  '  /* 默认字号档 --ui-font-offset = 1px，此时差值为 0，字号等于规范值 */',
  '  --type-delta: calc(var(--ui-font-offset, 1px) - 1px);',
]
fam = lambda n: "--font-mono" if n.startswith("mono") else "--font-display" if n.split("-")[0] in ("display","headline","title") else "--font-body"
for g in T["type"]["groups"]:
    for s in g["styles"]:
        n = s["name"]
        L.append(f"  --type-{n}: {s['fontWeight']} calc({s['fontSize']} + var(--type-delta))/calc({s['lineHeight']} + var(--type-delta)) var({fam(n)});")
        L.append(f"  --tracking-{n}: {s.get('letterSpacing','0px')};")
css = ("/* AI小组 design system — generated from tokens.json. Do not edit by hand. */\n"
       "/* 颜色变量是 RGB 通道：rgb(var(--c-primary)) 或 rgb(var(--c-primary) / 0.8)\n"
       "   字体：font: var(--type-body-md); letter-spacing: var(--tracking-body-md);\n"
       "   深色：<html class=\"dark\">，本项目尚未开放切换（见 IMPLEMENTATION.md）。 */\n"
       ":root {\n  color-scheme: light;\n" + "\n".join(L) + "\n}\n\n:root.dark {\n  color-scheme: dark;\n" + "\n".join(D) + "\n}\n")
(out/"tokens.css").write_text(css, encoding="utf-8")
print("tokens.css regenerated")
