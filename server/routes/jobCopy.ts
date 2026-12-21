/**
 * A copy of a job, to try things on without touching the real one or to start a similar job: its details, price
 * lines and every model version (the approval moves to the matching copy). Photos, quotes, payments, visits and the
 * schedule stay with the original; a photo shared by two jobs would be deleted from storage with either of them.
 *
 * The copy can change kind (`as`): an idea shown to a customer who wants it becomes a job, with that customer's
 * details (the idea stays, to show others); a job's model becomes an idea to show other customers, with nothing of
 * the client's (no client, address, notes, description or price lines), only the title and the model.
 */
import type { App } from '../types.ts';
import { parseId } from '../types.ts';
import { normalizePhone } from '../elements.ts';

interface CopyBody {
  as?: unknown;
  title?: unknown;
  client_name?: unknown;
  client_phone?: unknown;
  site_address?: unknown;
}

const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

export function registerJobCopy(app: App): void {
  app.post('/jobs/:id/copy', async (c) => {
    const id = parseId(c.req.param('id'));
    if (!id) return c.json({ error: 'bad id' }, 400);
    const body = await c.req.json<CopyBody>().catch(() => ({}) as CopyBody);
    if (body.as !== undefined && body.as !== 'job' && body.as !== 'idea') return c.json({ error: 'invalid as' }, 400);
    const db = c.env.DB;
    const job = await db
      .prepare('SELECT title, kind, client_id, site_address, description, site_notes, model_approved_id, idea FROM jobs WHERE id = ?')
      .bind(id)
      .first<{
        title: string;
        kind: string;
        client_id: number | null;
        site_address: string | null;
        description: string | null;
        site_notes: string | null;
        model_approved_id: number | null;
        idea: number;
      }>();
    if (!job) return c.json({ error: 'not found' }, 404);
    const toIdea = body.as === 'idea' || (body.as === undefined && job.idea === 1);
    const changes = body.as !== undefined && (body.as === 'idea') !== (job.idea === 1);

    let row: { id: number } | null;
    if (toIdea) {
      // An idea keeps nothing that identifies the client
      const title = text(body.title, 120) ?? (changes ? job.title : `${job.title} (עותק)`);
      row = await db
        .prepare("INSERT INTO jobs (title, kind, description, idea) VALUES (?, ?, ?, 1) RETURNING id")
        .bind(title, job.kind, job.idea === 1 ? job.description : null)
        .first<{ id: number }>();
    } else {
      let clientId = job.client_id;
      if (changes) {
        // An idea becoming a job: the customer typed with it
        const phone = normalizePhone(body.client_phone);
        if (phone === 'invalid') return c.json({ error: 'invalid phone' }, 400);
        const name = text(body.client_name, 120);
        clientId = name
          ? ((await db.prepare('INSERT INTO clients (name, phone) VALUES (?, ?) RETURNING id').bind(name, phone).first<{ id: number }>())?.id ?? null)
          : null;
      }
      const title = text(body.title, 120) ?? (changes ? job.title : `${job.title} (עותק)`);
      const address = changes ? text(body.site_address, 200) : job.site_address;
      row = await db
        .prepare('INSERT INTO jobs (title, kind, client_id, site_address, description, site_notes) VALUES (?, ?, ?, ?, ?, ?) RETURNING id')
        .bind(title, job.kind, clientId, address, job.description, changes ? null : job.site_notes)
        .first<{ id: number }>();
    }
    if (!row) return c.json({ error: 'not created' }, 500);
    const copy = row.id;

    const models = db
      .prepare(
        `INSERT INTO job_models (job_id, layout_json, request, mode, source, created_at)
         SELECT ?, layout_json, request, mode, source, created_at FROM job_models WHERE job_id = ? ORDER BY id`,
      )
      .bind(copy, id);
    const lines = db
      .prepare(
        `INSERT INTO job_items (job_id, element_id, group_name, description, quantity, unit, unit_cost, length_mm, pieces, source, sort_order)
         SELECT ?, element_id, group_name, description, quantity, unit, unit_cost, length_mm, pieces, source, sort_order
           FROM job_items WHERE job_id = ? ORDER BY sort_order, id`,
      )
      .bind(copy, id);
    // A job's price lines are its client's business: an idea made from it starts without them
    await db.batch(toIdea && job.idea !== 1 ? [models] : [lines, models]);

    // The approved version is the same one in the copy: versions were copied in order
    if (job.model_approved_id != null && !toIdea) {
      const ids = async (jobId: number) =>
        (await db.prepare('SELECT id FROM job_models WHERE job_id = ? ORDER BY id').bind(jobId).all<{ id: number }>()).results.map((r) => r.id);
      const [from, to] = await Promise.all([ids(id), ids(copy)]);
      const at = from.indexOf(job.model_approved_id);
      if (at >= 0 && to[at] != null) await db.prepare('UPDATE jobs SET model_approved_id = ? WHERE id = ?').bind(to[at], copy).run();
    }
    return c.json({ id: copy, idea: toIdea }, 201);
  });
}
