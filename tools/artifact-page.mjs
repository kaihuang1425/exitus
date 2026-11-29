// Turns the Vite build into a page the Artifact host can wrap in its own <html>/<head>/<body>.
import { readFileSync, writeFileSync } from 'node:fs';
const dist = new URL('../apps/web/dist/', import.meta.url);
let html = readFileSync(new URL('index.html', dist), 'utf8');
html = html
  .replace(/<!doctype html>\s*/i, '')
  .replace(/<html[^>]*>\s*/i, '')
  .replace(/<\/html>\s*/i, '')
  .replace(/<head>\s*/i, '')
  .replace(/<\/head>\s*/i, '')
  .replace(/<body[^>]*>\s*/i, '')
  .replace(/<\/body>\s*/i, '')
  .replace(/<meta charset="utf-8">\s*/i, '')
  .replace(/<meta name="viewport"[^>]*>\s*/i, '');
writeFileSync(new URL('exitus.html', dist), html);
console.log(html);

// The host takes text files only: raw control bytes inside the bundles' string literals
// (pdf.js ships some) become \xHH escapes, which mean the same character to JavaScript.
import { readdirSync } from 'node:fs';
const assets = new URL('assets/', dist);
for (const f of readdirSync(assets)) {
  if (!/\.(m?js)$/.test(f)) continue;
  const src = readFileSync(new URL(f, assets), 'latin1');
  let n = 0;
  const out = src.replace(/(\\*)([\x01-\x08\x0e-\x1f])/g, (_, bs, c) => {
    n++;
    const hex = '\\x' + c.charCodeAt(0).toString(16).padStart(2, '0');
    return (bs.length % 2 ? bs.slice(0, -1) : bs) + hex;
  });
  if (n) {
    writeFileSync(new URL(f, assets), out, 'latin1');
    console.error(`escaped ${n} control bytes in ${f}`);
  }
}
