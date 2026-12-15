/** Static bundle report. Reads dist only; never calls production services. */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export function inspectBundle(distRoot) {
  const indexPath = path.join(distRoot, 'index.html');
  if (!fs.existsSync(indexPath)) throw new Error('Missing dist/index.html. Run npm run build first.');
  const html = fs.readFileSync(indexPath, 'utf8');
  const assetDir = path.join(distRoot, 'assets');
  if (!fs.existsSync(assetDir)) throw new Error('Missing dist/assets; build may be incomplete.');
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (/\.(js|css)$/.test(entry.name)) {
        const bytes = fs.readFileSync(file);
        files.push({ file: path.relative(distRoot, file).replace(/\\/g, '/'),
          type: path.extname(file).slice(1), bytes: bytes.length,
          gzipBytes: zlib.gzipSync(bytes).length });
      }
    }
  };
  walk(assetDir);
  const js = files.filter(f => f.type === 'js').sort((a,b) => b.bytes - a.bytes);
  if (!js.length) throw new Error('No JS assets found; build may be incomplete.');
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc=["']([^"']+\.js)["'][^>]*>/g)].map(m=>m[1]);
  if (!scripts.length) throw new Error('No entry script in dist/index.html.');
  const entryFiles = scripts.map(s=>s.replace(/^\//,'')).filter(s=>js.some(j=>j.file===s));
  if (!entryFiles.length) throw new Error('The HTML entry script does not match a built JS asset.');
  return {
    note: 'Static disk sizes only; NOT page load speed or initial network traffic.',
    largestJs: js[0],
    jsFiles: js.length,
    jsTotalBytes: js.reduce((s,f)=>s+f.bytes,0),
    jsTotalGzipBytes: js.reduce((s,f)=>s+f.gzipBytes,0),
    cssFiles: files.filter(f=>f.type==='css').length,
    entryFiles,
    topAssets: js.slice(0,12),
    warning: js[0].bytes > 500000 ? 'Largest JS chunk exceeds 500 kB: inspect after build' : null,
  };
}

const direct = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) {
  try {
    const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const result = inspectBundle(path.join(root, 'dist'));
    const output = path.join(root, 'stage11_batch07_bundle_report.json');
    fs.writeFileSync(output, JSON.stringify(result, null, 2) + '\n');
    console.log(`JS chunks: ${result.jsFiles}`);
    console.log(`Largest JS: ${(result.largestJs.bytes/1024).toFixed(1)} KiB (${(result.largestJs.gzipBytes/1024).toFixed(1)} KiB gzip)`);
    console.log(`All JS on disk: ${(result.jsTotalBytes/1024).toFixed(1)} KiB (${(result.jsTotalGzipBytes/1024).toFixed(1)} KiB gzip)`);
    console.log(`Entry scripts: ${result.entryFiles.join(', ')}`);
    if (result.warning) console.warn(`WARNING: ${result.warning}`);
    console.log(`Saved: ${output}`);
  } catch(error) {
    console.error(`Bundle check FAIL: ${error.message}`);
    process.exitCode=1;
  }
}
