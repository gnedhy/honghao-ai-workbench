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
# 界面用的一套：--ds-*，颜色写完整值
import math
def spring(bounce, steps=40):
    """回弹曲线。形状只由回弹决定，时长写在 motion 里：一个周期 T 秒的回弹，时长是 6.2T / (2π(1 - 回弹))。"""
    w = 2 * math.pi; z = 1 - bounce; d = w * math.sqrt(1 - z * z); total = 6.2 / (z * w)
    at = lambda t: 1 - math.exp(-z * w * t) * (math.cos(d * t) + z * w / d * math.sin(d * t))
    return "linear(" + ", ".join(f"{(1 if i == steps else at(total * i / steps)):.4g}" for i in range(steps + 1)) + ")"
N = T["next"]
for c in N["color"] + [{**s, "name": "shadow-" + s["name"]} for s in N["shadow"]]:
    l, d = val(c, "light"), val(c, "dark"); L.append(f"  --ds-{c['name']}: {l};")
    if d != l or "var(" in l: D.append(f"  --ds-{c['name']}: {d};")
L += [f"  --ds-spring: {spring(.4)};", f"  --ds-spring-soft: {spring(.14)};",
      '  --ds-font: Inter, "PingFang SC", MiSans, "HarmonyOS Sans SC", "Microsoft YaHei UI", system-ui, sans-serif;']
for t in N["type"]:
    size, line = t["value"].split("/")
    L.append(f"  --ds-text-{t['name']}: 400 calc({size}px + var(--type-delta))/calc({line}px + var(--type-delta)) var(--ds-font);")
for prefix, group in (("radius-", "radius"), ("", "size"), ("layer-", "layer"), ("motion-", "motion")):
    for t in N[group]: L.append(f"  --ds-{prefix}{t['name']}: {t['value']};")
css = ("/* 搭子 design system — generated from tokens.json. Do not edit by hand. */\n"
       "/* 颜色变量是 RGB 通道：rgb(var(--c-primary)) 或 rgb(var(--c-primary) / 0.8)\n"
       "   字体：font: var(--type-body-md); letter-spacing: var(--tracking-body-md);\n"
       "   深色：<html class=\"dark\">，在常规设置「外观」切换。 */\n"
       ":root {\n  color-scheme: light;\n" + "\n".join(L) + "\n}\n\n:root.dark {\n  color-scheme: dark;\n" + "\n".join(D) + "\n}\n")
(out/"tokens.css").write_text(css, encoding="utf-8")
print("tokens.css regenerated")
