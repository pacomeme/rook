// Exercise the release lifecycle with a local GitHub API fixture, without credentials.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { packages } from '../web/downloads.mjs';
import { buildIdentity } from './identity.mjs';
import { candidate, checkRun, promote, smoke } from './github.mjs';

const commit = 'a'.repeat(40);
const workflow = { id: 42, path: '.github/workflows/build.yml' };
const run = {
  workflow_id: workflow.id, head_repository: { full_name: 'pacomeme/rook' },
  head_sha: commit, head_branch: 'main', event: 'push', status: 'completed', conclusion: 'success',
};

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'rook-gh-'));
  t.after(() => rmSync(dir, { recursive: true }));
  for (const name of Object.keys(packages)) writeFileSync(join(dir, name), name);
  writeFileSync(join(dir, 'Rook.html'), `<!-- ${buildIdentity(commit)} -->`);
  const c = candidate(dir, commit, false);
  const state = { releases: [], writes: [], refs: [], comparison: 'identical' };
  function request(path, method = 'GET', data) {
    if (method === 'GET') {
      switch (path) {
        case '/actions/workflows/build.yml': return workflow;
        case '/actions/runs/9': return run;
        case `/compare/${commit}...main`: return { status: state.comparison };
        case `/git/matching-refs/tags/v${c.version}`: return state.refs;
        case '/releases?per_page=100&page=1': return state.releases;
        case '/releases/7': return state.releases[0];
        default: assert.fail(`Unexpected read ${path}`);
      }
    }
    state.writes.push(`${method} ${path}`);
    if (path === '/releases') {
      assert.equal(data.draft, true);
      assert.equal(data.target_commitish, commit);
      state.releases.push({ id: 7, ...data, assets: [] });
      return state.releases[0];
    }
    const draft = state.releases[0];
    assert.ok(draft.draft);
    if (path === '/releases/7') {
      assert.deepEqual(data, { draft: false, make_latest: 'true' });
      assert.equal(draft.assets.length, 7);
      draft.draft = false;
      state.refs.push({ ref: `refs/tags/v${c.version}`, object: { sha: commit } });
      return;
    }
    const name = path.split('?name=')[1];
    if (state.fail === name) throw Error('Network interrupted');
    assert.ok(!draft.assets.some(asset => asset.name === name), `Duplicate upload: ${name}`);
    draft.assets.push({
      name, state: 'uploaded', size: data.length,
      digest: `sha256:${createHash('sha256').update(data).digest('hex')}`,
    });
  }
  return { dir, c, state, release: (publish = true) => promote(c, dir, '9', publish, request) };
}

test('only the exact successful main push for build.yml is eligible', () => {
  checkRun(workflow, run, commit);
  for (const change of [
    { event: 'pull_request' }, { event: 'workflow_dispatch' }, { workflow_id: 0 },
    { head_branch: 'other' }, { head_repository: { full_name: 'fork/rook' } },
    { head_sha: 'b'.repeat(40) }, { conclusion: 'failure' }, { status: 'queued' },
  ]) {
    assert.throws(() => checkRun(workflow, { ...run, ...change }, commit), /successful build/);
  }
});

test('the offline smoke test works with a released engine that has no save exports', async () => {
  const memory = new WebAssembly.Memory({ initial: 1 });
  let moves = [];
  const wasm = {
    memory,
    rook_create: () => 1n,
    rook_move(game, from, to, promotion) {
      assert.deepEqual([game, from, to, promotion], [1n, 52, 36, 0]);
      moves = ['1. e4'];
      return 1;
    },
    rook_state(game, buffer, capacity) {
      assert.equal(game, 1n);
      const json = Buffer.from(JSON.stringify({ moves }));
      if (json.length <= capacity) new Uint8Array(memory.buffer).set(json, buffer);
      return json.length;
    },
    blood_alloc: () => 16,
    blood_free() {},
    rook_dispose() {},
  };
  await smoke('AGFzbQEAAAA=', async () => ({ instance: { exports: wasm } }));
});

test('review rehashes the complete, exact artifact set', t => {
  const { dir, c } = fixture(t);
  assert.deepEqual(candidate(dir, commit, true), c);
  assert.throws(() => candidate(dir, 'b'.repeat(40), true), /Wrong Rook.html/);
  writeFileSync(join(dir, 'Rook-linux-x64.deb'), 'tampered');
  assert.throws(() => candidate(dir, commit, true), /manifest mismatch/);
  writeFileSync(join(dir, 'unknown'), 'unexpected');
  assert.throws(() => candidate(dir, commit, true), /Expected exactly/);
});

test('review is read-only, interrupted draft resumes, published retry writes nothing', async t => {
  const { state, release } = fixture(t);
  await release(false);
  assert.deepEqual(state.writes, []);
  state.fail = 'Rook-linux-x64.deb';
  await assert.rejects(release(), /Network interrupted/);
  assert.equal(state.releases[0].draft, true);
  state.fail = undefined;
  state.writes.length = 0;
  await release();
  assert.deepEqual(state.writes, [
    'POST /releases/7/assets?name=Rook-linux-x64.deb',
    'POST /releases/7/assets?name=manifest.json', 'PATCH /releases/7',
  ]);
  state.writes.length = 0;
  await release();
  assert.deepEqual(state.writes, []);
});

test('conflicting draft, existing tag, older version or diverged main stops before upload', async t => {
  const { state, release, c } = fixture(t);
  state.fail = 'manifest.json';
  await assert.rejects(release(), /Network interrupted/);
  state.writes.length = 0;
  state.releases[0].assets.at(-1).digest = 'sha256:wrong';
  await assert.rejects(release(), /conflicting asset/);
  state.releases[0].tag_name = 'v999.0.0';
  state.releases[0].draft = false;
  await assert.rejects(release(), /must be newer/);
  state.refs.push({ ref: `refs/tags/v${c.version}`, object: { sha: 'b'.repeat(40) } });
  await assert.rejects(release(), /points elsewhere/);
  state.comparison = 'diverged';
  await assert.rejects(release(), /outside main/);
  assert.deepEqual(state.writes, []);
});
