#!/usr/bin/env node
// Refuses a pull request to a public repo that adds a secret, a personal phone number or email, or a
// private network address. Reads only the lines the test merge adds. A value main already holds
// passes, and so does one listed under "public" in .ship.json, which is where a business's own
// published number or address goes. The log is public too, so a finding names its place, never its
// value. Run from the repo top on GitHub's test merge of the pull request.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 30 });

const RULES = [
  ["a private key", /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----|LS0tLS1CRUdJTi[A-Za-z0-9+/]{20,}/g],
  ["a Stripe key", /\b[sr]k_live_[A-Za-z0-9]{20,}/g],
  ["a webhook secret", /\bwhsec_[A-Za-z0-9+/]{24,}/g],
  ["a Supabase secret", /\bsb_secret_[\w-]{16,}|\bsbp_[a-f0-9]{32,}/g],
  ["a GitHub token", /\bgh[pousr]_[A-Za-z0-9]{36,}|\bgithub_pat_\w{40,}/g],
  ["an AI provider key", /\bsk-(?:ant|proj)-[\w-]{20,}|\bxai-[A-Za-z0-9]{40,}/g],
  ["an email service key", /\bre_[A-Za-z0-9]{6,}_[A-Za-z0-9]{16,}|\bmlsn\.[a-f0-9]{40,}/g],
  ["a cloud key", /\bAKIA[A-Z0-9]{16}\b|\bAIza[\w-]{35}/g],
  ["a service-role key", /\beyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g, isServiceRole],
  ["a private network address", /(?<![\w.])(?:192\.168|10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d{1,3}\.\d{1,3}(?![\w./])/g],
  ["a phone number", /(?<![\w.+-])(?:\+?1[ .-]?)?(?:\([2-9]\d{2}\) ?|[2-9]\d{2}[ .-])[2-9]\d{2}[ .-]\d{4}(?![\w-])|(?<!\w)\+1[2-9]\d{9}(?!\d)/g, isRealPhone],
  ["a personal email", /[\w.%+-]+@(?:gmail|googlemail|yahoo|hotmail|outlook|live|icloud|me|aol|proton|protonmail)\.(?:com|me)\b/gi],
];
const SKIPPED = /(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|deno\.lock|gradlew|gradlew\.bat)$|\.(?:svg|min\.js|min\.css|map)$/;

function isServiceRole(token) {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1], "base64url")).role === "service_role";
  } catch {
    return false;
  }
}

function isRealPhone(value) {
  return value.replace(/\D/g, "").slice(-10).slice(3, 6) !== "555";
}

const normal = (value) => value.toLowerCase().replace(/^\+1|[\s().-]/g, "");

const base = git("cat-file", "-p", "HEAD").match(/^parent (\w+)/m)?.[1];
if (!base) {
  console.log("HEAD has no parent, so it adds nothing.");
  process.exit(0);
}
if (spawnSync("git", ["cat-file", "-e", `${base}^{tree}`]).status !== 0) {
  git("fetch", "--no-tags", "--quiet", "--depth=1", "origin", base);
}

const config = existsSync(".ship.json") ? JSON.parse(readFileSync(".ship.json", "utf8")) : {};
const allowed = new Set((config.public ?? []).map(normal));
const onMain = (value) => spawnSync("git", ["grep", "-qF", "-e", value, base]).status === 0;

const found = [];
let file = "";
let line = 0;
for (const text of git("-c", "core.quotepath=off", "diff", "-U0", "--no-renames", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/", base, "HEAD").split("\n")) {
  if (text.startsWith("diff --git ")) file = "";
  else if (!file && text.startsWith("+++ ")) file = text.slice(6).replace(/\t$/, "");
  else if (text.startsWith("@@ ")) line = Number(text.match(/\+(\d+)/)[1]);
  else if (file && text.startsWith("+")) {
    if (!SKIPPED.test(file) && file !== ".ship.json") {
      for (const [kind, pattern, counts] of RULES) {
        for (const [value] of text.slice(1).matchAll(pattern)) {
          if (counts && !counts(value)) continue;
          if (allowed.has(normal(value)) || onMain(value)) continue;
          found.push([file, line, kind]);
        }
      }
    }
    line += 1;
  }
}

for (const [path, at, kind] of found) {
  console.log(`::error title=ship:leaks,file=${path},line=${at}::${path}:${at} adds ${kind}, and this repo is public.`);
}
if (found.length) {
  console.log("Move a secret to the vault and a private setting to a config file outside the repo, then replace the secret: a pushed branch is already public. A business's own published phone or email goes under \"public\" in .ship.json.");
  process.exit(1);
}
console.log("Nothing private is added.");
