'use strict';

const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
const srcDir = path.join(root, 'src', 'cockpit');
const outDir = path.join(root, 'static', 'cockpit');

fs.mkdirSync(outDir, { recursive: true });

esbuild.buildSync({
  entryPoints: [path.join(srcDir, 'main.jsx')],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  jsx: 'automatic',
  outfile: path.join(outDir, 'bundle.js'),
  minify: false,
  sourcemap: false,
  logLevel: 'info',
});

fs.copyFileSync(path.join(srcDir, 'styles.css'), path.join(outDir, 'styles.css'));

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SafetyThread Cockpit</title>
  <link rel="stylesheet" href="./styles.css" />
</head>
<body>
  <div id="root"></div>
  <script src="./bundle.js"></script>
</body>
</html>
`;

fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8');
console.log('Built SafetyThread Cockpit to static/cockpit/');
