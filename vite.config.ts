import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { relative } from "node:path";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { expandSheet } from "./scripts/expand-is.ts";

const moduleFiles = readdirSync(new URL('./src',import.meta.url),{recursive:true,encoding:'utf8'}).filter(file=>file.endsWith('.module.css')).map(file=>'src/'+file.replaceAll('\\','/')).sort();
const classNames = new Map<string, Map<string,string>>();
const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
// Static controls share one cacheable SVG sheet. Keep the original Lucide component,
// including its accessibility, size, color and stroke-width props.
const chromeIcons = new Set([
  "columns-2", "layout-dashboard", "archive", "arrow-down", "arrow-left", "arrow-right", "arrow-up",
  "arrow-up-right", "book-open", "bot",
  "calculator", "calendar-days", "chart-no-axes-combined", "check", "chevron-down", "chevron-left",
  "chevron-right", "chevron-up", "circle", "circle-alert", "circle-check", "circle-dot",
  "circle-pause", "circle-question-mark", "circle-user-round", "circle-x", "clipboard-check", "clipboard-list",
  "clock-3", "columns-3", "copy", "database", "download",
  "ellipsis", "external-link", "eye", "eye-off",
  "file-text", "file-up", "files", "flask-conical", "folder-closed", "folder-kanban",
  "folder-open", "funnel-x", "gauge", "git-branch", "image-plus",
  "info", "key-round", "library-big", "lightbulb", "list", "list-filter", "list-plus",
  "loader-circle", "lock-keyhole", "log-out", "maximize", "menu", "message-circle", "minimize", "minus",
  "package", "panel-right-close", "panel-right-open",
  "panels-top-left", "pen-line", "pencil", "pin", "pin-off",
  "play", "plus", "puzzle", "refresh-cw", "rocket", "rotate-ccw",
  "rotate-ccw-clock", "rotate-cw", "search", "server", "settings", "shield-check",
  "sliders-horizontal", "square", "square-pen", "tags", "target", "terminal",
  "thumbs-down", "thumbs-up", "toggle-right", "trash-2", "trending-down", "trending-up", "triangle-alert",
  "undo-2", "upload", "user-round", "users", "wand-sparkles",
  "chevron-first", "x",
]);
const require = createRequire(import.meta.url);
let chromeSprite: string;

