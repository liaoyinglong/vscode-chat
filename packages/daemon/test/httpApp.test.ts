import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from '@effect/vitest';
import { Effect } from 'effect';
import { makeHttpTestClient } from './helpers/httpApp.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const WEBUI_DIST_ASSETS_DIR = path.resolve(TEST_DIR, '..', '..', 'webui', 'dist', 'assets');

describe('HTTP router edge cases', () => {
  it.effect('clears dune_token cookie on POST /api/auth/logout', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const client = yield* makeHttpTestClient();
        const res = yield* client.request('/api/auth/logout', { method: 'POST' });

        expect(res.status).toBe(200);
        expect(yield* client.readJson(res)).toEqual({ ok: true });
        const setCookie = res.headers.get('set-cookie') ?? '';
        expect(setCookie).toContain('dune_token=');
        expect(setCookie).toMatch(/Max-Age=0/i);
        expect(res.headers.get('cache-control')).toBe('no-store');
      })
    )
  );

  it.effect('serves static dashboard assets with MIME type and blocks traversal', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const client = yield* makeHttpTestClient();
        const assets = fs.readdirSync(WEBUI_DIST_ASSETS_DIR);
        const jsAsset = assets.find((f) => f.endsWith('.js'));
        expect(jsAsset).toBeDefined();

        const jsRes = yield* client.request(`/dashboard/assets/${jsAsset}`);
        expect(jsRes.status).toBe(200);
        expect(jsRes.headers.get('content-type')).toContain('javascript');
        expect(jsRes.headers.get('cache-control')).toBe('public, max-age=300');

        const missingAsset = yield* client.request('/dashboard/assets/does-not-exist.js');
        expect(missingAsset.status).toBe(404);

        const traversalRaw = yield* client.request('/dashboard/../package.json');
        expect(traversalRaw.status).toBe(404);

        const traversalEncoded = yield* client.request('/dashboard/%2e%2e/package.json');
        expect(traversalEncoded.status).toBe(404);
      })
    )
  );

  it.effect('rejects invalid query parameters on GET /api/sessions/:id with 400', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const client = yield* makeHttpTestClient();

        for (const query of ['?full=abc', '?full=false', '?raw=0']) {
          const res = yield* client.request(`/api/sessions/sess-1${query}`);
          expect(res.status).toBe(400);
        }
      })
    )
  );

  it.effect('rejects malformed JSON and schema-invalid bodies on POST routes with 400', () =>
    Effect.scoped(
      Effect.gen(function* () {
        const client = yield* makeHttpTestClient({
          isLanEnabled: () => true,
          isValidToken: (t) => t === 'valid-tok',
        });

        const malformedPair = yield* client.request('/api/auth/pair', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{not-json',
        });
        expect(malformedPair.status).toBe(400);

        const blankTokenPair = yield* client.postJson('/api/auth/pair', { token: '   ' });
        expect(blankTokenPair.status).toBe(400);

        const malformedSend = yield* client.request('/api/sessions/sess-1/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{bad',
        });
        expect(malformedSend.status).toBe(400);

        const emptyMessageSend = yield* client.postJson('/api/sessions/sess-1/send', {
          message: '',
        });
        expect(emptyMessageSend.status).toBe(400);

        const badHopSend = yield* client.postJson('/api/sessions/sess-1/send', {
          message: 'hi',
          hop: 0,
        });
        expect(badHopSend.status).toBe(400);
      })
    )
  );
});
