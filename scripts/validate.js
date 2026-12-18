import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const errors = [];
const warnings = [];
let checksPassed = 0;

function check(condition, okMsg, errMsg) {
  if (condition) {
    checksPassed += 1;
    console.log(`  [PASS] ${okMsg}`);
  } else {
    errors.push(errMsg);
    console.error(`  [FAIL] ${errMsg}`);
  }
}

function readJson(relPath) {
  const full = path.join(ROOT, relPath);
  if (!fs.existsSync(full)) {
    errors.push(`Missing file: ${relPath}`);
    console.error(`  [FAIL] Missing file: ${relPath}`);
    return null;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(full, 'utf8'));
    checksPassed += 1;
    console.log(`  [PASS] Valid JSON: ${relPath}`);
    return parsed;
  } catch (err) {
    errors.push(`Invalid JSON in ${relPath}: ${err.message}`);
    console.error(`  [FAIL] Invalid JSON in ${relPath}: ${err.message}`);
    return null;
  }
}

console.log('1. Validating JSON files...');
const actorJson = readJson('.actor/actor.json');
const inputSchema = readJson('.actor/input_schema.json');
const outputSchema = readJson('.actor/output_schema.json');
const datasetSchema = readJson('.actor/dataset_schema.json');
const pkgJson = readJson('package.json');
const n8nJson = readJson('examples/n8n-weekly-store-audit.json');

console.log('\n2. Validating .actor/actor.json...');
if (actorJson) {
  check(actorJson.actorSpecification === 1, 'actorSpecification is 1', 'actorSpecification must be 1');
  check(actorJson.name === 'mena-store-seo-ai-auditor', 'name matches slug mena-store-seo-ai-auditor', `Unexpected name: ${actorJson.name}`);
  check(/^\d+\.\d+$/.test(actorJson.version || ''), `version "${actorJson.version}" is 2-part MAJOR.MINOR`, `version "${actorJson.version}" must be MAJOR.MINOR`);
  check(
    typeof actorJson.description === 'string' && actorJson.description.length > 0 && actorJson.description.length <= 200,
    `description length is ${actorJson.description?.length} (<= 200)`,
    `description length (${actorJson.description?.length}) must be 1..200 chars`,
  );
  check(
    actorJson.minMemoryMbytes === 128 && actorJson.maxMemoryMbytes >= 128,
    `memory bounds ${actorJson.minMemoryMbytes}–${actorJson.maxMemoryMbytes} MB`,
    'Invalid minMemoryMbytes/maxMemoryMbytes',
  );

  const actorDir = path.join(ROOT, '.actor');
  const refs = [
    ['dockerfile', actorJson.dockerfile],
    ['readme', actorJson.readme],
    ['changelog', actorJson.changelog],
    ['input', actorJson.input],
    ['output', actorJson.output],
    ['storages.dataset', actorJson.storages?.dataset],
  ];
  for (const [label, rel] of refs) {
    const resolved = rel ? path.resolve(actorDir, rel) : '';
    check(Boolean(rel && fs.existsSync(resolved)), `Referenced ${label} exists (${rel})`, `Missing referenced ${label}: ${rel}`);
  }
}

console.log('\n3. Validating .actor/input_schema.json...');
if (inputSchema) {
  check(inputSchema.schemaVersion === 1, 'input_schema schemaVersion is 1', 'input_schema schemaVersion must be 1');
  check(!('actorSpecification' in inputSchema), 'input_schema has no disallowed actorSpecification root key', 'Remove actorSpecification from input_schema.json');
  check(inputSchema.type === 'object', 'input_schema type is object', 'input_schema type must be object');
  check(Array.isArray(inputSchema.required) && inputSchema.required.includes('startUrls'), 'startUrls is required', 'startUrls must be in required[]');

  const props = inputSchema.properties || {};
  const expectedProps = [
    'startUrls',
    'maxUrls',
    'checkRobotsAndSitemap',
    'checkAiReadiness',
    'checkMarkdownNegotiation',
    'checkLlmsLinksSample',
    'respectRobotsTxt',
    'maxConcurrency',
    'delayBetweenRequestsMs',
    'timeoutMs',
  ];
  for (const key of expectedProps) {
    check(Boolean(props[key]), `input property "${key}" defined`, `Missing input property: ${key}`);
  }
  check(props.startUrls?.editor === 'requestListSources', 'startUrls uses requestListSources editor', 'startUrls editor must be requestListSources');
  check(
    !('allowPrivateHosts' in props) && !('allowPrivateHostAllowlist' in props),
    'SSRF bypass options are NOT exposed in input_schema.json',
    'SECURITY: allowPrivateHosts must never be exposed in input_schema.json',
  );
}

