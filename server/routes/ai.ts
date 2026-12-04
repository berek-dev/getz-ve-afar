/**
 * POST /api/ai/lines – draft BOQ lines from a dictated description. POST /api/ai/transcribe – dictation: a short
 * recording (WAV) written out as Hebrew text, for phones whose browser can't do it (an iPhone app on the home
 * screen). Off until GEMINI_API_KEY is set.
 */
import type { App } from '../types.ts';
import { parseId } from '../types.ts';
import { RESPONSE_SCHEMA, SYSTEM_PROMPT, sanitizeDraft, userPrompt } from '../ai.ts';
import { aiErrorCode, geminiText } from '../gemini.ts';
import type { PriceListEntry } from '../ai.ts';

/** Dictation recordings: 16-bit mono WAV at 16 kHz, up to about two minutes (base64) */
const AUDIO_TYPES = ['audio/wav', 'audio/x-wav'];
export const MAX_AUDIO_CHARS = 5_500_000;

const TRANSCRIBE = `Write down what is said in this recording, word for word, in Hebrew script, as one plain paragraph.
Numbers as digits. A size said as three numbers ("שישים על ארבעים על שתיים") is written 60/40/2.
Keep words said in English (Gemini, Claude) in English. Add only the punctuation the speech implies.
Reply with the text only: no quotes, no notes. If nothing is said, reply with nothing.`;

export function registerAi(app: App): void {
  app.post('/ai/transcribe', async (c) => {
    if (!c.env.GEMINI_API_KEY) return c.json({ error: 'ai_not_configured' }, 503);
    const body = await c.req.json<{ audio?: { mime?: unknown; data?: unknown } | null }>().catch(() => ({}) as { audio?: null });
    const audio = body.audio && typeof body.audio.data === 'string' && typeof body.audio.mime === 'string' && AUDIO_TYPES.includes(body.audio.mime) ? body.audio : null;
    if (!audio || (audio.data as string).length < 200) return c.json({ error: 'bad_audio' }, 400);
    if ((audio.data as string).length > MAX_AUDIO_CHARS) return c.json({ error: 'audio_too_long' }, 400);
    try {
      const reply = await geminiText(c.env, {
        contents: [{ role: 'user', parts: [{ text: TRANSCRIBE }, { inlineData: { mimeType: 'audio/wav', data: audio.data as string } }] }],
        temperature: 0,
        thinking: 'minimal',
      });
      return c.json({ text: reply.trim().replace(/^["'״]+|["'״]+$/g, '').trim() });
    } catch (e) {
      // Nothing said comes back as an empty answer: that is no text, not a failure
      if (e instanceof Error && e.message === 'ai_empty') return c.json({ text: '' });
      return c.json({ error: aiErrorCode(e) }, e instanceof Error && e.message === 'ai_not_configured' ? 503 : 502);
    }
  });


  app.post('/ai/lines', async (c) => {
    if (!c.env.GEMINI_API_KEY) return c.json({ error: 'ai_not_configured' }, 503);
    const body = await c.req.json<{ job_id?: unknown; text?: unknown }>();
    const jobId = parseId(String(body.job_id ?? ''));
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 3000) : '';
    if (!jobId) return c.json({ error: 'bad id' }, 400);
    if (text.length < 5) return c.json({ error: 'text_too_short' }, 400);

    const db = c.env.DB;
    const job = await db.prepare('SELECT title, kind, description FROM jobs WHERE id = ?').bind(jobId).first<{
      title: string;
      kind: string;
      description: string | null;
    }>();
    if (!job) return c.json({ error: 'not found' }, 404);
    const [{ results: list }, settings] = await Promise.all([
      db
        .prepare('SELECT id, name, unit, category, unit_cost, stock_length_mm FROM elements WHERE active = 1 ORDER BY category, family, name LIMIT 800')
        .all<PriceListEntry>(),
      db.prepare('SELECT hourly_rate FROM settings WHERE id = 1').first<{ hourly_rate: number }>(),
    ]);

    try {
      const reply = await geminiText(c.env, {
        system: SYSTEM_PROMPT,
        contents: [{ role: 'user', parts: [{ text: userPrompt(job, text, list) }] }],
        schema: RESPONSE_SCHEMA,
      });
      let raw: unknown;
      try {
        raw = JSON.parse(reply);
      } catch {
        return c.json({ error: 'ai_bad_output' }, 502);
      }
      return c.json(sanitizeDraft(raw, list, settings?.hourly_rate ?? 0));
    } catch (e) {
      return c.json({ error: aiErrorCode(e) }, e instanceof Error && e.message === 'ai_not_configured' ? 503 : 502);
    }
  });
}
