// Stage a private release candidate; publish only the approved bytes.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, createReadStream, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { downloadsModule, packages, versionPattern } from '../web/downloads.mjs';

const manifestName = 'manifest.json';
const wranglerVersion = '4.50.0';
const shaPattern = /^[a-f0-9]{40}$/;
const digestPattern = /^[a-f0-9]{64}$/;
const maxPageBytes = 25 * 1024 * 1024;
const maxPackageBytes = 1024 * 1024 * 1024;

function checked(value, pattern, name) {
  if (typeof value !== 'string' || !pattern.test(value)) throw Error(`Invalid or missing ${name}.`);
  return value;
}

function origin(value, name) {
  return checked(value, /^https:\/\/(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/, name);
}

function target(env, mode) {
  const pages = {
    account: checked(env.CLOUDFLARE_ACCOUNT_ID, /^[a-f0-9]{32}$/, 'CLOUDFLARE_ACCOUNT_ID'),
    project: checked(env.ROOK_PAGES_PROJECT, /^[a-z0-9][a-z0-9-]{0,57}[a-z0-9]$/, 'ROOK_PAGES_PROJECT'),
    origin: origin(env.ROOK_SITE_ORIGIN, 'ROOK_SITE_ORIGIN'),
  };
  const repository = checked(env.ROOK_REPOSITORY, /^[a-zA-Z0-9][a-zA-Z0-9-]*\/[\w.-]*[\w-][\w.-]*$/, 'ROOK_REPOSITORY');
  if (mode === 'web') return { repository, pages };
  if (mode !== 'desktop') throw Error('Choose release mode web or desktop.');
  return {
    repository,
    pages,
    r2: {
      bucket: checked(env.ROOK_R2_BUCKET, /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/, 'ROOK_R2_BUCKET'),
      origin: origin(env.ROOK_DOWNLOAD_ORIGIN, 'ROOK_DOWNLOAD_ORIGIN'),
    },
  };
}

function fileSize(path, limit) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size < 1 || stat.size > limit) {
    throw Error(`Expected a regular file of 1–${limit} bytes: ${path}`);
  }
  return stat.size;
}

async function fileRecord(path, limit) {
  const size = fileSize(path, limit);
  const sha256 = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    bytes += chunk.length;
    if (bytes > limit) throw Error(`File grew past ${limit} bytes: ${path}`);
    sha256.update(chunk);
  }
  if (bytes !== size) throw Error(`File size changed during verification: ${path}`);
  return { bytes, sha256: sha256.digest('hex') };
}

function key(version, name) {
  return `releases/${version}/${name}`;
}

function run(command, args, options = {}) {
  return execFileSync(command, args, { timeout: 120_000, encoding: 'utf8', ...options });
}

function verifyDesktopReceipt(receipt, commit, artifacts) {
  if (receipt?.commit !== commit) throw Error('Desktop verification must name the source commit.');
  const entries = receipt.artifacts;
  if (!entries || Object.keys(entries).length !== Object.keys(artifacts).length) {
    throw Error('Desktop verification must cover every staged package.');
  }
  for (const [name, expected] of Object.entries(artifacts)) {
    const verified = entries[name];
    if (verified?.sha256 !== expected.sha256 || typeof verified.smoke !== 'string' ||
        !verified.smoke.trim() || verified.smoke.length > 500) {
      throw Error(`Desktop verification must include the exact SHA-256 and smoke-test notes for ${name}.`);
    }
    if (verified.passed !== true || verified.approvedForDistribution !== true) {
      throw Error(`Desktop verification for ${name} requires passed: true and approvedForDistribution: true.`);
    }
  }
}