console.log('\n4. Validating .actor/output_schema.json...');
if (outputSchema) {
  check(outputSchema.actorOutputSchemaVersion === 1, 'actorOutputSchemaVersion is 1', 'actorOutputSchemaVersion must be 1');
  check(outputSchema.type === 'object', 'output_schema type is object', 'output_schema type must be object');
  for (const key of ['overview', 'dataset', 'summary']) {
    const p = outputSchema.properties?.[key];
    check(Boolean(p && p.type === 'string' && p.template && p.title), `output property "${key}" has type/title/template`, `Invalid output property: ${key}`);
  }
  check(
    outputSchema.properties?.overview?.template === '{{links.apiDefaultDatasetUrl}}/items?view=overview',
    'overview template matches Apify dataset view URL',
    'overview template mismatch',
  );
  check(
    outputSchema.properties?.summary?.template === '{{links.apiDefaultKeyValueStoreUrl}}/records/OUTPUT',
    'summary template matches Apify KVS OUTPUT URL',
    'summary template mismatch',
  );
}

console.log('\n5. Validating .actor/dataset_schema.json...');
const VALID_FORMATS = new Set(['text', 'number', 'boolean', 'link', 'array', 'object', 'image', 'date']);
if (datasetSchema) {
  check(datasetSchema.actorSpecification === 1, 'dataset_schema actorSpecification is 1', 'dataset_schema actorSpecification must be 1');
  const fieldProps = datasetSchema.fields?.properties || {};
  const fieldNames = new Set(Object.keys(fieldProps));
  check(fieldNames.size >= 40, `dataset_schema defines ${fieldNames.size} field properties`, 'Too few dataset_schema fields');

  for (const viewName of ['overview', 'aiReadiness', 'tracking']) {
    const view = datasetSchema.views?.[viewName];
    check(Boolean(view), `view "${viewName}" exists`, `Missing dataset view: ${viewName}`);
    if (!view) continue;

    const txFields = view.transformation?.fields || [];
    const missingTx = txFields.filter((f) => !fieldNames.has(f));
    check(missingTx.length === 0, `view "${viewName}" transformation.fields all defined (${txFields.length})`, `view "${viewName}" unknown transformation.fields: ${missingTx.join(', ')}`);

    const dispProps = view.display?.properties || {};
    const missingDisp = Object.keys(dispProps).filter((f) => !fieldNames.has(f));
    check(missingDisp.length === 0, `view "${viewName}" display.properties all defined (${Object.keys(dispProps).length})`, `view "${viewName}" unknown display.properties: ${missingDisp.join(', ')}`);

    const badFormats = Object.entries(dispProps)
      .filter(([, cfg]) => cfg.format && !VALID_FORMATS.has(cfg.format))
      .map(([k, cfg]) => `${k}:${cfg.format}`);
    check(badFormats.length === 0, `view "${viewName}" display formats valid`, `view "${viewName}" invalid formats: ${badFormats.join(', ')}`);
  }
}

console.log('\n6. Validating package.json, Dockerfile, and ignore files...');
if (pkgJson) {
  check(pkgJson.type === 'module', 'package.json type is "module"', 'package.json type must be "module"');
  const deps = Object.keys(pkgJson.dependencies || {});
  check(
    deps.length === 2 && deps.includes('apify') && deps.includes('cheerio'),
    `minimal dependencies: ${deps.join(', ')}`,
    `Unexpected dependencies: ${deps.join(', ')}`,
  );
  check(!pkgJson.devDependencies || Object.keys(pkgJson.devDependencies).length === 0, 'no bloated devDependencies', 'Unexpected devDependencies');
}

const dockerfile = fs.readFileSync(path.join(ROOT, '.actor/Dockerfile'), 'utf8');
check(dockerfile.includes('FROM apify/actor-node:22'), 'Dockerfile uses apify/actor-node:22', 'Dockerfile must use apify/actor-node:22');
check(dockerfile.includes('npm ci --omit=dev --omit=optional'), 'Dockerfile uses npm ci --omit=dev --omit=optional', 'Dockerfile missing npm ci --omit=dev --omit=optional');
check(dockerfile.includes('npm start --silent'), 'Dockerfile starts with npm start --silent', 'Dockerfile missing npm start --silent');

