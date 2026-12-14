/**
 * Validates manifest.yml offline with the same @forge/manifest validator the
 * Forge CLI uses (no login needed). Run: npm run validate
 *
 * The published schema (@forge/manifest 13.10.0) predates the `app.rovo`
 * metadata that Forge requires from 5 Jan 2027 for apps with rovo:skill or
 * rovo:mcp modules (the Forge platform already accepts it on deploy). So the
 * `app.rovo` block is checked here against the documented limits, and the rest
 * of the manifest is validated with the official schema.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const MANIFEST = path.join(__dirname, '..', 'manifest.yml');

function findManifestPackage() {
  try {
    return require.resolve('@forge/manifest');
  } catch (_) {
    const globalRoot = execSync('npm root -g').toString().trim();
    return path.join(globalRoot, '@forge', 'cli', 'node_modules', '@forge', 'manifest');
  }
}

/** Splits the `app.rovo` block out of the manifest text. */
function extractAppRovo(text) {
  const lines = text.split(/\r?\n/);
  const appAt = lines.findIndex((l) => /^app:\s*$/.test(l));
  if (appAt < 0) return { rest: text, block: null };
  const start = lines.findIndex((l, i) => i > appAt && /^ {2}rovo:\s*$/.test(l));
  if (start < 0) return { rest: text, block: null };
  let end = start + 1;
  while (end < lines.length && (/^ {4,}\S/.test(lines[end]) || lines[end].trim() === '')) end += 1;
  return { rest: [...lines.slice(0, start), ...lines.slice(end)].join('\n'), block: lines.slice(start + 1, end) };
}

/** Checks app.rovo against the Forge manifest reference ("Rovo metadata"). */
function checkAppRovo(block, text) {
  const errors = [];
  const usesRovoSkillOrMcp = /^ {2}rovo:(skill|mcp):\s*$/m.test(text);
  if (!block) {
    if (usesRovoSkillOrMcp) errors.push('app.rovo is required when the manifest defines rovo:skill or rovo:mcp');
    return errors;
  }
  const value = (key) => {
    const line = block.find((l) => new RegExp(`^ {4}${key}:`).test(l));
    return line ? line.replace(new RegExp(`^ {4}${key}:\\s*`), '').replace(/^['"]|['"]$/g, '').trim() : null;
  };
  const tag = value('tag');
  const description = value('description');
  const kwAt = block.findIndex((l) => /^ {4}keywords:\s*$/.test(l));
  const keywords = [];
  for (let i = kwAt + 1; kwAt >= 0 && i < block.length && /^ {6}- /.test(block[i]); i += 1) {
    keywords.push(block[i].replace(/^ {6}- /, '').replace(/^['"]|['"]$/g, '').trim());
  }
  if (!tag) errors.push('app.rovo.tag is required');
  else if (tag.length > 8) errors.push(`app.rovo.tag must not exceed 8 characters (has ${tag.length})`);
  if (!description) errors.push('app.rovo.description is required');
  else if (description.length > 100) errors.push(`app.rovo.description must not exceed 100 characters (has ${description.length})`);
  if (keywords.length === 0) errors.push('app.rovo.keywords is required');
  else if (keywords.join('').length > 50) errors.push(`app.rovo.keywords must not exceed 50 characters combined (has ${keywords.join('').length})`);
  return errors;
}

const text = fs.readFileSync(MANIFEST, 'utf8');
const { rest, block } = extractAppRovo(text);
const rovoErrors = checkAppRovo(block, text);
// Kept next to manifest.yml so the prompt and resource paths still resolve.
const tmpManifest = path.join(path.dirname(MANIFEST), '.manifest-validate.tmp.yml');
fs.writeFileSync(tmpManifest, rest);

require(findManifestPackage())
  .validate(false, tmpManifest)
  .finally(() => fs.rmSync(tmpManifest, { force: true }))
  .then((r) => {
    for (const e of r.errors || []) console.log(`${e.level}: ${e.message}${e.line ? ` (line ${e.line})` : ''}`);
    for (const e of rovoErrors) console.log(`error: ${e}`);
    const ok = r.success && rovoErrors.length === 0;
    console.log(ok ? 'manifest.yml is valid' : 'manifest.yml has errors');
    process.exit(ok ? 0 : 1);
  });
