import { cfg } from './config.js';
import { notify, stripGpTail } from './util.js';
import { gameDiscoveries, foundGame } from './discovery-outbox.js';
import { fetchGamerPowerGiveaways, COLLECTOR_PATTERNS as gpPatterns, GP_TITLE_HINTS } from './gamerpower.js';
import { fetchFGFPosts, COLLECTOR_TITLE_PATTERNS as fgfPatterns, cleanTitle } from './freegamefindings.js';
import { loadAllWatcherProducts } from './discoveries.js';
import { fetchFgfMirror } from './fgf-bluesky.js';

const platformFor = (patterns, text) => Object.keys(patterns).find(key => patterns[key].test(text));
const stillActive = end => {
  if (!end) return true;
  const ts = Date.parse(end);
  return !Number.isFinite(ts) || ts > Date.now();
};

async function collect() {
  const fgfFeed = fetchFGFPosts().catch(async () => {
    const offers = await fetchFgfMirror();
    console.info(`Discovery poll: Reddit unavailable; official FGF Bluesky mirror returned ${offers.length} games`);
    return offers;
  });
  const [gp, fgf] = await Promise.allSettled([fetchGamerPowerGiveaways(), fgfFeed]);
  for (const p of loadAllWatcherProducts()) {
    if (stillActive(p.endDate)) await foundGame(p.collectorKey, p.title, p.url);
  }
  for (const g of gp.value || []) {
    if (!stillActive(g.end_date)) continue;
    const hint = (/\(([^)]+)\)\s*(?:\w+\s+)*Giveaway/i).exec(g.title || '')?.[1];
    const hintKey = hint?.toLowerCase().replace(/[^a-z0-9]/g, '');
    const platform = (Object.hasOwn(GP_TITLE_HINTS, hintKey) ? GP_TITLE_HINTS[hintKey] : null)
      || platformFor(gpPatterns, g.platforms || '');
    await foundGame(platform, stripGpTail(g.title), g.gamerpower_url || g.open_giveaway_url);
  }
  for (const p of fgf.value || []) {
    const platform = platformFor(fgfPatterns, p.title);
    await foundGame(platform === 'epic-games-mobile' ? 'mobile' : platform, cleanTitle(p.title),
      p.flairClass === 'ReadComments' ? p.postUrl : p.url);
  }
  for (const [name, result] of [['GamerPower', gp], ['FreeGameFindings', fgf]]) {
    if (result.status === 'rejected') console.warn(`Discovery poll: ${name}: ${result.reason?.message}`);
  }
}

export function startDiscoveryNotifications() {
  if (process.env.DISCOVERY_NOTIFICATIONS === '0') return;
  let working = false;
  let nextPoll = 0;
  const tick = async () => {
    if (working || !cfg.notify || cfg.notify_level === 'off') return;
    working = true;
    try {
      if (Date.now() >= nextPoll) {
        nextPoll = Date.now() + 15 * 60_000;
        await collect();
      }
      const extraUrls = (process.env.DISCOVERY_NOTIFY_EXTRA || '').split(/\n+/);
      await gameDiscoveries.flush(body => notify(body, { kind: 'action', retryNetwork: true, extraUrls }));
    } catch (error) {
      console.warn(`Discovery dispatch: ${error.code || error.name}; will retry`);
    } finally {
      working = false;
    }
  };
  setInterval(tick, 60_000).unref();
  void tick();
}
