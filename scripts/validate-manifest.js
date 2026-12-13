/**
 * Validates manifest.yml offline with the same @forge/manifest validator the
 * Forge CLI uses (no login needed). Run: npm run validate
 */
'use strict';

const path = require('node:path');
const { execSync } = require('node:child_process');

function findManifestPackage() {
  try {
    return require.resolve('@forge/manifest');
  } catch (_) {
    const globalRoot = execSync('npm root -g').toString().trim();
    return path.join(globalRoot, '@forge', 'cli', 'node_modules', '@forge', 'manifest');
  }
}

require(findManifestPackage())
  .validate(false, path.join(__dirname, '..', 'manifest.yml'))
  .then((r) => {
    for (const e of r.errors || []) console.log(`${e.level}: ${e.message}${e.line ? ` (line ${e.line})` : ''}`);
    console.log(r.success ? 'manifest.yml is valid' : 'manifest.yml has errors');
    process.exit(r.success ? 0 : 1);
  });