for (const ignoreFile of ['.gitignore', '.dockerignore']) {
  const txt = fs.readFileSync(path.join(ROOT, ignoreFile), 'utf8');
  const ignoresLock = txt.split(/\r?\n/).some((line) => line.trim() === 'package-lock.json');
  check(!ignoresLock, `${ignoreFile} does not ignore package-lock.json`, `${ignoreFile} must not ignore package-lock.json (needed by npm ci)`);
}

if (n8nJson) {
  check(Array.isArray(n8nJson.nodes) && n8nJson.nodes.length >= 5, `n8n template has ${n8nJson.nodes?.length} nodes`, 'n8n template has too few nodes');
  check(n8nJson.active === false, 'n8n template defaults to active: false', 'n8n template should default to active: false');
}

console.log('\n7. Validating store-assets/icon-256.png...');
const iconPath = path.join(ROOT, 'store-assets/icon-256.png');
if (fs.existsSync(iconPath)) {
  const buf = fs.readFileSync(iconPath);
  const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const isPng = buf.length >= 24 && buf.subarray(0, 8).equals(pngSig);
  check(isPng, 'icon-256.png has valid PNG signature', 'icon-256.png is not a valid PNG');
  if (isPng) {
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    check(width === 256 && height === 256, `icon-256.png dimensions are ${width}x${height}`, `icon-256.png must be 256x256, got ${width}x${height}`);
  }
} else {
  errors.push('Missing store-assets/icon-256.png');
  console.error('  [FAIL] Missing store-assets/icon-256.png');
}

console.log('\n8. Checking security & source code invariants...');
const mainJs = fs.readFileSync(path.join(ROOT, 'src/main.js'), 'utf8');
check(!/input\.allowPrivateHosts/.test(mainJs), 'src/main.js does not read allowPrivateHosts from input', 'SECURITY: src/main.js must not accept allowPrivateHosts from input');

const srcFiles = fs.readdirSync(path.join(ROOT, 'src')).filter((f) => f.endsWith('.js'));
const callsCharge = srcFiles.some((f) => /Actor\.charge\s*\(/.test(fs.readFileSync(path.join(ROOT, 'src', f), 'utf8')));
check(!callsCharge, 'No Actor.charge() calls in src/ (v1.0 Pay per usage)', 'Actor.charge() must not be called in v1.0');

console.log('\n9. Scanning repository for hardcoded secrets...');
const SECRET_PATTERNS = [
  ['Apify API token', /\bapify_api_[A-Za-z0-9]{15,}\b/],
  ['GitHub classic token', /\bghp_[A-Za-z0-9]{20,}\b/],
  ['GitHub fine-grained token', /\bgithub_pat_[A-Za-z0-9_]{20,}\b/],
  ['OpenAI/generic sk- key', /\bsk-(?:proj-)?[A-Za-z0-9]{24,}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Private key block', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['Slack token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
];

const SKIP_DIRS = new Set(['node_modules', '.git', 'storage', 'apify_storage', '__pycache__', '.tmp']);
const SKIP_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.ico', '.gif', '.pdf', '.zip']);
const secretHits = [];
let scannedFiles = 0;

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else {
      const ext = path.extname(entry.name).toLowerCase();
      if (SKIP_EXTS.has(ext) || entry.name === 'package-lock.json') continue;
      if (full === __filename) continue;
      const content = fs.readFileSync(full, 'utf8');
      scannedFiles += 1;
      for (const [label, regex] of SECRET_PATTERNS) {
        if (regex.test(content)) {
          secretHits.push(`${path.relative(ROOT, full)} matched ${label}`);
        }
      }
    }
  }
}

walk(ROOT);
check(secretHits.length === 0, `Scanned ${scannedFiles} text files — 0 hardcoded secrets found`, `Potential secrets found: ${secretHits.join('; ')}`);

if (warnings.length > 0) {
  console.log('\nWarnings:');
  for (const w of warnings) console.log(`  [WARN] ${w}`);
}

console.log(`\nValidation complete: ${checksPassed} passed, ${errors.length} failed.`);
if (errors.length > 0) {
  process.exit(1);
}
