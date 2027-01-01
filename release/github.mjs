// Promote the exact bytes of a successful main build to an immutable GitHub Release.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, createReadStream, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { packages, versionPattern } from '../web/downloads.mjs';
import { buildIdentity, version } from './identity.mjs';

const repo = 'pacomeme/rook';
const files = ['Rook.html', ...Object.keys(packages)];
const manifest = 'manifest.json';
const dir = 'build/candidate';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const tagFor = candidate => `v${candidate.version}`;

function check(ok, message) {
  if (!ok) throw Error(message);
}

function exact(actual, expected) {
  check(actual.length === expected.length && expected.every(name => actual.includes(name)),
    `Expected exactly ${expected.join(', ')}; got ${actual.join(', ')}`);
}

function read(folder, name) {
  const path = join(folder, name);
  const stat = lstatSync(path);
  check(stat.isFile() && stat.size > 0 && stat.size <= 256 * 1024 * 1024, `Invalid file: ${path}`);
  return readFileSync(path);
}

export async function smoke(html, instantiate = WebAssembly.instantiate) {
  // Older releases embed raw Wasm. New builds use gzip with a zero timestamp.
  const matches = html.match(/(?:AGFzbQ|H4sIAAAAAAA)[A-Za-z0-9+/=]+/g);
  check(matches?.length === 1, 'Expected one embedded Wasm game in Rook.html');
  // Scheduled checks run against published builds. Use the opening-move ABI
  // shared with those builds, even if the current browser wrapper needs more.
  const bytes = Buffer.from(matches[0], 'base64');
  const { instance } = await instantiate(matches[0].startsWith('H4sI')
    ? gunzipSync(bytes, { maxOutputLength: 1024 * 1024 }) : bytes);
  const wasm = instance.exports;
  wasm.__wasm_call_ctors?.();
  const game = wasm.rook_create();
  try {
    check(wasm.rook_move(game, 52, 36, 0), 'Offline engine rejected e2–e4');
    // With no output buffer, rook_state reports the required byte count.
    const size = wasm.rook_state(game, 0, 0) >>> 0;
    check(size > 0 && size <= 65_536, `Invalid opening state size: ${size}`);
    const buffer = wasm.blood_alloc(size, 16) >>> 0;
    check(buffer, `Could not allocate ${size} bytes for the opening state`);
    try {
      check(wasm.rook_state(game, buffer, size) === size, 'Offline opening state changed size');
      const bytes = new Uint8Array(wasm.memory.buffer, buffer, size);
      const state = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      check(state.moves?.[0] === '1. e4', 'Offline opening move failed');
    } finally {
      wasm.blood_free(buffer, size);
    }
  } finally {
    wasm.rook_dispose(game);
  }
}

export function candidate(folder, commit, staged) {
  exact(readdirSync(folder), staged ? [...files, manifest] : files);
  const identity = buildIdentity(commit);
  const notes = readFileSync(`release/notes/${version()}.md`, 'utf8').trim();
  check(notes, 'Missing release notes');
  const assets = {};
  for (const name of files) {
    const bytes = read(folder, name);
    if (name === 'Rook.html') check(bytes.includes(`<!-- ${identity} -->`), 'Wrong Rook.html build');
    assets[name] = { bytes: bytes.length, sha256: digest(bytes) };
  }
  const data = { version: version(), commit, notes, assets };
  const json = `${JSON.stringify(data, null, 2)}\n`;
  if (staged) check(read(folder, manifest).equals(Buffer.from(json)), 'Candidate manifest mismatch');
  else writeFileSync(join(folder, manifest), json, { flag: 'wx' });
  return { ...data, hash: digest(json) };
}

function summary(message) {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${message}\n`);
}

function describe(c) {
  return `${c.notes}\n\nCommit: \`${c.commit}\`\n\nManifest SHA-256: \`${c.hash}\``;
}

export function checkRun(workflow, run, sha) {
  check(workflow.path === '.github/workflows/build.yml' && run.path === workflow.path &&
    Number.isSafeInteger(workflow.id) && workflow.id > 0 && run.workflow_id === workflow.id &&
    run.repository?.full_name === repo && run.head_repository?.full_name === repo &&
    run.head_sha === sha && run.head_branch === 'main' && run.event === 'push' &&
    run.status === 'completed' && run.conclusion === 'success',
  `Expected a successful build.yml push to ${repo} main at ${sha}`);
}

