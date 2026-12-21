// Stamps the app version into index.html and appends ?v=<version> to every
// relative module import, so browsers and GitHub Pages never mix cached
// modules from different releases.
//   node scripts/stamp-version.mjs 0.15.1
import { readFile, writeFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version || "")) {
  console.error("usage: node scripts/stamp-version.mjs <major.minor.patch>");
  process.exit(1);
}
const root = new URL("..", import.meta.url).pathname;
const tag = `?v=${version}`;
const stampSpecifier = (src) => src.replace(/(["'])(\.{1,2}\/[^"'?]+\.js)(\?v=[^"']*)?\1/g, (_, q, path) => `${q}${path}${tag}${q}`);

let html = await readFile(join(root, "index.html"), "utf8");
html = html.replace(/(Hybrid Seas )v\d+\.\d+\.\d+/, `$1v${version}`).replace(/(<small>)v\d+\.\d+\.\d+(<\/small>)/, `$1v${version}$2`);
html = html.replace(/(src=")\.\/src\/main\.js(\?v=[^"]*)?"/, `$1./src/main.js${tag}"`);
await writeFile(join(root, "index.html"), html);

const srcDir = join(root, "src");
let count = 0;
for (const name of await readdir(srcDir)) {
  if (!name.endsWith(".js")) continue;
  const path = join(srcDir, name), before = await readFile(path, "utf8");
  // Only rewrite import/export specifiers and worker URLs.
  const after = before
    .replace(/^(\s*(?:import|export)\b[^;\n]*?\bfrom\s*)(["'][^"']+["'])/gm, (m, head, spec) => head + stampSpecifier(spec))
    .replace(/^(\s*\}\s*from\s*)(["'][^"']+["'])/gm, (m, head, spec) => head + stampSpecifier(spec))
    .replace(/^(\s*import\s*)(["'][^"']+["'])/gm, (m, head, spec) => head + stampSpecifier(spec))
    .replace(/(new URL\(\s*)(["'][^"']+["'])(\s*,\s*import\.meta\.url)/g, (m, head, spec, tail) => head + stampSpecifier(spec) + tail);
  if (after !== before) { await writeFile(path, after); count++; }
}
console.log(`Stamped v${version} into index.html and ${count} modules`);
