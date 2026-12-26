#!/usr/bin/env node
// Pre-deploy check of the cache-busting rules:
//  - every HTML page loads app.js with the same ?v= that sw.js precaches
//  - every precached file exists
//  - a change to app.js, theme.js or style.css comes with a sw.js VERSION bump
//    (compared with the previous commit)
//   node scripts/check-assets.mjs [base revision, default HEAD^1]
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(join(root, f), "utf8");
const git = (...args) =>
  execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const tryGit = (...args) => { try { return git(...args); } catch { return null; } };

const errors = [];
const sw = read("sw.js");
const versionOf = (src) => (src.match(/\bVERSION\s*=\s*['"]([^'"]+)['"]/) || [])[1];
const core = sw.match(/\bCORE\s*=\s*\[([\s\S]*?)\]/);
if (!versionOf(sw) || !core) throw new Error("sw.js: VERSION or CORE not found");
const precache = [...core[1].matchAll(/['"]([^'"]+)['"]/g)].map((m) => m[1]);

// ?v= in the pages
const wanted = precache.find((u) => /^\/app\.js(\?|$)/.test(u));
if (!wanted) errors.push("sw.js: app.js is not in the precache list");
let pages = 0;
for (const file of readdirSync(root).filter((f) => f.endsWith(".html"))) {
  for (const m of read(file).matchAll(/<script[^>]+src=["']\/?(app\.js(?:\?[^"']*)?)["']/g)) {
    pages++;
    if (wanted && "/" + m[1] !== wanted)
      errors.push(`${file}: loads /${m[1]} but sw.js precaches ${wanted}`);
  }
}
if (!pages) errors.push("no HTML page loads app.js");

// Precached files exist (clean URLs map to .html)
for (const url of precache) {
  const path = url.split("?")[0].slice(1) || "index.html";
  if (!existsSync(join(root, path)) && !existsSync(join(root, path + ".html")))
    errors.push(`sw.js: precached ${url} has no file`);
}

// VERSION bump
let base = process.argv[2];
if (!base || /^0+$/.test(base)) base = "HEAD^1";
const resolve = () => tryGit("rev-parse", "--verify", "--quiet", `${base}^{commit}`);
if (!resolve() && tryGit("rev-parse", "--is-shallow-repository")?.trim() === "true") {
  if (base === "HEAD^1") tryGit("fetch", "--quiet", "--deepen=1", "origin");
  else tryGit("fetch", "--quiet", "--depth=1", "origin", base);
}
if (!resolve()) {
  errors.push(`cannot compare: commit ${base} is not available (shallow checkout? use fetch-depth: 0)`);
} else {
  const changed = ["app.js", "theme.js", "style.css"].filter(
    (f) => tryGit("diff", "--quiet", base, "--", f) === null,
  );
  const before = tryGit("show", `${base}:sw.js`);
  if (changed.length && before && versionOf(before) === versionOf(sw))
    errors.push(`${changed.join(", ")} changed since ${base} but sw.js VERSION is still '${versionOf(sw)}'`);
}

if (errors.length) {
  console.error(errors.join("\n"));
  console.error(`\ncheck-assets: ${errors.length} problem(s)`);
  process.exit(1);
}
console.log(`check-assets: OK, ${pages} pages load ${wanted}, ${precache.length} precached files exist, VERSION ${versionOf(sw)}`);