// Recharts ships the same Babel helpers in each ESM file. Share only exact copies.
function shareChartHelpers(): Plugin {
  const id = "\0recharts-helpers";
  const helper = /^function (ownKeys|_\w+)\([^\n]*\}\r?$/gm;
  const sample = readFileSync(require.resolve("recharts/es6/shape/Rectangle.js"), "utf8");
  const functions = new Map(Array.from(sample.matchAll(helper), match => [match[0], match[1]]));
  return {
    name: "share-chart-helpers",
    apply: "build",
    enforce: "pre",
    resolveId(source) { if (source === id) return id; },
    load(source) {
      if (source === id) return [...functions.keys()].map(line => "export " + line).join("\n");
    },
    transform(code, file) {
      if (!file.includes("/recharts/es6/")) return;
      if (code.includes("import { createSelector } from 'reselect'")) {
        // Creating a selector has no side effects. Unused selectors can be omitted.
        code = code.replace(/(=\s*)createSelector\(/g, "$1/* @__PURE__ */ createSelector(");
      }
      const names: string[] = [];
      const body = code.replace(helper, line => {
        const name = functions.get(line);
        if (!name) return line;
        names.push(name);
        return "";
      });
      return names.length ? `import { ${names.join(", ")} } from ${JSON.stringify(id)};\n${body}` : body;
    },
  };
}

// OpenUI hard-codes English labels and K/M/B units. Replace them at build time so replies stay Chinese.
// Every entry must still match, so an upgrade that moves a label fails the build instead of showing English.
const replyTexts: [RegExp, [string | RegExp, string][]][] = [
  [/@openuidev\/react-ui\/dist\/genui-lib\/index\.mjs$/, [
    ['"Select a date"', '"选择日期"'], ['"Select a range"', '"选择起止日期"'], ['"Select a month"', '"请选择"'], ['"MMM d, yyyy"', '"yyyy-MM-dd"'],
    ['captionLayout: "dropdown",', 'captionLayout: "dropdown", locale: replyLocale,'],
    ['import { DayPicker, getDefaultClassNames } from "react-day-picker";', 'import { DayPicker, getDefaultClassNames } from "react-day-picker";\nimport { zhCN as replyLocale } from "react-day-picker/locale/zh-CN";'],
    ['resetLabel = "Reset", saveLabel = "Save Changes"', 'resetLabel = "还原", saveLabel = "保存修改"'], ['triggerAction("Save Changes"', 'triggerAction("保存修改"'],
    ['`${items.length - visibleItems.length} more`', '`另外 ${items.length - visibleItems.length} 项`'], ['"No data available"', '"暂无数据"'], ['"No data"', '"暂无数据"'], ['"Show less" : "Show more"', '"收起" : "展开"'], ['"All Photos"', '"全部图片"'],
    ['"Copied to clipboard" : "Copy code"', '"已复制" : "复制代码"'], ['"Select an option"', '"请选择"'], ['"Invalid number"', '"请输入数字"'],
    [/(const numberTickFormatter = )[\s\S]*?(?=\nconst createAxisTickFormatter)/, '$1(value) => typeof value !== "number" ? String(value) : Math.abs(value) >= 1e8 ? Number((value / 1e8).toFixed(2)) + "亿" : Math.abs(value) >= 1e4 ? Number((value / 1e4).toFixed(2)) + "万" : String(Number(value.toFixed(2)));'],
    ['if (absValue < 1e5) return', 'if (absValue < 1e15) return'],
    [/(const formatNumber = \(num\) => \{[\s\S]*?)if \(num >= 1e3\) return new Intl[\s\S]*?toLowerCase\(\);/, '$1'],
    ['"X-Axis:"', '"横轴："'], ['"Y-Axis:"', '"纵轴："'], ['label: props.label || field.name,', 'label: props.label,'],
    // Take palette colours in order so no two series share one; fill areas with a flat tint.
    [/(const getDistributedColors = )[\s\S]*?\n};/, '$1(colors, dataLength) => colors.length ? Array.from({ length: Math.max(dataLength, 0) }, (_, i) => colors[i % colors.length]) : [];'],
    [/const GRADIENT_TOP_OPACITY = [^;]+;/, 'const GRADIENT_TOP_OPACITY = .14;'], [/const GRADIENT_BOTTOM_OPACITY = [^;]+;/, 'const GRADIENT_BOTTOM_OPACITY = .14;'],
  ]],
  [/@openuidev\/lang-core\/dist\/validation-[^/]+\.mjs$/, [
    ['"This field is required"', '"请填写这一项"'], ['"At least one option is required"', '"请至少选择一项"'], ['"Please enter a valid email"', '"邮箱格式不对"'], ['"Please enter a valid URL"', '"网址格式不对"'],
    ['"Must be a number"', '"请输入数字"'], ['`Must be at least ${min} characters`', '`至少 ${min} 个字`'], ['`Must be no more than ${max} characters`', '`最多 ${max} 个字`'],
    ['`Must be at least ${min}`', '`不能小于 ${min}`'], ['`Must be no more than ${max}`', '`不能大于 ${max}`'], ['"Invalid format"', '"格式不对"'],
  ]],
];
function localizeReplies() {
  return {
    name: "localize-replies",
    // The inspector loads a script from a public CDN during development.
    resolveId(id: string) { if (id === "@openuidev/devtools") return "\0no-devtools"; },
    load(id: string) { if (id === "\0no-devtools") return "export const OpenUIDevtools = () => null;"; },
    transform(code: string, id: string) {
      const texts = replyTexts.find(([file]) => file.test(id.replaceAll("\\", "/")))?.[1];
      if (!texts) return;
      for (const [from, to] of texts) {
        if (typeof from === "string" ? !code.includes(from) : !from.test(code)) throw new Error("OpenUI text moved: " + from);
        code = typeof from === "string" ? code.replaceAll(from, () => to) : code.replace(from, to);
      }
      return { code, map: null };
    },
  };
}

// Changelog groups name their PR. The merge time comes from git history at build time,
// so nobody writes times by hand; without git history (shallow clone) groups simply have no time.
const changelogFile = "src/components/changelog.json";
function changelogMergeTimes() {
  let merged: Map<number, string> | undefined;
  const times = () => {
    if (merged) return merged;
    merged = new Map();
    try {
      const log = execFileSync("git", ["log", "--first-parent", "--merges", "--format=%cI%x09%s", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      for (const line of log.split("\n")) {
        const match = line.match(/^(\S+)\tMerge pull request #(\d+)\b/);
        if (match && !merged.has(Number(match[2]))) merged.set(Number(match[2]), match[1]);
      }
    } catch { /* no git: groups keep no time */ }
    return merged;
  };
  const withTimes = (source: string) => JSON.stringify((JSON.parse(source) as { groups: { pr?: number; merged_at?: string }[] }[]).map(day => ({
    ...day, groups: day.groups.map(group => group.pr && times().has(group.pr) ? { ...group, merged_at: times().get(group.pr) } : group),
  })));
  return {
    name: "changelog-merge-times",
    configureServer(server: { middlewares: { use: (handler: (req: { url?: string }, res: { setHeader: (k: string, v: string) => void; end: (body: string) => void }, next: () => void) => void) => void } }) {
      server.middlewares.use((req, res, next) => {
        if (req.url !== "/" + changelogFile) return next();
        merged = undefined;
        res.setHeader("Content-Type", "application/json");
        res.end(withTimes(readFileSync(changelogFile, "utf8")));
      });
    },
    generateBundle(_: unknown, bundle: Record<string, { type: string; source?: string | Uint8Array; originalFileNames?: string[] }>) {
      const asset = Object.values(bundle).find(item => item.type === "asset" && item.originalFileNames?.some(name => name.replaceAll("\\", "/").endsWith(changelogFile)));
      if (!asset) throw new Error("changelog.json asset not found");
      asset.source = withTimes(typeof asset.source === "string" ? asset.source : new TextDecoder().decode(asset.source));
    },
  };
}

// WebKit keeps the page blank until every stylesheet arrives, so load it as print and let main.tsx switch it on.
function showLoadingFirst() {
  return {
    name: "show-loading-first",
    apply: "build" as const,
    transformIndexHtml: { order: "post" as const, handler(html: string) {
      const marked = html.replace('<link rel="stylesheet"', '<link id="app-styles" media="print" rel="stylesheet"');
      if (marked === html || marked.split('rel="stylesheet"').length !== 2) throw new Error("index.html: expected exactly one stylesheet");
      return marked;
    } },
  };
}

// 见 scripts/expand-is.ts：让浏览器算样式时能先按类名筛，手机上开聊天、开搜索少卡三分之一。
const unusedCharts = ["calendar-heatmap", "heatmap-chart", "funnel-chart"];
function fasterSelectors(): Plugin {
  return {
    name: "faster-selectors",
    apply: "build",
    enforce: "post",
    generateBundle(_, bundle) {
      const files = Object.values(bundle);
      // 官方把所有图表的样式放在一个文件里；这几种图没有打包进来，样式也不带。
      const used = unusedCharts.filter(name => files.some(file => file.type === "chunk" && file.code.includes(name)));
      if (used.length) throw new Error("这些图表已经在用，要把样式加回来：" + used.join("、"));
      for (const file of files) if (file.type === "asset" && file.fileName.endsWith(".css")) file.source = expandSheet(String(file.source), unusedCharts.map(name => ".openui-" + name));
    },
  };
}

export default defineConfig({
  optimizeDeps: { rolldownOptions: { plugins: [localizeReplies()] } },
  plugins: [react(), shareChartHelpers(), localizeReplies(), showLoadingFirst(), fasterSelectors(), changelogMergeTimes(), {
    name: "compact-static-icon-keys",
    enforce: "pre",
    apply: "build",
    buildStart() {
      const {icons} = require("lucide-react") as typeof import("lucide-react");
      const symbols = [...chromeIcons].map(name => {
        const component = name.split("-").map(word => word[0].toUpperCase() + word.slice(1)).join("");
        const Icon = icons[component as keyof typeof icons];
        if (!Icon) throw new Error("Unknown UI icon: " + name);
        const svg = renderToStaticMarkup(createElement(Icon));
        return '<symbol id="' + name + '" viewBox="0 0 24 24">' + svg.slice(svg.indexOf(">") + 1, -6) + "</symbol>";
      });
      chromeSprite = this.emitFile({type:"asset", name:"ui-controls.svg", source:
        '<svg xmlns="http://www.w3.org/2000/svg">' + symbols.join("") + '</svg>'});
    },
    resolveId(id, importer) {
      // Give production chunks direct ESM bindings to React's own JSX functions.
      // Bind app hooks directly to the same React instance, just like the JSX helpers.
      if (id === "react" && importer?.replaceAll("\\", "/").includes("/src/") && !importer.includes("node_modules")) return "\0react-bindings";
      if (id === "react/jsx-runtime" && importer !== "\0jsx-runtime-bindings") return "\0jsx-runtime-bindings";
      if (id === "virtual:ui-icon-node") return "\0ui-icon-node";
    },
    load(id) {
      if (id === "\0react-bindings") return `import React from "react";
        export default React;
        export const { Component, Fragment, StrictMode, Suspense, createContext, forwardRef, lazy, memo, useCallback, useContext, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition, useReducer, createElement, startTransition, cloneElement, isValidElement } = React;`;
      if (id === "\0jsx-runtime-bindings") return `import runtime from "react/jsx-runtime";
        export const { Fragment, jsx } = runtime;
        ${require("react/jsx-runtime").jsx === require("react/jsx-runtime").jsxs ? "export { jsx as jsxs };" : "export const jsxs = runtime.jsxs;"}
        export default runtime;`;
      if (id === "\0ui-icon-node") return `import make from "lucide-react/dist/esm/createLucideIcon.mjs";
        const sheet = import.meta.ROLLUP_FILE_URL_${chromeSprite};
        export const iconNode = name => [["use", { href: sheet + "#" + name, key: "0" }]];
        export const spriteIcon = name => make(name, iconNode(name));`;
    },
    transform(code, id) {
      if (!id.includes("/lucide-react/dist/esm/icons/") || !id.endsWith(".mjs")) return;
      const name = id.slice(id.lastIndexOf("/") + 1, -4);
      if (chromeIcons.has(name)) {
        return 'import { iconNode, spriteIcon } from "virtual:ui-icon-node";\n' +
          code.replace(/const __iconNode = \[[\s\S]*?\];/, () => `const __iconNode = /* @__PURE__ */ iconNode("${name}");`)
            .replace(/createLucideIcon\(("[-\w]+"), __iconNode\)/, "spriteIcon($1)");
      }
      // Each icon has a fixed child order. React keys need only be unique within that icon.
      let child = 0;
      return code.replace(/\bkey: "[a-z0-9]+"/g, () => `key: "${child++}"`);
    },
  }],
  css: {
    modules: {
      // Compact local IDs; preserve the two selectors used by browser checks.
      generateScopedName: (name, filename) => {
        let names=classNames.get(filename);
        if(!names){names=new Map();classNames.set(filename,names);}
        const file=relative(import.meta.dirname,filename).replaceAll('\\','/');
        let fileIndex=moduleFiles.indexOf(file);
        if(fileIndex<0)fileIndex=moduleFiles.push(file)-1;
        if (!names.has(name)) {
          const index = names.size;
          const fileKey = letters[fileIndex] ?? (fileIndex + "_");
          const suffix = Math.floor(index / letters.length);
          const localKey = letters[index % letters.length] + (suffix || "");
          names.set(name, name === "drawerBody" || name === "expandedRecord"
            ? name + "_" + fileIndex.toString(36)
            : "_" + fileKey + localKey);
        }
        return names.get(name)!;
      },
    },
  },
  // Native imports load modules; Vite still loads their associated CSS.
  build: {
    // 只有通知卡片会直接打开的几页，把它们要用的文件一起下载；全部页面都开，脚本总体积会超过上限。
    modulePreload: { polyfill: false, resolveDependencies: (file, deps) => /(?:Workbench|airesults(?:Review|Reply|Final|Submit|Cases|Overview))[-.]/.test(file) ? deps : deps.filter(dep => dep.endsWith(".css")) },
    // Keep Oxc's tree shaking before Terser's final compression pass.
    minify: "terser",
    terserOptions: { ecma: 2020, compress: { passes: 3, inline: 1 } },
    // Merge only modules already in the initial static dependency chain.
    // Lazy feature entries stay separate; shared runtime helpers compress together.
    rolldownOptions: { output: { minify: true, codeSplitting: { groups: [
      // Load the specialist workbench styles together on entry to their lazy views.
      { name: "business-view-styles", test: /[\\/](?:HelpHint)\.module\.css$/, priority: 25, includeDependenciesRecursively: false },
      // Keep the shared Recharts wrapper with its library. Otherwise the common UI chunk
      // imports Area while Recharts imports its own transitive dependencies from that chunk.
      { name: "charts-vendor", test: /(?:node_modules[\\/](?:recharts|recharts-scale)[\\/])/, priority: 20, includeDependenciesRecursively: false },
      // 回复里的图标由模型从整套 lucide 里挑，用到才下载。一个图标一个文件会有一千六百多个，按前两个字母合成一包；
      // 组件自己固定用到的几个不进这些包，免得打开回复就把整包带下来。
      { name: id => `icons-${id.match(/([^\\/]{1,2})[^\\/]*\.js$/)![1]}`, test: /react-ui[\\/]node_modules[\\/]lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/](?!(?:circle-alert|calendar-days|check|check-check|chevron-(?:down|up|left|right)|copy|info|link|list|rotate-ccw|type|x)\.js$)[^\\/]+\.js$/, priority: 30, includeDependenciesRecursively: false },
      { name: "initial", tags: ["$initial"] },
      // Keep tiny shared controls together instead of separate sub-kilobyte chunks.
      { name: "shared-controls", test: /(?:src[\\/]screens[\\/]AIRunList\.tsx|lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/](?:copy|grip-vertical)\.mjs)$/, includeDependenciesRecursively: false },
    ] } } },
  },
  server: {
    host: "127.0.0.1",
    port: 4173,
    proxy: {
      "/api": "http://127.0.0.1:8000",
    },
  },
});
