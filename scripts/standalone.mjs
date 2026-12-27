// 把构建产物合并成单个 HTML：双击即可打开，不需要服务器。
// 用法：npm run build（先 vite build，再执行本脚本）

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
let html = readFileSync(resolve(dist, 'index.html'), 'utf8');
let inlined = 0;

// 单文件里打包了 three.js：MIT 许可要求再分发时保留它的版权声明，
// 而压缩器会丢掉源码里的 @license 注释，所以在这里把许可原文写进文件头部。
let threeLicense;
try {
  threeLicense = readFileSync(resolve(root, 'node_modules/three/LICENSE'), 'utf8').trim();
} catch {
  console.error('找不到 three.js 的 LICENSE，请先执行 npm install');
  process.exit(1);
}
if (threeLicense.includes('--')) {
  console.error('three.js 的许可文本里出现了 "--"，不能安全地放进 HTML 注释');
  process.exit(1);
}
const notice = `<!--
  林间静听 (forest-breath) — MIT License, see LICENSE in the repository.
  This file bundles three.js (https://threejs.org), licensed as follows:

${threeLicense}
-->
`;
if (!/^<!doctype html>/i.test(html)) {
  console.error('dist/index.html 开头不是 <!doctype html>，无法写入许可声明');
  process.exit(1);
}
html = html.replace(/^<!doctype html>[ \t]*\r?\n?/i, (m) => m + notice);

// 用函数做替换，避免脚本里的 "$&" 之类被当成替换占位符
html = html.replace(/<link\b[^>]*rel="stylesheet"[^>]*href="\.\/(assets\/[^"]+\.css)"[^>]*>/g, (_, href) => {
  inlined++;
  return `<style>${readFileSync(resolve(dist, href), 'utf8')}</style>`;
});
html = html.replace(/<script\b[^>]*type="module"[^>]*src="\.\/(assets\/[^"]+\.js)"[^>]*><\/script>/g, (_, src) => {
  inlined++;
  const js = readFileSync(resolve(dist, src), 'utf8').replace(/<\/script/gi, '<\\/script');
  return `<script type="module">${js}</script>`;
});

if (inlined < 2 || /(?:src|href)="\.?\/?assets\//.test(html)) {
  console.error('未能内联全部资源：dist/index.html 的结构可能变了');
  process.exit(1);
}

const out = resolve(root, 'forest-breath.html');
writeFileSync(out, html);
console.log(`单文件版已生成：${out}（${Math.round(Buffer.byteLength(html) / 1024)} kB）`);
