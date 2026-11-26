import assert from 'node:assert/strict';
import test from 'node:test';
import { parseFgfMirror } from '../src/fgf-bluesky.js';

test('accepts recent game announcements only from the official account', () => {
  const now = Date.parse('2026-11-26T17:00:00Z');
  const text = '[Steam] (game) Dungeon Forge is free! See the /r/FreeGameFindings thread below.\n\n#FGF #FreeGameFindings #Free\n\nhttps://redd.it/1y5yymy';
  const row = (overrides = {}, handle = 'freegamefindings.bsky.social') => ({ post: { author: { handle }, record: { text, createdAt: '2026-11-26T11:30:23Z', ...overrides } } });
  assert.deepEqual(parseFgfMirror([
    row(),
    row({ text: text.replace('(game)', '(DLC)') }),
    row({ createdAt: '2026-11-20T00:00:00Z' }),
    row({ text: text.replace('redd.it', 'redd.it.example.org') }),
    row({}, 'other.bsky.social'),
    { ...row(), reason: {} },
  ], now), [{ title: '[Steam] Dungeon Forge', url: 'https://www.reddit.com/r/FreeGameFindings/comments/1y5yymy/' }]);
});
