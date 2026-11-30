import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(PLUGIN_ROOT, 'dist');
const NODE_MODULES_DIR = process.env.BUILD_NODE_MODULES || path.join(PLUGIN_ROOT, 'node_modules');

const req = createRequire(import.meta.url);
const esbuildPath = req.resolve('esbuild', { paths: [NODE_MODULES_DIR, PLUGIN_ROOT] });
const esbuild = req(esbuildPath);

fs.mkdirSync(DIST_DIR, { recursive: true });

// 1. Bundle MCP server into a self-contained ESM file for Node 20+
await esbuild.build({
  entryPoints: [path.join(PLUGIN_ROOT, 'src', 'server.ts')],
  bundle: true,
  minify: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  nodePaths: [NODE_MODULES_DIR],
  outfile: path.join(DIST_DIR, 'server.mjs'),
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
  define: {
    'process.env.NODE_ENV': '"production"',
  },
});

// 2. Bundle browser UI into a single self-contained HTML document (strict CSP compliant)
const uiBuild = await esbuild.build({
  entryPoints: [path.join(PLUGIN_ROOT, 'src', 'ui', 'main.ts')],
  bundle: true,
  minify: true,
  write: false,
  platform: 'browser',
  target: 'es2022',
  format: 'iife',
  nodePaths: [NODE_MODULES_DIR],
  define: {
    'process.env.NODE_ENV': '"production"',
  },
});

const jsCode = uiBuild.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');
const cssCode = fs.readFileSync(path.join(PLUGIN_ROOT, 'src', 'ui', 'styles.css'), 'utf-8');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Mac Books</title>
  <style>
${cssCode}
  </style>
</head>
<body>
  <div id="app"></div>
  <script>
${jsCode}
  </script>
</body>
</html>
`;

fs.writeFileSync(path.join(DIST_DIR, 'ui.html'), html, 'utf-8');
console.log(
  `Built dist/server.mjs (${Math.round(fs.statSync(path.join(DIST_DIR, 'server.mjs')).size / 1024)} KB) and dist/ui.html (${Math.round(Buffer.byteLength(html) / 1024)} KB)`,
);
