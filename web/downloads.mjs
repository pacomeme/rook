// Validate public download metadata before embedding it in the standalone page.
import catalog from '../packaging/artifacts.json' with { type: 'json' };

// Release manifest hashes depend on catalog order.
export const packages = Object.freeze(Object.fromEntries(
  catalog.map(({ filename, platform, format, arch }) => [filename, [platform, format, arch]]),
));

export const versionPattern = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

export function downloadsModule(value) {
  const variants = Object.values(packages);
  if (!Array.isArray(value) || value.length > variants.length) {
    throw Error(`Download metadata must be an array of at most ${variants.length} entries.`);
  }
  const seen = new Set();
  const entries = value.map((entry, index) => {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw Error(`Download ${index + 1} must be an object.`);
    }
    const { platform, format, arch, url, bytes, version } = entry;
    const variant = variants.find(([p, f, a]) => platform === p && format === f && arch === a);
    const address = typeof url === 'string' ? URL.parse(url) : null;
    if (!variant || seen.has(variant) || !Number.isSafeInteger(bytes) || bytes <= 0 ||
        typeof version !== 'string' || !versionPattern.test(version) ||
        !address || address.protocol !== 'https:' || address.username || address.password ||
        address.search || address.hash || address.href !== url) {
      throw Error(`Download ${index + 1} has an invalid or duplicate package, URL, size, or version.`);
    }
    seen.add(variant);
    return { platform, format, arch, url, bytes, version };
  });

  return `export const downloads = ${JSON.stringify(entries).replaceAll('<', '\\u003c')};\n`;
}
