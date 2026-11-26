const endpoint = 'https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=freegamefindings.bsky.social&limit=100&filter=posts_no_replies';

export function parseFgfMirror(feed, now = Date.now()) {
  const offers = [];
  if (!Array.isArray(feed)) throw new Error('Invalid Bluesky feed');
  for (const { post, reason, reply } of feed) {
    if (reason || reply || post?.author?.handle !== 'freegamefindings.bsky.social') continue;
    const { text, createdAt } = post.record || {};
    const age = now - Date.parse(createdAt);
    if (!Number.isFinite(age) || age < -300_000 || age > 72 * 3600_000 || typeof text !== 'string') continue;
    const announcement = (/^\[([^\]\n]+)\]\s*\(Game\)\s+(.+?)\s+is free!\s+See the \/r\/FreeGameFindings thread below\./i).exec(text);
    const thread = (/(?:^|\s)https:\/\/redd\.it\/([a-z0-9]+)(?=\s|$)/i).exec(text);
    if (!announcement || !thread) continue;
    offers.push({ title: `[${announcement[1]}] ${announcement[2]}`, url: `https://www.reddit.com/r/FreeGameFindings/comments/${thread[1]}/` });
  }
  return offers;
}

export async function fetchFgfMirror() {
  const response = await fetch(endpoint, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Bluesky HTTP ${response.status}`);
  return parseFgfMirror((await response.json()).feed);
}
