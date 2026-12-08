import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const ROOT = path.resolve(import.meta.dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const BASELINE_PATH = path.join(ROOT, 'perf', 'baseline.json');

function normalizeChunkName(relPath) {
  if (relPath.startsWith('/assets/')) {
    return relPath.slice('/assets/'.length).replace(/-[A-Za-z0-9_-]{8}(\.(?:js|css))$/, '$1');
  }
  return relPath.replace(/^\//, '');
}

function measureDist() {
  const indexHtmlPath = path.join(DIST_DIR, 'index.html');
  if (!fs.existsSync(indexHtmlPath)) {
    throw new Error('dist/index.html not found — run `npm run build` first.');
  }
  const html = fs.readFileSync(indexHtmlPath, 'utf8');

  const eagerRelPaths = new Set();
  for (const match of html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)="(\/[^"]+\.(?:js|css))"/g)) {
    if (match[1]) eagerRelPaths.add(match[1]);
  }

  const assetsDir = path.join(DIST_DIR, 'assets');
  const assetFiles = fs
    .readdirSync(assetsDir)
    .filter((file) => /\.(js|css)$/.test(file))
    .map((file) => `/assets/${file}`);

  const allRelPaths = [...new Set([...assetFiles, ...eagerRelPaths])].sort();
  const chunks = {};
  const eagerChunks = [];
  let initialLoadGzip = 0;

  for (const relPath of allRelPaths) {
    const filePath = path.join(DIST_DIR, relPath);
    const buf = fs.readFileSync(filePath);
    const gzip = zlib.gzipSync(buf, { level: 9 }).byteLength;
    const name = normalizeChunkName(relPath);
    chunks[name] = { raw: buf.byteLength, gzip };
    if (eagerRelPaths.has(relPath)) {
      eagerChunks.push(name);
      initialLoadGzip += gzip;
    }
  }

  return { eagerChunks: eagerChunks.sort(), initialLoadGzip, chunks };
}

function main() {
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const { perChunkPct, initialLoadJitterBytes, shrinkWarnMinBytes } = baseline.tolerances;
  const initial = baseline.initialBaseline;
  const current = baseline.currentBaseline;
  const actual = measureDist();

  const failures = [];
  const warnings = [];

  // 1. Fail on new untracked eager chunks
  for (const eagerName of actual.eagerChunks) {
    if (!current.eagerChunks.includes(eagerName)) {
      failures.push(`New untracked eager chunk in dist/index.html: ${eagerName}`);
    }
  }

  // 2. Fail on initial-load total gzip regressions against both current and immutable initial baselines
  const currentInitialCap = current.initialLoadGzip + initialLoadJitterBytes;
  if (actual.initialLoadGzip > currentInitialCap) {
    failures.push(
      `Initial-load gzip ${String(actual.initialLoadGzip)} B exceeds currentBaseline ${String(current.initialLoadGzip)} B (+${String(initialLoadJitterBytes)} B jitter)`,
    );
  }
  const initialTotalCap = initial.initialLoadGzip + initialLoadJitterBytes;
  if (actual.initialLoadGzip > initialTotalCap) {
    failures.push(
      `Initial-load gzip ${String(actual.initialLoadGzip)} B exceeds immutable initialBaseline ${String(initial.initialLoadGzip)} B (+${String(initialLoadJitterBytes)} B jitter)`,
    );
  }

  // 3. Per-chunk checks
  for (const [name, measured] of Object.entries(actual.chunks)) {
    const curChunk = current.chunks[name];
    if (!curChunk) {
      failures.push(`Untracked emitted chunk: ${name} (${String(measured.gzip)} B gzip) — add to perf/baseline.json`);
      continue;
    }

    const curLimit = Math.max(
      Math.ceil(curChunk.gzip * (1 + perChunkPct / 100)),
      curChunk.gzip + initialLoadJitterBytes,
    );
    if (measured.gzip > curLimit) {
      failures.push(
        `Chunk ${name} gzip ${String(measured.gzip)} B exceeds currentBaseline ${String(curChunk.gzip)} B (limit ${String(curLimit)} B)`,
      );
    }

    const initChunk = initial.chunks[name];
    if (initChunk) {
      const initLimit = initChunk.gzip + initialLoadJitterBytes;
      if (measured.gzip > initLimit) {
        failures.push(
          `Chunk ${name} gzip ${String(measured.gzip)} B exceeds immutable initialBaseline ${String(initChunk.gzip)} B (+${String(initialLoadJitterBytes)} B jitter, limit ${String(initLimit)} B)`,
        );
      }
    }

    const saved = curChunk.gzip - measured.gzip;
    if (saved > shrinkWarnMinBytes && (saved / curChunk.gzip) * 100 > perChunkPct) {
      warnings.push(
        `Chunk ${name} shrank by ${String(saved)} B (${((saved / curChunk.gzip) * 100).toFixed(1)}%) — tighten currentBaseline in perf/baseline.json`,
      );
    }
  }

  // 4. Warn if a previously tracked chunk was eliminated (e.g. dead dep/chunk removed)
  for (const name of Object.keys(current.chunks)) {
    if (!actual.chunks[name]) {
      warnings.push(
        `Tracked chunk ${name} is no longer emitted — remove it from currentBaseline in perf/baseline.json`,
      );
    }
  }

  console.log(
    `Bundle ratchet: initial-load ${String(actual.initialLoadGzip)} B gzip (current baseline: ${String(current.initialLoadGzip)} B, initial baseline: ${String(initial.initialLoadGzip)} B)`,
  );
  for (const [name, measured] of Object.entries(actual.chunks)) {
    const curChunk = current.chunks[name];
    const delta = curChunk ? measured.gzip - curChunk.gzip : measured.gzip;
    const sign = delta > 0 ? `+${String(delta)}` : String(delta);
    const eagerTag = actual.eagerChunks.includes(name) ? ' [eager]' : '';
    console.log(`  ${name.padEnd(26)} ${String(measured.gzip).padStart(7)} B (${sign} B)${eagerTag}`);
  }

  for (const w of warnings) {
    console.warn(`WARN: ${w}`);
  }
  if (failures.length > 0) {
    for (const f of failures) {
      console.error(`FAIL: ${f}`);
    }
    process.exit(1);
  }
}

main();
