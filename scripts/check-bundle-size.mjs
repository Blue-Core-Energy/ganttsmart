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
  let initialLoadRaw = 0;
  let initialLoadGzip = 0;

  for (const relPath of allRelPaths) {
    const filePath = path.join(DIST_DIR, relPath);
    const buf = fs.readFileSync(filePath);
    const gzip = zlib.gzipSync(buf, { level: 9 }).byteLength;
    const name = normalizeChunkName(relPath);
    chunks[name] = { raw: buf.byteLength, gzip };
    if (eagerRelPaths.has(relPath)) {
      eagerChunks.push(name);
      initialLoadRaw += buf.byteLength;
      initialLoadGzip += gzip;
    }
  }

  return { eagerChunks: eagerChunks.sort(), initialLoadRaw, initialLoadGzip, chunks };
}

function main() {
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, 'utf8'));
  const { perChunkPct, zlibCrossPlatformPct, initialLoadJitterBytes, shrinkWarnMinBytes } = baseline.tolerances;
  const initial = baseline.initialBaseline;
  const reallocations = baseline.initialBaselineReallocations ?? {};
  const current = baseline.currentBaseline;
  const actual = measureDist();

  const failures = [];
  const warnings = [];

  const initialTotalRaw = Object.values(initial.chunks).reduce((sum, c) => sum + c.raw, 0);
  const actualTotalRaw = Object.values(actual.chunks).reduce((sum, c) => sum + c.raw, 0);
  if (actualTotalRaw > initialTotalRaw + initialLoadJitterBytes) {
    failures.push(
      `Total emitted raw ${String(actualTotalRaw)} B exceeds immutable initialBaseline total ${String(initialTotalRaw)} B (+${String(initialLoadJitterBytes)} B jitter)`,
    );
  }
  const gzipZlibFactor = 1 + zlibCrossPlatformPct / 100;
  const initialTotalGzip = Object.values(initial.chunks).reduce((sum, c) => sum + c.gzip, 0);
  const actualTotalGzip = Object.values(actual.chunks).reduce((sum, c) => sum + c.gzip, 0);
  const initialEmittedGzipCap = Math.ceil(initialTotalGzip * gzipZlibFactor) + initialLoadJitterBytes;
  if (actualTotalGzip > initialEmittedGzipCap) {
    failures.push(
      `Total emitted gzip ${String(actualTotalGzip)} B exceeds immutable initialBaseline total ${String(initialTotalGzip)} B (cap ${String(initialEmittedGzipCap)} B)`,
    );
  }

  // Validate initialBaselineReallocations upfront (no eager target, no double-spending donor, check raw + gzip donor shrink)
  const donorTotals = new Map();
  for (const [target, realloc] of Object.entries(reallocations)) {
    const from = realloc?.from;
    const rawDelta = realloc?.rawDelta;
    const gzipDelta = realloc?.gzipDelta;
    if (
      typeof from !== 'string' ||
      from.length === 0 ||
      from === target ||
      typeof rawDelta !== 'number' ||
      !Number.isFinite(rawDelta) ||
      rawDelta < 0 ||
      typeof gzipDelta !== 'number' ||
      !Number.isFinite(gzipDelta) ||
      gzipDelta < 0
    ) {
      failures.push(`Invalid initialBaselineReallocations entry for ${target}`);
      continue;
    }
    if (!initial.chunks[target] || !actual.chunks[target]) {
      failures.push(`initialBaselineReallocations target ${target} missing from initial or actual chunks`);
      continue;
    }
    if (!initial.chunks[from] || !actual.chunks[from]) {
      failures.push(`initialBaselineReallocations donor ${from} missing from initial or actual chunks`);
      continue;
    }
    if (actual.eagerChunks.includes(target)) {
      failures.push(`initialBaselineReallocations cannot target eager chunk ${target}`);
      continue;
    }
    const prev = donorTotals.get(from) ?? { raw: 0, gzip: 0 };
    donorTotals.set(from, { raw: prev.raw + rawDelta, gzip: prev.gzip + gzipDelta });
  }
  for (const [from, total] of donorTotals.entries()) {
    const initFrom = initial.chunks[from];
    const actualFrom = actual.chunks[from];
    if (!initFrom || !actualFrom) continue;
    if (actualFrom.raw > initFrom.raw - total.raw) {
      failures.push(
        `initialBaselineReallocations donor ${from} raw ${String(actualFrom.raw)} B exceeds allowed ${String(initFrom.raw - total.raw)} B`,
      );
    }
    const donorGzipCap = Math.ceil((initFrom.gzip - total.gzip) * gzipZlibFactor) + initialLoadJitterBytes;
    if (actualFrom.gzip > donorGzipCap) {
      failures.push(
        `initialBaselineReallocations donor ${from} gzip ${String(actualFrom.gzip)} B exceeds allowed cap ${String(donorGzipCap)} B`,
      );
    }
  }

  // 1. Fail on new untracked eager chunks
  for (const eagerName of actual.eagerChunks) {
    if (!current.eagerChunks.includes(eagerName)) {
      failures.push(`New untracked eager chunk in dist/index.html: ${eagerName}`);
    }
  }

  // 2. Fail on initial-load regressions:
  //    - Exact raw bytes (zero cross-OS zlib variance) with 64 B hash-jitter tolerance
  //    - Gzip bytes allowing small cross-platform zlib implementation variance (zlib vs zlib-ng)
  if (actual.initialLoadRaw > current.initialLoadRaw + initialLoadJitterBytes) {
    failures.push(
      `Initial-load raw ${String(actual.initialLoadRaw)} B exceeds currentBaseline ${String(current.initialLoadRaw)} B (+${String(initialLoadJitterBytes)} B jitter)`,
    );
  }
  if (actual.initialLoadRaw > initial.initialLoadRaw + initialLoadJitterBytes) {
    failures.push(
      `Initial-load raw ${String(actual.initialLoadRaw)} B exceeds immutable initialBaseline ${String(initial.initialLoadRaw)} B (+${String(initialLoadJitterBytes)} B jitter)`,
    );
  }
  const currentInitialGzipCap = Math.ceil(current.initialLoadGzip * gzipZlibFactor) + initialLoadJitterBytes;
  if (actual.initialLoadGzip > currentInitialGzipCap) {
    failures.push(
      `Initial-load gzip ${String(actual.initialLoadGzip)} B exceeds currentBaseline ${String(current.initialLoadGzip)} B (cap ${String(currentInitialGzipCap)} B)`,
    );
  }
  const initialTotalGzipCap = Math.ceil(initial.initialLoadGzip * gzipZlibFactor) + initialLoadJitterBytes;
  if (actual.initialLoadGzip > initialTotalGzipCap) {
    failures.push(
      `Initial-load gzip ${String(actual.initialLoadGzip)} B exceeds immutable initialBaseline ${String(initial.initialLoadGzip)} B (cap ${String(initialTotalGzipCap)} B)`,
    );
  }

  // 3. Per-chunk checks
  for (const [name, measured] of Object.entries(actual.chunks)) {
    const curChunk = current.chunks[name];
    if (!curChunk) {
      failures.push(`Untracked emitted chunk: ${name} (${String(measured.gzip)} B gzip) — add to perf/baseline.json`);
      continue;
    }

    const curRawLimit = Math.max(
      Math.ceil(curChunk.raw * (1 + perChunkPct / 100)),
      curChunk.raw + initialLoadJitterBytes,
    );
    if (measured.raw > curRawLimit) {
      failures.push(
        `Chunk ${name} raw ${String(measured.raw)} B exceeds currentBaseline ${String(curChunk.raw)} B (limit ${String(curRawLimit)} B)`,
      );
    }

    const curGzipLimit = Math.max(
      Math.ceil(curChunk.gzip * (1 + (perChunkPct + zlibCrossPlatformPct) / 100)),
      curChunk.gzip + initialLoadJitterBytes,
    );
    if (measured.gzip > curGzipLimit) {
      failures.push(
        `Chunk ${name} gzip ${String(measured.gzip)} B exceeds currentBaseline ${String(curChunk.gzip)} B (limit ${String(curGzipLimit)} B)`,
      );
    }

    const initChunk = initial.chunks[name];
    if (initChunk) {
      const realloc = reallocations[name];
      const initRawLimit = initChunk.raw + (realloc?.rawDelta ?? 0) + initialLoadJitterBytes;
      if (measured.raw > initRawLimit) {
        failures.push(
          `Chunk ${name} raw ${String(measured.raw)} B exceeds immutable initialBaseline ${String(initChunk.raw)} B (+${String(initialLoadJitterBytes)} B jitter, limit ${String(initRawLimit)} B)`,
        );
      }
      const initGzipLimit =
        Math.ceil((initChunk.gzip + (realloc?.gzipDelta ?? 0)) * gzipZlibFactor) + initialLoadJitterBytes;
      if (measured.gzip > initGzipLimit) {
        failures.push(
          `Chunk ${name} gzip ${String(measured.gzip)} B exceeds immutable initialBaseline ${String(initChunk.gzip)} B (cap ${String(initGzipLimit)} B)`,
        );
      }
    }

    const saved = curChunk.raw - measured.raw;
    if (saved > shrinkWarnMinBytes && (saved / curChunk.raw) * 100 > perChunkPct) {
      warnings.push(
        `Chunk ${name} shrank by ${String(saved)} B raw (${((saved / curChunk.raw) * 100).toFixed(1)}%) — tighten currentBaseline in perf/baseline.json`,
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
    `Bundle ratchet: initial-load ${String(actual.initialLoadRaw)} B raw / ${String(actual.initialLoadGzip)} B gzip (baseline: ${String(current.initialLoadRaw)} B raw / ${String(current.initialLoadGzip)} B gzip)`,
  );
  for (const [name, measured] of Object.entries(actual.chunks)) {
    const curChunk = current.chunks[name];
    const deltaRaw = curChunk ? measured.raw - curChunk.raw : measured.raw;
    const signRaw = deltaRaw > 0 ? `+${String(deltaRaw)}` : String(deltaRaw);
    const eagerTag = actual.eagerChunks.includes(name) ? ' [eager]' : '';
    console.log(
      `  ${name.padEnd(26)} ${String(measured.raw).padStart(7)} B raw (${signRaw} B) | ${String(measured.gzip).padStart(7)} B gz${eagerTag}`,
    );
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
