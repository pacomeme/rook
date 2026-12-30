import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { packages } from '../web/downloads.mjs';
import { updatePages } from './publish.mjs';

const commit = '1'.repeat(40);
const script = fileURLToPath(new URL('./publish.mjs', import.meta.url));
const destination = {
  repository: 'private/Rook',
  pages: { account: '2'.repeat(32), project: 'rook', origin: 'https://rook.example.com' },
};
const env = {
  ROOK_REPOSITORY: destination.repository,
  CLOUDFLARE_ACCOUNT_ID: destination.pages.account,
  ROOK_PAGES_PROJECT: destination.pages.project,
  ROOK_SITE_ORIGIN: destination.pages.origin,
  ROOK_R2_BUCKET: 'rook-downloads',
  ROOK_DOWNLOAD_ORIGIN: 'https://downloads.example.com',
};

function stageFixture(t, mode) {
  const stage = mkdtempSync(join(tmpdir(), 'rook-release-test-'));
  t.after(() => rmSync(stage, { recursive: true, force: true }));
  mkdirSync(join(stage, 'pages'));
  const record = (name, text) => {
    writeFileSync(join(stage, name), text);
    return { bytes: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') };
  };
  const manifest = {
    mode, commit, destination, version: '0.1.0', artifacts: {},
    html: record('pages/index.html', '<!doctype html><html>Rook</html>'),
  };
  if (mode === 'desktop') {
    manifest.destination = { ...destination, r2: { bucket: env.ROOK_R2_BUCKET, origin: env.ROOK_DOWNLOAD_ORIGIN } };
    manifest.verification = { commit, artifacts: {} };
    mkdirSync(join(stage, 'desktop'));
    for (const name of Object.keys(packages)) {
      const artifact = record(`desktop/${name}`, `Fixture for ${name}`);
      manifest.artifacts[name] = artifact;
      manifest.verification.artifacts[name] = {
        sha256: artifact.sha256, smoke: 'Fixture launched and played a game.',
        passed: true, approvedForDistribution: true,
      };
    }
  }
  const save = () => record('manifest.json', JSON.stringify(manifest));
  save();
  return { stage, manifest, save };
}

function cli(...args) {
  return spawnSync(process.execPath, [script, ...args], { env, timeout: 5_000, encoding: 'utf8' });
}

test('web dry run accepts only the manifest and standalone page', (t) => {
  const { stage } = stageFixture(t, 'web');
  const valid = cli('dry-run', stage);
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(valid.stdout, /Manifest SHA-256: [a-f0-9]{64}/);
  writeFileSync(join(stage, 'pages', 'source.blood'), 'private source');
  const invalid = cli('dry-run', stage);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /must contain exactly: index.html/);
});

test('publish refuses a mismatched approval before it needs credentials or network', (t) => {
  const { stage } = stageFixture(t, 'web');
  const result = cli('publish', stage, '0'.repeat(64), '123');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /requires explicit approval/);
});

test('desktop dry run rejects packages changed since staging or missing verification', (t) => {
  const { stage, manifest, save } = stageFixture(t, 'desktop');
  const valid = cli('dry-run', stage);
  assert.equal(valid.status, 0, valid.stderr);
  const [name] = Object.keys(packages);
  const verified = manifest.verification.artifacts[name];
  delete manifest.verification.artifacts[name];
  save();
  const unverified = cli('dry-run', stage);
  assert.equal(unverified.status, 1);
  assert.match(unverified.stderr, /must cover every staged package/);
  manifest.verification.artifacts[name] = verified;
  save();
  writeFileSync(join(stage, 'desktop', name), 'changed');
  const corrupt = cli('dry-run', stage);
  assert.equal(corrupt.status, 1);
  assert.match(corrupt.stderr, /differs from the release manifest/);
});

test('desktop dry run requires a passing test and distribution approval for the tested bytes', (t) => {
  const { stage, manifest, save } = stageFixture(t, 'desktop');
  const [name] = Object.keys(packages);
  const verified = manifest.verification.artifacts[name];
  for (const [changes, message] of [
    [{ passed: false, smoke: 'Failed to launch.' }, /requires passed: true/],
    [{ passed: undefined }, /requires passed: true/],
    [{ passed: 'true' }, /requires passed: true/],
    [{ approvedForDistribution: false }, /approvedForDistribution: true/],
    [{ approvedForDistribution: undefined }, /approvedForDistribution: true/],
    [{ approvedForDistribution: 'true' }, /approvedForDistribution: true/],
    [{ sha256: '0'.repeat(64) }, /exact SHA-256/],
    [{ smoke: '   ' }, /smoke-test notes/],
  ]) {
    manifest.verification.artifacts[name] = { ...verified, ...changes };
    save();
    const result = cli('dry-run', stage);
    assert.equal(result.status, 1, JSON.stringify(changes));
    assert.match(result.stderr, message);
  }
});

const approvedHTML = { bytes: 1, sha256: 'approved' };
const approvedPage = { status: '200', record: approvedHTML };
const previousPage = { status: '200', record: { bytes: 1, sha256: 'previous' } };
const missingPage = { status: '404' };

function pagesFixture(...responses) {
  const calls = [];
  const update = () => updatePages(env.ROOK_SITE_ORIGIN, approvedHTML, {
    read: () => {
      assert.ok(responses.length, 'Unexpected public page read');
      const response = responses.shift();
      calls.push(`read ${response.status}`);
      return response;
    },
    publishDownloads: () => calls.push('downloads'),
    deploy: () => calls.push('deploy'),
    wait: (milliseconds) => calls.push(`wait ${milliseconds}`),
  });
  return { calls, update };
}

test('Pages allows the first deployment when the public URL returns 404', async () => {
  const { calls, update } = pagesFixture(missingPage, missingPage, approvedPage);
  await update();
  assert.deepEqual(calls, ['read 404', 'downloads', 'deploy', 'read 404', 'wait 1000', 'read 200']);
});

test('Pages leaves already deployed HTML in place', async () => {
  const { calls, update } = pagesFixture(approvedPage);
  await update();
  assert.deepEqual(calls, ['read 200', 'downloads']);
});

test('Pages stops on 403 or 5xx, before any upload or without post-deploy retries', async () => {
  for (const status of ['403', '503']) {
    const blocked = pagesFixture({ status });
    await assert.rejects(blocked.update, new RegExp(`HTTP ${status}`));
    assert.deepEqual(blocked.calls, [`read ${status}`]);

    const failed = pagesFixture(previousPage, { status });
    await assert.rejects(failed.update, new RegExp(`HTTP ${status}`));
    assert.deepEqual(failed.calls, ['read 200', 'downloads', 'deploy', `read ${status}`]);
  }
});

test('Pages bounds retries for stale HTML and does not retry an unexpected response body', async () => {
  const stale = pagesFixture(previousPage, previousPage, previousPage, previousPage, previousPage);
  await assert.rejects(stale.update, /does not match the approved HTML/);
  assert.deepEqual(stale.calls, [
    'read 200', 'downloads', 'deploy', 'read 200',
    'wait 1000', 'read 200', 'wait 2000', 'read 200', 'wait 4000', 'read 200',
  ]);

  const unexpected = pagesFixture(previousPage, { status: '200', record: { bytes: 1, sha256: 'unknown' } });
  await assert.rejects(unexpected.update, /does not match the approved HTML/);
  assert.deepEqual(unexpected.calls, ['read 200', 'downloads', 'deploy', 'read 200']);
});
