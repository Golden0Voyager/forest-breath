// 把构建产物合并成单个 HTML：双击即可打开，不需要服务器。
// 用法：npm run build（先 vite build，再执行本脚本）

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = resolve(root, 'dist');
let html = readFileSync(resolve(dist, 'index.html'), 'utf8');
let inlined = 0;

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
