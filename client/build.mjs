// Builds the client into dist/: hashed, pre-compressed assets under assets/,
// the icon sprite the server inlines into every page, and manifest.json,
// which tells the server the asset names.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import * as esbuild from "esbuild";

const root = dirname(new URL(import.meta.url).pathname);
const dist = join(root, "dist");
const assets = join(dist, "assets");
rmSync(dist, { recursive: true, force: true });
mkdirSync(assets, { recursive: true });

const pkg = (name) => JSON.parse(readFileSync(join(root, "node_modules", name, "package.json"), "utf8"));
const hash = (data) => createHash("sha256").update(data).digest("base64url").slice(0, 10);

// The HTML a browser renders for a memo depends on the editor and on render.ts;
// a change to either makes stored HTML stale, and browsers render it again.
const renderVersion = hash(
  pkg("@usememos/editor").version +
    pkg("@pierre/highlights").version +
    ["src/editor/render.ts", "src/memos/memo-markdown.ts", "src/memos/markdownStyles.ts", "src/memos/code-highlight.ts", "src/memos/sanitized-html.ts", "src/memos/html-sanitize-schema.ts"]
      .map((f) => readFileSync(join(root, f), "utf8"))
      .join(""),
);

// The attachment preview and the memo selection carry the utilities only they use (app.css skips
// their sources), so they cost the first page nothing. A word another source also has stays in
// app.css, which keeps the sheets from overriding each other's rules.
const sourceFiles = (dir, exts) =>
  readdirSync(join(root, dir), { recursive: true })
    .filter((f) => exts.some((e) => f.endsWith(e)))
    .map((f) => join(root, dir, f));
