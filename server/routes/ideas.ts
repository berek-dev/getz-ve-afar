/**
 * Sharing an idea: a link that shows its 3D model to anyone who has it (the public page /m/<token>), with the
 * business's name and phone and nothing else: no prices, no cut list, no other ideas. The page always shows the
 * newest version, so a change made after sending is seen at the next open. Only ideas can be shared this way; a
 * job's model reaches its client with the quote.
 */
import type { App } from '../types.ts';
import { parseId } from '../types.ts';
import { randomToken } from '../sql.ts';
import { outsideLayout } from '../../src/core/scene.ts';

export function registerIdeas(app: App): void {
  app.post('/jobs/:id/share', async (c) => {
    const id = parseId(c.req.param('id'));
    if (!id) return c.json({ error: 'bad id' }, 400);
    const job = await c.env.DB.prepare('SELECT idea, share_token FROM jobs WHERE id = ?').bind(id).first<{ idea: number; share_token: string | null }>();
    if (!job) return c.json({ error: 'not found' }, 404);
    if (job.idea !== 1) return c.json({ error: 'not_an_idea' }, 400);
    if (job.share_token) return c.json({ token: job.share_token });
    const token = randomToken(18);
    await c.env.DB.prepare('UPDATE jobs SET share_token = ? WHERE id = ?').bind(token, id).run();
    return c.json({ token }, 201);
  });

  /** Stops the link: whoever has it sees that it no longer opens */
  app.delete('/jobs/:id/share', async (c) => {
    const id = parseId(c.req.param('id'));
    if (!id) return c.json({ error: 'bad id' }, 400);
    const row = await c.env.DB.prepare('UPDATE jobs SET share_token = NULL WHERE id = ? RETURNING id').bind(id).first();
    if (!row) return c.json({ error: 'not found' }, 404);
    return c.json({ ok: true });
  });

  // --- Public (no login): the page the link opens
  app.get('/public/models/:token', async (c) => {
    const token = c.req.param('token');
    if (!/^[A-Za-z0-9_-]{20,}$/.test(token)) return c.json({ error: 'not found' }, 404);
    const db = c.env.DB;
    const job = await db.prepare('SELECT id, title, description FROM jobs WHERE share_token = ? AND idea = 1').bind(token).first<{ id: number; title: string; description: string | null }>();
    if (!job) return c.json({ error: 'not found' }, 404);
    const [model, settings] = await Promise.all([
      db.prepare('SELECT layout_json, created_at FROM job_models WHERE job_id = ? ORDER BY id DESC LIMIT 1').bind(job.id).first<{ layout_json: string; created_at: string }>(),
      db.prepare('SELECT business_name, business_phone FROM settings WHERE id = 1').first<{ business_name: string; business_phone: string | null }>(),
    ]);
    return c.json({
      title: job.title,
      description: job.description,
      business: { name: settings?.business_name ?? '', phone: settings?.business_phone ?? null },
      // The builder's own grid stays out: the page only draws the model
      model: model ? outsideLayout(JSON.parse(model.layout_json)) : null,
      updated_at: model?.created_at ?? null,
    });
  });
}
