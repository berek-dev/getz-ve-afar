/** Integration: dictation recordings written out by Gemini (faked), and what the route refuses. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeGemini, routes, testDb } from '../testing/harness.ts';
import { MAX_AUDIO_CHARS, registerAi } from './ai.ts';

const recording = { mime: 'audio/wav', data: 'UklGR'.padEnd(4000, 'A') };

test('a recording comes back as text; silence as no text', async () => {
  const api = routes(registerAi as never, { DB: testDb(), GEMINI_API_KEY: 'test' });
  const google = fakeGemini(['"שער כפול, עמודים 80/80/3"', '']);
  try {
    const said = await api.call('POST', '/ai/transcribe', { audio: recording });
    assert.equal(said.status, 200);
    assert.deepEqual(await said.json(), { text: 'שער כפול, עמודים 80/80/3' });
    // The recording went to Google as audio, with the instructions
    const sent = JSON.parse(google.calls[0].body) as { contents: { parts: { text?: string; inlineData?: { mimeType: string } }[] }[] };
    assert.equal(sent.contents[0].parts[1].inlineData?.mimeType, 'audio/wav');
    assert.match(sent.contents[0].parts[0].text ?? '', /Hebrew/);
    const quiet = await api.call('POST', '/ai/transcribe', { audio: recording });
    assert.deepEqual(await quiet.json(), { text: '' });
  } finally {
    google.restore();
  }
});

test('the route refuses what is not a short WAV recording, and waits for a key', async () => {
  const api = routes(registerAi as never, { DB: testDb(), GEMINI_API_KEY: 'test' });
  assert.equal((await api.call('POST', '/ai/transcribe', { audio: { mime: 'audio/mp4', data: recording.data } })).status, 400);
  assert.equal((await api.call('POST', '/ai/transcribe', { audio: { mime: 'audio/wav', data: 'AAAA' } })).status, 400);
  const long = await api.call('POST', '/ai/transcribe', { audio: { mime: 'audio/wav', data: 'A'.repeat(MAX_AUDIO_CHARS + 1) } });
  assert.deepEqual(await long.json(), { error: 'audio_too_long' });
  const off = routes(registerAi as never, { DB: testDb() });
  assert.equal((await off.call('POST', '/ai/transcribe', { audio: recording })).status, 503);
});
