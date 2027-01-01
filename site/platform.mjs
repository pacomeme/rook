// Browser OS detection can guide readers to requirements, not verify package compatibility.
export function desktopPlatform({ userAgentData, userAgent, maxTouchPoints }) {
  if (userAgentData?.mobile || /Android|Mobile|iPhone|iPad|\bCrOS\b/i.test(userAgent)) return;
  const os = userAgentData?.platform || userAgent;
  if (/^Windows$|Windows NT/.test(os)) return 'windows';
  // iPadOS can send a desktop Mac user agent, even on an Apple silicon iPad.
  if (/macOS|Macintosh/.test(os) && maxTouchPoints < 2) return 'macos';
  if (/Linux/.test(os) && !/aarch64|armv?\d/i.test(userAgent)) return 'linux';
}

export function storedAdaptiveRating(value, fallback) {
  const rating = value?.trim() ? Number(value) : NaN;
  return Number.isFinite(rating) && rating >= 0 && rating <= 1000 ? Math.round(rating) : fallback;
}