const lazySources = {
  preview: ["src/preview.ts", "../server/templates/partials/attachment_details.html"].map((f) => join(root, f)),
  select: [join(root, "src/select.ts")],
};
const words = (files) => new Set(files.flatMap((f) => readFileSync(f, "utf8").split(/[\s"'`<>={}]+/)));
mkdirSync(join(root, ".build"), { recursive: true });
const shared = words(
  [...sourceFiles("../server/templates", [".html"]), ...sourceFiles("../server/src", [".rs"]), ...sourceFiles("src", [".ts", ".css"])].filter((f) => !Object.values(lazySources).flat().includes(f)),
);
function lazyUtilities(name) {
  const only = [...words(lazySources[name])].filter((w) => !shared.has(w) && /^!?-?[a-z][a-z0-9:./%-]*$/.test(w.replace(/\[[^\]]*\]|-\([^)]*\)/g, "x")));
  writeFileSync(
    join(root, `.build/${name}.css`),
    `@import "tailwindcss/theme" layer(theme);\n@import "tailwindcss/utilities" layer(utilities) source(none);\n@import "@usememos/ui/tailwind.css";\n@source inline("${only.join(" ")}");\n`,
  );
  execFileSync(join(root, "node_modules/.bin/tailwindcss"), ["-i", `.build/${name}.css`, "-o", `.build/${name}.out.css`, "--minify"], {
    cwd: root,
    stdio: ["ignore", "ignore", "inherit"],
  });
  return readFileSync(join(root, `.build/${name}.out.css`), "utf8");
}
const previewCss = lazyUtilities("preview");
const selectCss = lazyUtilities("select");

// The editor package's rules for its own UI (menus, toolbars, handles) and src/styles/editor.css
// load with the editor; those for a memo's text stay in app.css.
const editorStyles = readFileSync(join(root, "node_modules/@usememos/editor/dist/style.css"), "utf8");
const editorRules = [];
for (let i = 0; i < editorStyles.length; ) {
  const start = i;
  for (let depth = 0; i < editorStyles.length; ) {
    const c = editorStyles[i++];
    if (c === "{") depth++;
    else if (c === "}" && !--depth) break;
  }
  editorRules.push(editorStyles.slice(start, i));
}
const isText = (rule) => /\.mbe-(root|icon)\b/.test(rule) || !/\.mbe-/.test(rule);
writeFileSync(join(root, ".build/editor-text.css"), editorRules.filter(isText).join("\n"));
const editorCss = (
  await esbuild.transform([...editorRules.filter((r) => !isText(r)), readFileSync(join(root, "src/styles/editor.css"), "utf8")].join("\n"), { loader: "css", minify: true })
).code;

const minified = async (text) => (await esbuild.transform(text, { loader: "css", minify: true })).code;
const { toast, drawer } = pruneUiStyles();
const lazyCss = {
  PREVIEW_CSS: JSON.stringify(previewCss),
  SELECT_CSS: JSON.stringify(selectCss),
  TOAST_CSS: JSON.stringify(await minified(toast)),
  DRAWER_CSS: JSON.stringify(await minified(drawer)),
  REACTION_CSS: JSON.stringify(await minified(readFileSync(join(root, "src/styles/reaction-pop.css"), "utf8"))),
};

const result = await esbuild.build({
  absWorkingDir: root,
  entryPoints: { boot: "src/boot.ts" },
  bundle: true,
  splitting: true,
  format: "esm",
  target: ["chrome111", "safari16.4"],
  minify: true,
  legalComments: "none",
  outdir: assets,
  entryNames: "[name]-[hash]",
  chunkNames: "c-[hash]",
  assetNames: "a-[hash]",
  loader: { ".css": "empty", ".wasm": "file" },
  define: { RENDER_VERSION: JSON.stringify(renderVersion), EDITOR_CSS: JSON.stringify(editorCss), ...lazyCss },
  metafile: true,
  logLevel: "warning",
});
const outputs = Object.entries(result.metafile.outputs);
const [bootPath, bootOutput] = outputs.find(([, o]) => o.entryPoint === "src/boot.ts");
const boot = bootPath.split("/").pop();
// The chunks boot imports statically, so pages can preload them alongside it.
const preload = bootOutput.imports.filter((i) => i.kind === "import-statement").map((i) => `assets/${i.path.split("/").pop()}`);

// The UI package ships every component's styles. Rules whose selectors only name `mu-` classes no
// source mentions are dropped; a class built at runtime (`mu-toast-${type}`) keeps its whole prefix.
// Returns the rules for toasts and the drawer apart: they load with the scripts that show them.
function pruneUiStyles() {
  const css = readFileSync(join(root, "node_modules/@usememos/ui/dist/styles.css"), "utf8");
  const sources = [
    ...readdirSync(join(root, "../server/templates"), { recursive: true }).filter((f) => f.endsWith(".html")).map((f) => join(root, "../server/templates", f)),
    ...readdirSync(join(root, "../server/src"), { recursive: true }).filter((f) => f.endsWith(".rs")).map((f) => join(root, "../server/src", f)),
    ...readdirSync(join(root, "src"), { recursive: true }).filter((f) => f.endsWith(".ts") || f.endsWith(".css")).map((f) => join(root, "src", f)),
  ].map((f) => readFileSync(f, "utf8")).join("\n");
  const used = new Set(sources.match(/mu-[a-z0-9-]+/g));
  const prefixes = [...sources.matchAll(/(mu-[a-z0-9-]*-)\$\{/g)].map((m) => m[1]);
  const known = (cls) => used.has(cls) || prefixes.some((p) => cls.startsWith(p));
  const topLevel = (sel) => {
    const parts = [];
    let depth = 0;
    let start = 0;
    for (let j = 0; j < sel.length; j++) {
      if (sel[j] === "(") depth++;
      else if (sel[j] === ")") depth--;
      else if (sel[j] === "," && !depth) {
        parts.push(sel.slice(start, j));
        start = j + 1;
      }
    }
    return [...parts, sel.slice(start)];
  };
  const group = /:(is|where|has|not)\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/g;
  const canMatch = (sel) => {
    let possible = true;
    const own = sel.replace(group, (_, name, list) => {
      possible &&= name === "not" || topLevel(list).some(canMatch);
      return "";
    });
    return possible && (own.match(/\.mu-[a-z0-9-]+/g) ?? []).every((c) => known(c.slice(1)));
  };
  let i;
  let part;
  const partOf = (sel) => /\.mu-(toast|drawer)/.exec(sel)?.[1] ?? "app";
  const keptSelectors = (sel) => topLevel(sel).filter((one) => partOf(one) === part && canMatch(one)).join(",");
  const block = (depth) => {
    let text = "";
    while (i < css.length) {
      while (/\s/.test(css[i] ?? "")) i++;
      if (i >= css.length) break;
      if (css[i] === "}") {
        i++;
        return text;
      }
      const open = css.indexOf("{", i);
      const close = css.indexOf("}", i);
      if (open === -1 || close < open) {
        text += css.slice(i, close);
        i = close;
        continue;
      }
      const semi = css.indexOf(";", i);
      if (css[i] === "@" && semi !== -1 && semi < open) {
        if (part === "app") text += css.slice(i, semi + 1);
        i = semi + 1;
        continue;
      }
      const head = css.slice(i, open);
      i = open + 1;
      if (head.startsWith("@media") || head.startsWith("@supports") || head.startsWith("@layer")) {
        const inner = block(depth + 1);
        if (inner) text += `${head}{${inner}}`;
      } else if (head.startsWith("@")) {
        const end = css.indexOf("}", i);
        const inner = head.startsWith("@keyframes") ? block(depth + 1) : css.slice(i, end);
        if (!head.startsWith("@keyframes")) i = end + 1;
        if (part === "app") text += `${head}{${inner}}`;
      } else {
        const start = i;
        for (let depth = 1; depth; i++) depth += css[i] === "{" ? 1 : css[i] === "}" ? -1 : 0;
        const body = css.slice(start, i - 1);
        const kept = keptSelectors(head);
        if (kept) text += `${kept}{${body}}`;
      }
    }
    return text;
  };
  const pick = (which) => {
    i = 0;
    part = which;
    return block(0);
  };
  mkdirSync(join(root, ".build"), { recursive: true });
  writeFileSync(join(root, ".build/ui-styles.css"), pick("app"));
  return { toast: pick("toast"), drawer: pick("drawer") };
}

execFileSync(join(root, "node_modules/.bin/tailwindcss"), ["-i", "src/styles/app.css", "-o", "dist/app.css", "--minify"], {
  cwd: root,
  stdio: ["ignore", "ignore", "inherit"],
});
const css = readFileSync(join(dist, "app.css"));
const cssName = `app-${hash(css)}.css`;
writeFileSync(join(assets, cssName), css);
rmSync(join(dist, "app.css"));

// Every string literal in a template, the server or a script that names a Lucide icon, plus the ones
// icons.txt lists for names built at runtime. A literal that only looks like an icon name costs a symbol.
const iconDir = join(root, "node_modules/lucide-static/icons");
const sources = (dir, exts) =>
  readdirSync(dir, { recursive: true })
    .filter((f) => exts.some((e) => f.endsWith(e)))
    .map((f) => readFileSync(join(dir, f), "utf8"));
const lucide = new Set(readdirSync(iconDir).map((f) => f.replace(/\.svg$/, "")));
const names = new Set(readFileSync(join(root, "icons.txt"), "utf8").split(/\s+/).filter(Boolean));
for (const src of [...sources(join(root, "../server/templates"), [".html"]), ...sources(join(root, "../server/src"), [".rs"]), ...sources(join(root, "src"), [".ts"])]) {
  for (const m of src.matchAll(/"([a-z][a-z0-9-]*)"/g)) if (lucide.has(m[1])) names.add(m[1]);
}
const iconNames = [...names].sort();
for (const name of iconNames) {
  try {
    readFileSync(join(iconDir, `${name}.svg`));
  } catch {
    throw new Error(`no Lucide icon named ${name}`);
  }
}
const symbols = iconNames.map((name) => {
  const svg = readFileSync(join(iconDir, `${name}.svg`), "utf8");
  const inner = svg
    .replace(/^[\s\S]*?<svg[^>]*>/, "")
    .replace(/<\/svg>\s*$/, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\s*\n\s*/g, "")
    .replace(/<(path|circle|rect|line|polyline|polygon|ellipse)\b/g, '<$1 vector-effect="non-scaling-stroke"');
  return `<symbol id="i-${name}" viewBox="0 0 24 24">${inner}</symbol>`;
});
const mark = readFileSync(join(root, "src/memos-mark.svg"), "utf8").trim();
const sprite = `<svg xmlns="http://www.w3.org/2000/svg">${symbols.join("")}${mark}</svg>`;
const spriteName = `icons-${hash(sprite)}.svg`;
writeFileSync(join(assets, spriteName), sprite);
for (const name of ["favicon.svg", "apple-touch-icon.png"]) writeFileSync(join(dist, name), readFileSync(join(root, "public", name)));

for (const name of readdirSync(assets)) {
  if (!/\.(js|css|svg|json|wasm|map)$/.test(name)) continue;
  const data = readFileSync(join(assets, name));
  writeFileSync(join(assets, `${name}.gz`), gzipSync(data, { level: 9 }));
  writeFileSync(
    join(assets, `${name}.br`),
    brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length } }),
  );
}

writeFileSync(join(dist, "manifest.json"), JSON.stringify({ boot: `assets/${boot}`, preload, css: `assets/${cssName}`, sprite: `assets/${spriteName}`, renderVersion }, null, 2));
console.log(`built boot=${boot} css=${cssName} render=${renderVersion}`);