export async function candidateArtifact(runId, sha, request = api) {
  check(/^[1-9]\d*$/.test(runId) && /^[a-f0-9]{40}$/.test(sha), 'Invalid build run ID or SHA');
  const [workflow, run] = await Promise.all([
    request('/actions/workflows/build.yml'), request(`/actions/runs/${runId}`),
  ]);
  checkRun(workflow, run, sha);
  check(String(run.id) === runId && Number.isSafeInteger(run.repository?.id) &&
    run.repository.id > 0 && run.head_repository.id === run.repository.id, 'Invalid build run identity');
  const result = await request(`/actions/runs/${runId}/artifacts?name=candidate&per_page=100`);
  check(result.total_count === 1 && result.artifacts?.length === 1, 'Expected exactly one candidate artifact');
  const artifact = result.artifacts[0];
  const source = artifact.workflow_run;
  check(artifact.name === 'candidate' && Number.isSafeInteger(artifact.id) && artifact.id > 0 &&
    artifact.expired === false && /^sha256:[a-f0-9]{64}$/.test(artifact.digest ?? '') &&
    source?.id === run.id && source.head_sha === sha && source.head_branch === 'main' &&
    source.repository_id === run.repository.id && source.head_repository_id === run.repository.id,
  'Invalid candidate artifact provenance or digest');
  return { id: artifact.id, digest: artifact.digest };
}

export async function extractCandidate(folder, expected, destination = dir) {
  check(/^sha256:[a-f0-9]{64}$/.test(expected ?? ''), 'Missing candidate archive digest');
  const names = readdirSync(folder);
  check(names.length === 1, 'Expected exactly one candidate archive');
  const archive = join(folder, names[0]);
  check(lstatSync(archive).isFile(), 'Invalid candidate archive');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(archive)) hash.update(chunk);
  check(`sha256:${hash.digest('hex')}` === expected, 'Candidate archive digest mismatch');
  const entries = execFileSync('unzip', ['-Z', '-1', archive], { encoding: 'utf8', timeout: 30_000 }).trimEnd().split('\n');
  exact(entries, [...files, manifest]);
  execFileSync('unzip', ['-q', archive, '-d', destination], { timeout: 120_000 });
}

function newer(a, b) {
  const left = a.split('.').map(BigInt);
  const right = b.split('.').map(BigInt);
  const index = left.findIndex((n, i) => n !== right[i]);
  return index !== -1 && left[index] > right[index];
}

function records(c, folder) {
  return { ...c.assets, [manifest]: { sha256: c.hash, bytes: read(folder, manifest).length } };
}

export function missing(release, expected) {
  const remaining = new Set(Object.keys(expected));
  for (const asset of release.assets) {
    const record = expected[asset.name];
    check(remaining.delete(asset.name) && asset.state === 'uploaded' &&
      asset.size === record.bytes && asset.digest === `sha256:${record.sha256}`,
    `Unexpected or conflicting asset: ${asset.name} (${asset.digest}); refusing overwrite`);
  }
  check(release.draft || !remaining.size, 'Published release is incomplete');
  return [...remaining];
}

// No automatic mutation retries: a lost response may mean GitHub committed it.
async function api(path, method = 'GET', data) {
  const upload = Buffer.isBuffer(data);
  const host = upload ? 'uploads.github.com' : 'api.github.com';
  const headers = { 'Content-Type': upload ? 'application/octet-stream' : 'application/json' };
  if (process.env.GH_TOKEN) headers.Authorization = `Bearer ${process.env.GH_TOKEN}`;
  const response = await fetch(`https://${host}/repos/${repo}${path}`, {
    method, headers, redirect: 'error', signal: AbortSignal.timeout(120_000),
    body: upload ? data : JSON.stringify(data),
  });
  check(response.ok, `GitHub ${method} ${path}: HTTP ${response.status}`);
  return response.json();
}

export async function promote(c, folder, runId, publish, request = api) {
  check(/^[1-9]\d*$/.test(runId), 'Invalid build run ID');
  const [workflow, run, comparison, tags] = await Promise.all([
    request('/actions/workflows/build.yml'), request(`/actions/runs/${runId}`),
    request(`/compare/${c.commit}...main`), request(`/git/matching-refs/tags/${tagFor(c)}`),
  ]);
  checkRun(workflow, run, c.commit);
  check(['identical', 'ahead'].includes(comparison.status), 'Candidate is outside main');
  const tag = tagFor(c);
  const ref = tags.find(entry => entry.ref === `refs/tags/${tag}`);
  check(!ref || ref.object.sha === c.commit, `${tag} already points elsewhere`);
  let release;
  for (let page = 1; page <= 20; page++) {
    const list = await request(`/releases?per_page=100&page=${page}`);
    for (const item of list) {
      if (item.tag_name === tag) {
        check(!release && item.target_commitish === c.commit && item.body === describe(c) &&
          !item.prerelease, `${tag} already holds a different release`);
        release = item;
      } else if (!item.draft && !item.prerelease) {
        const previous = item.tag_name.slice(1);
        check(item.tag_name.startsWith('v') && versionPattern.test(previous) &&
          newer(c.version, previous), `${tag} must be newer than ${item.tag_name}`);
      }
    }
    if (list.length < 100) break;
    check(page < 20, 'Release history exceeds verification limit');
  }
  check(!ref || release, `${tag} exists without a matching release`);
  check(release?.draft !== false || ref, `Published ${tag} is missing its tag`);
  const expected = records(c, folder);
  const pending = release ? missing(release, expected) : Object.keys(expected);
  if (!publish || release?.draft === false) return;
  if (!release) {
    release = await request('/releases', 'POST', {
      tag_name: tag, target_commitish: c.commit, name: `Rook ${c.version}`,
      body: describe(c), draft: true,
    });
  }
  const path = `/releases/${release.id}`;
  for (const name of pending) {
    const bytes = read(folder, name);
    check(digest(bytes) === expected[name].sha256, `Changed before upload: ${name}`);
    await request(`${path}/assets?name=${encodeURIComponent(name)}`, 'POST', bytes);
  }
  const draft = await request(path);
  check(draft.draft && draft.tag_name === tag && draft.target_commitish === c.commit &&
    draft.body === describe(c) && !draft.prerelease && !missing(draft, expected).length,
  'Draft changed or is incomplete');
  await request(path, 'PATCH', { draft: false, make_latest: 'true' });
}

