import { createHash, randomUUID } from 'node:crypto';
import { mkdir, link, readFile, readdir, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { dataDir } from './paths.js';
import { escapeHtml, matchKey } from './util.js';

const REPEAT_AFTER_MS = 30 * 86400_000;
const ignoreMissing = error => {
  if (error.code !== 'ENOENT') throw error;
};

// Collectors may run in different processes. Publish a complete record with
// an exclusive hard link, then let the panel be the sole sender.
export function discoveryOutbox(dir = dataDir('discovery-outbox'), now = Date.now) {
  const pending = join(dir, 'pending');
  const sent = join(dir, 'sent');
  const init = () => Promise.all([mkdir(pending, { recursive: true }), mkdir(sent, { recursive: true })]);
  let draining = false;

  return {
    async add(platform, title, href) {
      let url;
      try {
        url = new URL(href);
      } catch {
        return;
      }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
      const name = matchKey(String(title || '').replaceAll('&', ' and '))
        .replace(/\bpart ii\b/g, 'part 2');
      if (!name) return;
      const id = createHash('sha256').update(`${platform || url.hostname}::${name}`).digest('hex');
      const delivered = join(sent, id);
      await init();
      const previous = await stat(delivered).catch(ignoreMissing);
      if (previous && now() - previous.mtimeMs < REPEAT_AFTER_MS) {
        const seen = new Date(now());
        await utimes(delivered, seen, seen).catch(ignoreMissing);
        return;
      }
      const tmp = join(dir, randomUUID());
      await writeFile(tmp, JSON.stringify({ platform: platform || url.hostname, title, url: url.href }), { flag: 'wx' });
      try {
        await link(tmp, join(pending, id));
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      } finally {
        await unlink(tmp);
      }
    },

    async flush(send) {
      if (draining) return;
      draining = true;
      try {
        await init();
        const ids = [];
        let body = '';
        const sendBatch = async () => {
          if (!ids.length) return true;
          if (!await send(`<b>Новые бесплатные игры</b><br>${body}`)) return false;
          for (const id of ids) {
            const file = join(sent, id);
            await rename(join(pending, id), file);
            const seen = new Date(now());
            await utimes(file, seen, seen);
          }
          ids.length = 0;
          body = '';
          return true;
        };
        for (const id of await readdir(pending)) {
          if (!(/^[a-f0-9]{64}$/).test(id)) continue;
          const previous = await stat(join(sent, id)).catch(ignoreMissing);
          if (previous && now() - previous.mtimeMs < REPEAT_AFTER_MS) {
            await unlink(join(pending, id));
            continue;
          }
          const { title, url, platform } = JSON.parse(await readFile(join(pending, id), 'utf8'));
          const line = `• <a href="${escapeHtml(url)}">${escapeHtml(title)}</a> (${escapeHtml(platform)})`;
          if (ids.length && (ids.length >= 5 || body.length + line.length > 900) && !await sendBatch()) return;
          ids.push(id);
          body += (body ? '<br>' : '') + line;
        }
        await sendBatch();
      } finally {
        draining = false;
      }
    },
  };
}

export const gameDiscoveries = discoveryOutbox();
export async function foundGame(platform, title, url) {
  if (process.env.DISCOVERY_NOTIFICATIONS === '0') return;
  try {
    await gameDiscoveries.add(platform, title, url);
  } catch (error) {
    console.warn(`Discovery outbox (${platform}): ${error.code || error.name}`);
  }
}
