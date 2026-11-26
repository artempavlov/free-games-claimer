import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { discoveryOutbox } from '../src/discovery-outbox.js';

async function setup(t) {
  const scratch = resolve('.tmp');
  await mkdir(scratch, { recursive: true });
  const dir = await mkdtemp(`${scratch}/outbox-`);
  t.after(() => rm(dir, { recursive: true }));
  return dir;
}

test('concurrent producers, failure retry and dedup across restarts', async t => {
  const dir = await setup(t);
  const second = discoveryOutbox(dir);
  const outbox = discoveryOutbox(dir);
  const url = 'https://example.com/game?a=1&b=2';
  await Promise.all([
    outbox.add('epic-games', 'Bread & Fred', url),
    second.add('epic-games', 'Bread and Fred', url),
    outbox.add('steam', 'Bread & Fred', url),
    outbox.add('steam', 'untrusted', 'javascript:alert(1)'),
  ]);
  let firstBody;
  await assert.rejects(outbox.flush(async body => {
    firstBody = body; throw Error('Offline');
  }), /Offline/);
  await second.flush(async body => {
    assert.equal(body, firstBody);
    assert.equal((body.match(/<a href=/g) || []).length, 2);
    assert.match(body, /a=1&amp;b=2/);
    assert.doesNotMatch(body, /untrusted/);
    return true;
  });
  const restarted = discoveryOutbox(dir);
  await restarted.add('epic-games', 'Bread and Fred', url);
  await restarted.flush(() => assert.fail('already sent'));
});

test('a later promotion can notify after 30 days without a sighting', async t => {
  const dir = await setup(t);
  const day = 86400_000;
  let clock = Date.now();
  const outbox = discoveryOutbox(dir, () => clock);
  const add = () => outbox.add('gog', 'Game', 'https://example.com/game');
  await add();
  await outbox.flush(() => true);
  clock += 29 * day;
  await add();
  await outbox.flush(() => assert.fail('active offer'));
  clock += 31 * day;
  await add();
  let calls = 0;
  await outbox.flush(() => {
    calls++; return true;
  });
  assert.equal(calls, 1);
});
