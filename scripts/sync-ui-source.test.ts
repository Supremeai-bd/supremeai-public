import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syncUiSource } from './sync-ui-source.ts';
import { EN_DICT } from '../src/locales/en.ts';

const env = {
  SUPABASE_URL: 'https://db.example.test/',
  SUPABASE_SERVICE_ROLE_KEY: 'test-only-key',
};
test('missing configuration makes no request', async () => {
  let calls = 0;
  await assert.rejects(
    syncUiSource({}, async () => {
      calls++;
      return Response.json({});
    })
  );
  assert.equal(calls, 0);
});
test('rejected write is not reported as a successful deployment sync', async () => {
  let calls = 0;
  await assert.rejects(
    syncUiSource(env, async () => {
      calls++;
      return new Response('', { status: 403 });
    }),
    /write rejected/
  );
  assert.equal(calls, 1);
});
test('a silent write failure is caught by readback', async () => {
  let calls = 0;
  await assert.rejects(
    syncUiSource(env, async () => {
      calls++;
      return Response.json(calls === 1 ? {} : [{ translations: { newChat: 'stale' } }]);
    }),
    /mismatch/
  );
});
test('writes the existing English asset only and verifies all keys regardless of JSON key order', async () => {
  let calls = 0;
  await syncUiSource(env, async (_url, init) => {
    calls++;
    if (calls === 1) {
      assert.equal(init?.method, 'POST');
      const row = JSON.parse(String(init?.body));
      assert.equal(row.lang_code, 'en');
      assert.deepEqual(row.translations, EN_DICT);
    }
    return Response.json(
      calls === 1 ? {} : [{ translations: Object.fromEntries(Object.entries(EN_DICT).reverse()) }]
    );
  });
  assert.equal(calls, 2);
});
