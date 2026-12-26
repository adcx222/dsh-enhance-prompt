import * as esbuild from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, 'dist');
mkdirSync(distDir, { recursive: true });

// 1. Bundle UI script and inline into single-file dist/app.html (required by MCP App CSP)
const uiResult = await esbuild.build({
  entryPoints: [path.join(__dirname, 'src', 'ui.ts')],
  bundle: true,
  write: false,
  format: 'iife',
  target: 'es2022',
  minify: true,
});

const uiScript = uiResult.outputFiles[0].text;
const template = readFileSync(path.join(__dirname, 'src', 'template.html'), 'utf8');
const html = template.replace(
  '<!-- INLINE_SCRIPT -->',
  () => `<script>\n${uiScript}\n</script>`,
);
writeFileSync(path.join(distDir, 'app.html'), html, 'utf8');

// 2. Bundle MCP server to dist/server.mjs (keeping npm deps & ../lib/core.js external)
await esbuild.build({
  entryPoints: [path.join(__dirname, 'src', 'server.ts')],
  bundle: true,
  outfile: path.join(distDir, 'server.mjs'),
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'external',
  external: ['../../lib/core.js'],
});

console.log('Built mcp-app/dist/app.html and mcp-app/dist/server.mjs');
