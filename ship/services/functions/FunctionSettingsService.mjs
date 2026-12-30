// Refuses a server function a merge could not deploy the way its author meant. A merge to main deploys every folder in
// supabase/functions that changed, and whether a function turns away callers with no valid token comes only from
// supabase/config.toml, so one with no `verify_jwt` there would go live on a guess.
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const FOLDER = 'supabase/functions';
const SETTINGS = 'supabase/config.toml';

/** Reads `[functions.<name>]` tables into { name: { key: value } }. */
function settings() {
  const held = {};
  let name = null;
  for (const line of existsSync(SETTINGS) ? readFileSync(SETTINGS, 'utf8').split('\n') : []) {
    const table = line.match(/^\s*\[(.+?)\]\s*(?:#.*)?$/);
    if (table) {
      name = table[1].match(/^functions\."?([\w-]+)"?$/)?.[1] ?? null;
      if (name) held[name] = {};
      continue;
    }
    const pair = name && line.match(/^\s*(\w+)\s*=\s*([^#]*)/);
    if (pair) held[name][pair[1]] = pair[2].trim();
  }
  return held;
}

const held = settings();
const wrong = [];
const names = existsSync(FOLDER)
  ? readdirSync(FOLDER, { withFileTypes: true }).filter((one) => one.isDirectory() && !/^[._]/.test(one.name))
  : [];
for (const { name } of names) {
  const set = held[name] ?? {};
  const other = Object.keys(set).filter((key) => key !== 'verify_jwt');
  if (!existsSync(`${FOLDER}/${name}/index.ts`))
    wrong.push([`${FOLDER}/${name}`, `${name} has no index.ts, so nothing would deploy it`]);
  else if (!/^(true|false)$/.test(set.verify_jwt ?? ''))
    wrong.push([SETTINGS, `${name} has no verify_jwt. Add [functions.${name}] with verify_jwt = true, or false when `
      + 'callers have no Supabase token and the function checks them itself']);
  else if (other.length)
    wrong.push([SETTINGS, `${name} sets ${other.join(', ')}, which a merge does not deploy. Keep verify_jwt alone`]);
}
for (const [file, why] of wrong) console.log(`::error title=ship:functions,file=${file}::${why}`);
console.log(`${names.length} server functions read, ${wrong.length} that could not deploy as written`);
process.exit(wrong.length ? 1 : 0);
