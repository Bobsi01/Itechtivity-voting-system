import fs from 'node:fs';
import path from 'node:path';

const SITE_ID = 'itechtivity-2027-site';
const TARGET_SPEC = process.env.APPWRITE_SPEC || 's-4vcpu-4gb';

function loadDotEnv() {
  const envPath = path.join(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;

  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    const eqIdx = trimmed.indexOf('=');
    if (!trimmed || trimmed.startsWith('#') || eqIdx === -1) continue;

    const key = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
    if (!process.env[key]) process.env[key] = value;
  }
}

async function main() {
  loadDotEnv();

  const endpoint = process.env.APPWRITE_ENDPOINT;
  const projectId = process.env.APPWRITE_PROJECT_ID;
  const apiKey = process.env.APPWRITE_API_KEY;

  if (!endpoint || !projectId || !apiKey) {
    throw new Error('Missing APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, or APPWRITE_API_KEY in .env');
  }

  const headers = {
    'X-Appwrite-Project': projectId,
    'X-Appwrite-Key': apiKey,
  };

  const getRes = await fetch(`${endpoint}/sites/${SITE_ID}`, { headers });
  if (!getRes.ok) {
    throw new Error(`Failed to fetch site ${SITE_ID} (HTTP ${getRes.status}): ${await getRes.text()}`);
  }

  const site = await getRes.json();
  console.log(`Current site spec -> runtime: ${site.runtimeSpecification || 'unknown'}, build: ${site.buildSpecification || 'unknown'}`);
  console.log(`Updating site ${SITE_ID} to ${TARGET_SPEC}...`);

  const updateRes = await fetch(`${endpoint}/sites/${SITE_ID}`, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: site.name,
      framework: site.framework || 'nextjs',
      buildRuntime: site.buildRuntime || 'node-26',
      enabled: site.enabled ?? true,
      logging: site.logging ?? true,
      timeout: site.timeout || 30,
      installCommand: site.installCommand || 'npm install',
      buildCommand: site.buildCommand || 'npm run build',
      outputDirectory: site.outputDirectory || '.next',
      adapter: site.adapter || 'ssr',
      buildSpecification: process.env.APPWRITE_BUILD_SPEC || site.buildSpecification || 's-4vcpu-4gb',
      runtimeSpecification: TARGET_SPEC,
      scopes: site.scopes || ['tablesdb.read', 'tablesdb.write', 'files.read', 'files.write', 'functions.execute'],
    }),
  });

  if (!updateRes.ok) {
    throw new Error(`Failed to update site spec (HTTP ${updateRes.status}): ${await updateRes.text()}`);
  }

  const updated = await updateRes.json();
  console.log(`Updated site spec -> runtime: ${updated.runtimeSpecification}, build: ${updated.buildSpecification}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
