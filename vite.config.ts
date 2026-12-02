// @ts-expect-error Build helper is native ESM.
import {staticCssImports} from "./scripts/css-module-bindings.mjs";
// @ts-expect-error Build helper is native ESM.
import {chartHelpers} from "./scripts/chart-helpers.mjs";
import { readdirSync, readFileSync } from "node:fs";
import { relative } from "node:path";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const moduleFiles = readdirSync(new URL('./src',import.meta.url),{recursive:true,encoding:'utf8'}).filter(file=>file.endsWith('.module.css')).map(file=>'src/'+file.replaceAll('\\','/')).sort();
const classNames = new Map<string, Map<string,string>>();
const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
// Static controls share one cacheable SVG sheet. Keep the original Lucide component,
// including its accessibility, size, color and stroke-width props.
const chromeIcons = new Set([
  "coins", "columns-2", "layout-dashboard", "sigma", "archive", "arrow-down", "arrow-left", "arrow-right", "arrow-up", "arrow-up-down",
  "arrow-up-right", "badge-dollar-sign", "banknote", "book-open", "bot", "boxes",
  "calculator", "calendar-days", "chart-no-axes-combined", "check", "chevron-down", "chevron-left",
  "chevron-right", "chevron-up", "circle", "circle-alert", "circle-check", "circle-dot",
  "circle-pause", "circle-question-mark", "circle-user-round", "circle-x", "clipboard-check", "clipboard-list",
  "clock-3", "columns-3", "compass", "copy", "database", "download",
  "ellipsis", "external-link", "eye", "eye-off", "file-input", "file-output", "file-pen-line",
  "file-text", "file-up", "files", "flask-conical", "folder-closed", "folder-kanban",
  "folder-open", "funnel-x", "gauge", "git-branch", "grip-vertical", "image-plus",
  "info", "key-round", "library-big", "lightbulb", "list", "list-filter", "list-plus",
  "loader-circle", "lock-keyhole", "log-out", "maximize", "menu", "message-circle", "minimize", "minus", "mouse-pointer-2",
  "newspaper", "notebook-pen", "package", "package-check", "panel-right-close", "panel-right-open",
  "panels-top-left", "pen-line", "pencil", "pencil-ruler", "pin", "pin-off",
  "play", "plus", "puzzle", "refresh-cw", "rocket", "rotate-ccw",
  "rotate-ccw-clock", "rotate-cw", "search", "server", "settings", "shield-check",
  "sliders-horizontal", "square", "square-pen", "tags", "target", "terminal",
  "thumbs-down", "thumbs-up", "trash-2", "trending-down", "trending-up", "triangle-alert",
  "undo-2", "upload", "user-round", "users", "wand-sparkles", "workflow",
  "chevron-first", "x",
]);
// The font preference is set on html. Compute each shared type size once there.
const typeSizes = [9,9.5,10,10.5,11,11.5,12,12.5,13,13.5,14,14.5,15,15.5,16,17,18,19,20,21,22,24,26,28,29,30];
const typeToken = (px:number) => "--f"+String(px).replace(".", "_");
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

export default defineConfig({
  plugins: [react(), chartHelpers, shareChartHelpers(), {
    name: "shared-font-sizes", enforce: "pre", apply: "build",
    transform(code,id) {
      const file=id.replaceAll("\\","/");
      if (!file.includes("/src/") || !file.endsWith(".css")) return;
      const result=code.replace(/calc\(([\d.]+)px\s*\+\s*var\(--ui-font-offset\)\)/g, (expression,n) =>
        typeSizes.includes(Number(n)) ? "var("+typeToken(Number(n))+")" : expression);
      if (file.endsWith("/src/styles.css")) return result+"\n:root{"+typeSizes.map(px =>
        typeToken(px)+":calc("+px+"px + var(--ui-font-offset))").join(";")+"}";
      return result;
    },
  }, {
    name: "static-css-module-bindings",
    enforce: "pre",
    apply: "build",
    transform(code,id) { if (id.endsWith(".tsx")) return staticCssImports(code); },
  }, {
    name: "retain-module-styles",
    enforce: "post",
    apply: "build",
    // CSS must still load when every named class was inlined across JS chunks.
    transform(code,id) { if (id.endsWith(".module.css")) return {code,moduleSideEffects:"no-treeshake"}; },
  }, {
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
        export const { Component, Fragment, StrictMode, Suspense, createContext, forwardRef, lazy, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition, useReducer, createElement, startTransition } = React;`;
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
    modulePreload: false,
    // Keep Oxc's tree shaking before Terser's final compression pass.
    minify: "terser",
    terserOptions: { ecma: 2020, compress: { passes: 3, inline: 1 } },
    // Merge only modules already in the initial static dependency chain.
    // Lazy feature entries stay separate; shared runtime helpers compress together.
    rolldownOptions: { optimization: {inlineConst:{mode:"all",pass:3}}, output: { minify: true, codeSplitting: { groups: [
      // Load the specialist workbench styles together on entry to their lazy views.
      { name: "business-view-styles", test: /[\\/](?:ResearchWorkbench|SalesWorkbench|SalesCalculator|SalesProductPicker|HistoryBrowser|PriceCards|RecordFilters|HelpHint)\.module\.css$/, priority: 25, includeDependenciesRecursively: false },
      // The workbenches share the same lazy chart library.
      { name: "charts-vendor", test: /node_modules[\\/](?:recharts|recharts-scale)[\\/]/, priority: 20, includeDependenciesRecursively: false },
      { name: "initial", tags: ["$initial"] },
      // Keep tiny shared controls together instead of separate sub-kilobyte chunks.
      { name: "shared-controls", test: /(?:src[\\/]screens[\\/]AIRunList\.tsx|src[\\/]components[\\/](?:FilterSummary|Changelog|DecimalInput|LedgerPagination|RecordFilters)\.tsx|lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/](?:copy|grip-vertical)\.mjs)$/, includeDependenciesRecursively: false },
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