async function download(tag, name, hash) {
  const url = `https://github.com/${repo}/releases/download/${tag}/${name}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(90_000) });
  check(response.ok, `${name}: public download HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  const actual = digest(bytes);
  check(actual === hash, `${name}: expected ${hash}, downloaded ${actual}`);
  return bytes;
}

async function verify(expectedHash, scheduled) {
  check(scheduled || /^[0-9a-f]{64}$/.test(expectedHash), 'Missing approved manifest digest');
  if (scheduled && !(await api('/releases?per_page=1')).length) {
    check(!(await api('/git/matching-refs/tags/v')).length, 'Release tags exist without releases');
    return console.log('No releases yet');
  }
  const latest = await api('/releases/latest');
  const tag = latest.tag_name;
  const hash = latest.body.match(/Manifest SHA-256: `([a-f0-9]{64})`$/)?.[1];
  check(latest.immutable && tag.startsWith('v') && versionPattern.test(tag.slice(1)) &&
    hash && (!expectedHash || hash === expectedHash), 'Unexpected latest release or manifest digest');
  const bytes = await download(tag, manifest, hash);
  const c = JSON.parse(bytes);
  const ref = await api(`/git/ref/tags/${tag}`);
  check(tag === tagFor(c) && ref.object.sha === c.commit && latest.body === describe({ ...c, hash }),
    'Public tag, notes or version differs from manifest');
  exact(Object.keys(c.assets), files);
  missing(latest, { ...c.assets, [manifest]: { bytes: bytes.length, sha256: hash } });
  for (const name of files) {
    const data = await download(tag, name, c.assets[name].sha256);
    if (name === 'Rook.html') await smoke(data.toString());
    console.log(`Verified ${name}`);
  }
}

async function main(action, env) {
  if (action === 'candidate-preflight') {
    check(env.GITHUB_REPOSITORY === repo && env.GH_TOKEN, 'Candidate requires the canonical repository and token');
    const artifact = await candidateArtifact(env.BUILD_RUN, env.GITHUB_SHA);
    appendFileSync(env.GITHUB_OUTPUT, `id=${artifact.id}\ndigest=${artifact.digest}\n`);
    return;
  }
  if (action === 'candidate-extract') return extractCandidate('build/candidate-archive', env.ARTIFACT_DIGEST);
  if (action === 'verify') return verify(env.MANIFEST_SHA256, env.GITHUB_EVENT_NAME !== 'workflow_dispatch');
  if (action === 'stage') {
    const html = read(dir, 'Rook.html').toString();
    check(html.includes(`<!-- ${buildIdentity(env.GITHUB_SHA)} -->`), 'Wrong standalone game');
    await smoke(html);
    if (env.GITHUB_EVENT_NAME === 'pull_request') return;
    const c = candidate(dir, env.GITHUB_SHA, false);
    return summary(`## Rook ${c.version} · build ${env.GITHUB_RUN_ID}\n\n${describe(c)}`);
  }
  check(['review', 'publish'].includes(action) && env.GITHUB_REPOSITORY === repo &&
    env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.GH_TOKEN, 'Release requires manual dispatch on pacomeme/rook main');
  const c = candidate(dir, env.GITHUB_SHA, true);
  const publish = action === 'publish';
  check(!publish || c.hash === env.MANIFEST_SHA256, 'Candidate changed after approval');
  await promote(c, dir, env.BUILD_RUN, publish);
  if (!publish) {
    summary(`## Review ${repo} ${tagFor(c)} · build ${env.BUILD_RUN}\n\n${describe(c)}`);
    appendFileSync(env.GITHUB_OUTPUT, `hash=${c.hash}\n`);
  }
}

if (import.meta.main) {
  await main(process.argv[2], process.env);
}
