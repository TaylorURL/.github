#!/usr/bin/env node
// Refuses a pull request that adds a database query for every column of a table, which sends the
// browser more than the page shows and slows down as the table grows. Reads only the lines the test
// merge adds. A select chained to a write returns the row it wrote and passes. Run from the repo top
// on GitHub's test merge of the pull request.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 30 });
const QUERY = /\.from\(\s*(['"`])(\w+)\1\s*\)((?:(?!\.from\()[\s\S]){0,300}?)\.select\(\s*(?:\)|(['"`])\*\s*(?:,|\4))/g;
const WRITE = /\.(insert|update|upsert|delete)\(/;

const base = git("cat-file", "-p", "HEAD").match(/^parent (\w+)/m)?.[1];
if (!base) {
  console.log("HEAD has no parent, so it adds nothing.");
  process.exit(0);
}
if (spawnSync("git", ["cat-file", "-e", `${base}^{tree}`]).status !== 0) {
  git("fetch", "--no-tags", "--quiet", "--depth=1", "origin", base);
}

const added = new Map();
let file = "";
let line = 0;
// Renames are followed, so a file that only moved adds nothing.
for (const text of git("-c", "core.quotepath=off", "diff", "-U0", "-M", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", base, "HEAD", "--", "*.js", "*.jsx", "*.ts", "*.tsx", "*.mjs").split("\n")) {
  if (text.startsWith("diff --git ")) file = "";
  else if (!file && text.startsWith("+++ b/")) file = text.slice(6).replace(/\t$/, "");
  else if (text.startsWith("@@ ")) line = Number(text.match(/\+(\d+)/)[1]);
  else if (file && text.startsWith("+")) {
    if (!added.has(file)) added.set(file, new Set());
    added.get(file).add(line);
    line += 1;
  }
}

let found = 0;
for (const [path, lines] of added) {
  const source = readFileSync(path, "utf8");
  for (const match of source.matchAll(QUERY)) {
    // A count with `head: true` brings back no rows.
    if (WRITE.test(match[3]) || /^[^)]*head:\s*true/.test(source.slice(match.index + match[0].length))) continue;
    const at = source.slice(0, match.index + match[0].lastIndexOf(".select(")).split("\n").length;
    if (!lines.has(at)) continue;
    console.log(`::error title=ship:rows,file=${path},line=${at}::${path}:${at} reads every column of ${match[2]}. Name the columns the code uses.`);
    found += 1;
  }
}
if (found) process.exit(1);
console.log("No new query reads whole rows.");
