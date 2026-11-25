import { readdirSync } from "node:fs";
import { relative } from "node:path";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const moduleFiles = readdirSync(new URL('./src',import.meta.url),{recursive:true,encoding:'utf8'}).filter(file=>file.endsWith('.module.css')).map(file=>'src/'+file.replaceAll('\\','/')).sort();
const classNames = new Map<string, Map<string,string>>();
const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
// Static controls share one cacheable SVG sheet. Keep the original Lucide component,
// including its accessibility, size, color and stroke-width props.
const chromeIcons = new Set([
  "boxes", "pencil-ruler", "file-text", "file-up", "wand-sparkles", "badge-dollar-sign",
  "database", "flask-conical", "clipboard-check", "sliders-horizontal",
  "archive", "arrow-up-down", "book-open", "circle-alert", "circle-dot", "circle-pause",
  "circle-x", "eye", "file-input", "file-output", "git-branch", "lightbulb", "menu",
  "panel-right-open", "play", "square", "tags", "undo-2", "workflow",
  "clipboard-list", "library-big", "folder-kanban", "message-circle", "shield-check",
  "circle-question-mark", "folder-open", "rotate-ccw-clock", "notebook-pen", "package-check",
  "banknote", "bot", "chevron-up", "circle-check", "circle-user-round", "compass",
  "eye-off", "file-pen-line", "files", "funnel-x", "gauge", "image-plus", "key-round",
  "list-filter", "lock-keyhole", "log-out", "ellipsis", "mouse-pointer-2", "panel-right-close",
  "pin", "pin-off", "puzzle", "rocket", "rotate-cw", "server", "settings", "square-pen",
  "target", "terminal", "thumbs-down", "thumbs-up", "upload", "user-round", "users",
]);
const require = createRequire(import.meta.url);
let chromeSprite: string;

export default defineConfig({
  plugins: [react(), {
    name: "compact-static-icon-keys",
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
    transform(code, id) {
      if (!id.includes("/lucide-react/dist/esm/icons/") || !id.endsWith(".mjs")) return;
      const name = id.slice(id.lastIndexOf("/") + 1, -4);
      if (chromeIcons.has(name)) {
        return code.replace(/const __iconNode = \[[\s\S]*?\n\];/, () =>
          'const __iconNode = [["use",{href:import.meta.ROLLUP_FILE_URL_' + chromeSprite + '+"#' + name + '",key:"0"}]];');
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
    terserOptions: { ecma: 2020, compress: { passes: 2, inline: 1 } },
    // Merge only modules already in the initial static dependency chain.
    // Lazy feature entries stay separate; shared runtime helpers compress together.
    rolldownOptions: { output: { minify: true, codeSplitting: { groups: [
      // The workbenches share the same lazy chart library.
      { name: "charts-vendor", test: /node_modules[\\/](?:recharts|recharts-scale)[\\/]/, priority: 20, includeDependenciesRecursively: false },
      { name: "initial", tags: ["$initial"] },
      // Keep tiny shared controls together instead of separate sub-kilobyte chunks.
      { name: "shared-controls", test: /(?:src[\\/]components[\\/](?:FilterSummary|Changelog)\.tsx|lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/](?:copy|grip-vertical)\.mjs)$/, includeDependenciesRecursively: false },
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
