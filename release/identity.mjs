// The desktop packages and the standalone game share package.blood's version.
import { readFileSync } from 'node:fs';
import { versionPattern } from '../web/downloads.mjs';

export function version() {
  const versions = [...readFileSync('package.blood', 'utf8').matchAll(/^\s*version:\s*"([^"]+)"/gm)];
  if (versions.length !== 1 || !versionPattern.test(versions[0][1])) {
    throw Error('Expected one major.minor.patch version in package.blood');
  }
  return versions[0][1];
}

export function buildIdentity(commit) {
  if (!/^[0-9a-f]{40}$/.test(commit)) throw Error('Expected a full commit SHA');
  return `Rook ${version()} ${commit}`;
}
