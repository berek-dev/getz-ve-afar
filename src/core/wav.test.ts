import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SPEECH_RATE, downsample, encodeWav, peakLevel } from './wav.ts';

test('speech is brought down to 16,000 samples a second by averaging', () => {
  const tone = new Float32Array(48_000).map((_, i) => (i % 3 === 0 ? 0.9 : 0));
  const out = downsample(tone, 48_000, SPEECH_RATE);
  assert.equal(out.length, 16_000);
  assert.ok(out.every((s) => Math.abs(s - 0.3) < 1e-6));
  // Never up
  assert.equal(downsample(tone, 16_000, 48_000), tone);
});

test('a WAV file: the header a player expects, then 16-bit samples', () => {
  const wav = encodeWav(new Float32Array([0, 1, -1, 0.5, 2]), SPEECH_RATE);
  const view = new DataView(wav.buffer);
  const text = (at: number, n: number) => String.fromCharCode(...wav.slice(at, at + n));
  assert.equal(wav.length, 44 + 10);
  assert.equal(text(0, 4), 'RIFF');
  assert.equal(text(8, 8), 'WAVEfmt ');
  assert.equal(view.getUint32(4, true), 36 + 10);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint32(24, true), 16_000);
  assert.equal(text(36, 4), 'data');
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => view.getInt16(44 + i * 2, true)), [0, 32767, -32768, 16384, 32767]);
  assert.ok(Math.abs(peakLevel(new Float32Array([0.1, -0.4, 0.2])) - 0.4) < 1e-6);
});
