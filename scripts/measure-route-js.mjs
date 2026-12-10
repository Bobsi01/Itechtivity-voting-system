// Prints the client JavaScript each App Router page loads, read from the last `npm run build`.
// Shared root chunks (React, runtime) are reported once on their own line.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const buildDir = path.join(process.cwd(), '.next');
const appDir = path.join(buildDir, 'server', 'app');

function measureFiles(files) {

  let rawBytes = 0;
  let gzipBytes = 0;
  for (const file of files) {
    const filePath = path.join(buildDir, file.replace(/^\/?_next\//, ''));
    if (!fs.existsSync(filePath)) continue;
    const buffer = fs.readFileSync(filePath);
    rawBytes += buffer.length;
    gzipBytes += zlib.gzipSync(buffer).length;
  }
  return { rawKb: Math.round(rawBytes / 1024), gzipKb: Math.round(gzipBytes / 1024) };
}

function readClientManifest(manifestPath) {

  // The manifest is a script that assigns to self.__RSC_MANIFEST; evaluate it against a plain object.
  const scope = {};
  const source = fs.readFileSync(manifestPath, 'utf8').replace(/self\./g, 'globalThis.');
  new Function('globalThis', source)(scope);
  const [routeKey, manifest] = Object.entries(scope.__RSC_MANIFEST)[0];
  const files = new Set();
  for (const entryFiles of Object.values(manifest.entryJSFiles ?? {})) {
    for (const file of entryFiles) files.add(file);
  }
  return { routeKey, files };
}

function collectManifests(directory, found = []) {

  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) collectManifests(entryPath, found);
    else if (entry.name === 'page_client-reference-manifest.js') found.push(entryPath);
  }
  return found;
}

if (!fs.existsSync(appDir)) {
  console.error('No .next build found. Run `npm run build` first.');
  process.exit(1);
}

const rows = collectManifests(appDir).map((manifestPath) => {
  const { routeKey, files } = readClientManifest(manifestPath);
  return { routeKey, fileCount: files.size, ...measureFiles(files) };
});

rows.sort((left, right) => right.gzipKb - left.gzipKb);
for (const row of rows) {
  console.log(`${String(row.gzipKb).padStart(5)} KB gz ${String(row.rawKb).padStart(6)} KB raw ${String(row.fileCount).padStart(3)} files  ${row.routeKey}`);
}

const buildManifest = JSON.parse(fs.readFileSync(path.join(buildDir, 'build-manifest.json'), 'utf8'));
const shared = measureFiles(buildManifest.rootMainFiles ?? []);
console.log(`${String(shared.gzipKb).padStart(5)} KB gz ${String(shared.rawKb).padStart(6)} KB raw       shared root chunks (every page)`);