async function prepare(mode, commit, env) {
  checked(commit, shaPattern, 'commit SHA');
  const destination = target(env, mode);
  const clean = run('git', ['status', '--porcelain', '--untracked-files=all']);
  if (clean || run('git', ['rev-parse', 'HEAD']).trim() !== commit) {
    throw Error('Prepare from a clean, isolated checkout of the requested SHA.');
  }
  const versions = [...readFileSync('package.blood', 'utf8')
    .matchAll(/^[ \t]*version:[ \t]*"([^"]+)"[ \t]*,?[ \t]*(?:\/\/[^\n]*)?\r?$/gm)];
  if (versions.length !== 1) throw Error('package.blood must contain exactly one version.');
  const version = checked(versions[0][1], versionPattern, 'package.blood version (major.minor.patch)');

  mkdirSync('build', { recursive: true });
  const stage = mkdtempSync(resolve('build/release-'));
  try {
    const artifacts = {};
    const downloads = [];
    let verification;
    if (destination.r2) {
      if (!env.ROOK_DESKTOP_VERIFICATION) throw Error('Missing ROOK_DESKTOP_VERIFICATION.');
      verification = JSON.parse(readFileSync(env.ROOK_DESKTOP_VERIFICATION, 'utf8'));
      mkdirSync(join(stage, 'desktop'));
      for (const [name, [platform, format, arch]] of Object.entries(packages)) {
        const input = join('build', 'dist', name);
        const staged = join(stage, 'desktop', name);
        fileSize(input, maxPackageBytes);
        copyFileSync(input, staged);
        artifacts[name] = await fileRecord(staged, maxPackageBytes);
        downloads.push({
          platform, format, arch, version, bytes: artifacts[name].bytes,
          url: `${destination.r2.origin}/${key(version, name)}`,
        });
      }
      verifyDesktopReceipt(verification, commit, artifacts);
    }
    downloadsModule(downloads);
    const metadata = join(stage, 'downloads.json');
    writeFileSync(metadata, JSON.stringify(downloads));
    run('direnv', ['exec', '.', 'make', 'web-check'], {
      env: { ...env, ROOK_DOWNLOADS_JSON: metadata },
      stdio: 'inherit',
      timeout: 600_000,
    });
    rmSync(metadata);
    mkdirSync(join(stage, 'pages'));
    const page = join(stage, 'pages', 'index.html');
    copyFileSync('build/site/index.html', page);
    const html = await fileRecord(page, maxPageBytes);
    const manifest = { mode, commit, version, destination, html, artifacts, verification };
    writeFileSync(join(stage, manifestName), `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(stage);
    await inspect(stage, env);
  } catch (error) {
    rmSync(stage, { recursive: true });
    throw error;
  }
}

function requireFiles(directory, names) {
  if (!lstatSync(directory).isDirectory() || !sameNames(readdirSync(directory), names)) {
    throw Error(`${directory} must contain exactly: ${names.join(', ')}`);
  }
}

function sameNames(actual, expected) {
  return actual.length === expected.length && expected.every((name) => actual.includes(name));
}

function sameBytes(actual, expected) {
  return actual.bytes === expected?.bytes && actual.sha256 === expected.sha256;
}

async function inspect(stage, env) {
  const path = join(stage, manifestName);
  const maxManifestBytes = 16 * 1024;
  fileSize(path, maxManifestBytes);
  const bytes = readFileSync(path);
  if (bytes.length > maxManifestBytes) throw Error(`Release manifest exceeds ${maxManifestBytes} bytes.`);
  const approval = createHash('sha256').update(bytes).digest('hex');
  const manifest = JSON.parse(bytes.toString('utf8'));
  const { mode, commit, version, destination, html, artifacts } = manifest;
  checked(commit, shaPattern, 'manifest commit');
  checked(version, versionPattern, 'manifest version');
  if (JSON.stringify(destination) !== JSON.stringify(target(env, mode))) {
    throw Error('Release destination differs from the staged manifest.');
  }
  const names = mode === 'desktop' ? Object.keys(packages) : [];
  requireFiles(stage, [manifestName, 'pages', ...(names.length ? ['desktop'] : [])]);
  requireFiles(join(stage, 'pages'), ['index.html']);
  if (!sameNames(Object.keys(artifacts), names)) {
    throw Error('Manifest desktop files differ from the release allowlist.');
  }
  if (!sameBytes(await fileRecord(join(stage, 'pages', 'index.html'), maxPageBytes), html)) {
    throw Error('Staged index.html differs from the release manifest.');
  }
  if (names.length) requireFiles(join(stage, 'desktop'), names);
  for (const name of names) {
    if (!sameBytes(await fileRecord(join(stage, 'desktop', name), maxPackageBytes), artifacts[name])) {
      throw Error(`Staged ${name} differs from the release manifest.`);
    }
  }
  if (names.length) verifyDesktopReceipt(manifest.verification, commit, artifacts);
  console.log(`Staged ${mode} release ${version} (${commit}) for ${destination.pages.origin}`);
  console.log(`Manifest SHA-256: ${approval}`);
  return { manifest, approval };
}

function verifyCI(repository, commit, runId) {
  checked(runId, /^[1-9]\d*$/, 'GitHub Actions run ID');
  // Ignore remote aliases and the operator's current checkout.
  const api = (path) => JSON.parse(run('gh', ['api', '--hostname', 'github.com', `repos/${repository}${path}`]));
  if (api('').private !== true) throw Error(`${repository} is not a private GitHub repository.`);
  const build = api('/actions/workflows/build.yml');
  const candidate = api(`/actions/runs/${runId}`);
  if (candidate.workflow_id !== build.id || candidate.head_sha !== commit ||
      candidate.head_branch !== 'main' || candidate.event !== 'push' ||
      candidate.conclusion !== 'success' || candidate.head_repository?.full_name !== repository) {
    throw Error(`Run ${runId} is not a successful build.yml push run for ${repository} main at ${commit}.`);
  }
  const { status } = api(`/compare/${commit}...main`);
  if (status !== 'ahead' && status !== 'identical') {
    throw Error(`${commit} is not on ${repository} main.`);
  }
}

async function verifyPagesProject(pages, token) {
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${pages.account}/pages/projects/${pages.project}`;
  const response = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw Error(`Cloudflare Pages project lookup returned HTTP ${response.status}.`);
  const { result } = await response.json();
  if (result?.source || result?.production_branch !== 'main' ||
      !result?.domains?.includes(new URL(pages.origin).hostname)) {
    throw Error('Use a Direct Upload Pages project with production branch main and the approved domain.');
  }
}

function transfer(url, output, limit, options = {}, args = []) {
  // Disable curlrc and redirects; pass S3 authentication through stdin.
  const result = spawnSync('curl', [
    '--disable', '--silent', '--show-error', '--proto', '=https', '--connect-timeout', '15',
    '--max-time', '150', '--retry', '2', '--retry-max-time', '155', '--max-filesize', String(limit),
    '--output', output, '--write-out', '%{http_code}', ...args, url,
  ], { timeout: 160_000, encoding: 'utf8', ...options });
  if (result.status !== 0) throw Error(`Transfer failed for ${url} (curl ${result.status ?? result.error?.code ?? 'terminated'}).`);
  return checked(result.stdout, /^\d{3}$/, 'HTTP response status');
}

async function checkRemote(url, output, limit, expected, options, args) {
  const status = transfer(url, output, limit, options, args);
  if (status !== '200') return { status, matches: false };
  return { status, matches: sameBytes(await fileRecord(output, limit), expected) };
}

async function publishDesktop(stage, manifest, env, response) {
  const { destination: { pages, r2 }, version, artifacts } = manifest;
  const access = checked(env.AWS_ACCESS_KEY_ID, /^[a-zA-Z0-9]+$/, 'AWS_ACCESS_KEY_ID');
  const secret = checked(env.AWS_SECRET_ACCESS_KEY, /^[a-zA-Z0-9/+_=.-]+$/, 'AWS_SECRET_ACCESS_KEY');
  const options = { input: `user = "${access}:${secret}"\n` };
  const auth = ['--config', '-', '--aws-sigv4', 'aws:amz:auto:s3'];
  const uploads = [];
  for (const [name, expected] of Object.entries(artifacts)) {
    const suffix = key(version, name);
    const url = `https://${pages.account}.r2.cloudflarestorage.com/${r2.bucket}/${suffix}`;
    const publicUrl = `${r2.origin}/${suffix}`;
    const { status, matches } = await checkRemote(url, response, maxPackageBytes, expected, options, auth);
    if (!matches && status !== '404') {
      throw Error(`${name} is unavailable or already holds different bytes (HTTP ${status}); refusing release.`);
    }
    uploads.push({ name, expected, url, publicUrl, exists: matches });
  }
  for (const { name, expected, url, publicUrl, exists } of uploads) {
    if (!exists) {
      const status = transfer(url, response, maxPackageBytes, options, [
        ...auth, '--upload-file', join(stage, 'desktop', name), '--header', 'If-None-Match: *',
        '--header', 'Content-Type: application/octet-stream',
        '--header', `Content-Disposition: attachment; filename="${name}"`,
        '--header', 'Cache-Control: public, max-age=31536000, immutable',
      ]);
      // A retry may find that an earlier request already committed.
      if (status !== '200' && status !== '412') throw Error(`R2 upload of ${name} returned HTTP ${status}.`);
    }
    if (!(await checkRemote(publicUrl, response, maxPackageBytes, expected)).matches) {
      throw Error(`Public download does not match the approved artifact: ${publicUrl}`);
    }
    console.log(`Verified ${publicUrl}`);
  }
}

export async function updatePages(url, expected, { read, publishDownloads, deploy, wait = delay }) {
  async function readPage() {
    const page = await read();
    if (page.status !== '200' && page.status !== '404') {
      throw Error(`Could not verify public page ${url} (HTTP ${page.status}).`);
    }
    return page;
  }

  const previous = await readPage();
  await publishDownloads();
  if (previous.status === '200' && sameBytes(previous.record, expected)) return;

  await deploy();
  const retryDelays = [0, 1_000, 2_000, 4_000];
  for (const milliseconds of retryDelays) {
    if (milliseconds) await wait(milliseconds);
    const current = await readPage();
    if (current.status === '200' && sameBytes(current.record, expected)) return;
    // An edge may still serve the previous deployment, or its original 404.
    const stillPrevious = current.status === previous.status &&
      (current.status === '404' || sameBytes(current.record, previous.record));
    if (!stillPrevious) break;
  }
  throw Error(`Public page does not match the approved HTML: ${url}`);
}

async function publish(stage, suppliedApproval, runId, env) {
  const snapshot = mkdtempSync(join(tmpdir(), 'rook-publish-'));
  try {
    const { manifest, approval } = await inspect(stage, env);
    if (suppliedApproval !== approval) throw Error('Publication requires explicit approval of this manifest SHA-256.');
    const { destination: { repository, pages, r2 }, commit, html, artifacts } = manifest;
    mkdirSync(join(snapshot, 'pages'));
    copyFileSync(join(stage, manifestName), join(snapshot, manifestName));
    copyFileSync(join(stage, 'pages', 'index.html'), join(snapshot, 'pages', 'index.html'));
    if (r2) mkdirSync(join(snapshot, 'desktop'));
    for (const name of Object.keys(artifacts)) {
      copyFileSync(join(stage, 'desktop', name), join(snapshot, 'desktop', name));
    }
    if ((await inspect(snapshot, env)).approval !== approval) throw Error('Release manifest changed while staging.');
    verifyCI(repository, commit, runId);
    if (!env.CLOUDFLARE_API_TOKEN) throw Error('Missing CLOUDFLARE_API_TOKEN.');
    const pagesEnv = {
      PATH: env.PATH, HOME: env.HOME, CLOUDFLARE_API_TOKEN: env.CLOUDFLARE_API_TOKEN,
      CLOUDFLARE_ACCOUNT_ID: pages.account, CI: 'true', WRANGLER_SEND_METRICS: 'false',
    };
    const cwd = join(snapshot, 'pages');
    const tool = { cwd, env: pagesEnv };
    if (run('wrangler', ['--version'], tool).trim() !== wranglerVersion) {
      throw Error(`Install Wrangler ${wranglerVersion} before publishing.`);
    }
    await verifyPagesProject(pages, env.CLOUDFLARE_API_TOKEN);
    const response = join(snapshot, 'response');
    const url = `${pages.origin}/`;
    await updatePages(url, html, {
      read: async () => {
        const status = transfer(url, response, maxPageBytes, {}, [
          '--retry', '0', '--max-time', '15', '--header', 'Cache-Control: no-cache',
        ]);
        return { status, record: status === '200' ? await fileRecord(response, maxPageBytes) : undefined };
      },
      publishDownloads: async () => {
        if (r2) await publishDesktop(snapshot, manifest, env, response);
      },
      deploy: () => run('wrangler', [
        'pages', 'deploy', cwd, '--project-name', pages.project, '--branch', 'main',
        '--commit-hash', commit, '--commit-dirty=false',
      ], { ...tool, stdio: 'inherit' }),
    });
    console.log(`Verified ${url}`);
  } finally {
    rmSync(snapshot, { recursive: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const [action, first, second, third, ...extra] = process.argv.slice(2);
    if (action === 'prepare' && first && second && !third) await prepare(first, second, process.env);
    else if (action === 'dry-run' && first && !second) await inspect(first, process.env);
    else if (action === 'publish' && first && second && third && !extra.length) {
      await publish(first, checked(second, digestPattern, 'approved manifest SHA-256'), third, process.env);
    } else {
      throw Error('Usage: publish.mjs prepare <web|desktop> <sha> | dry-run <stage> | publish <stage> <approved-manifest-sha256> <github-run-id>');
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
