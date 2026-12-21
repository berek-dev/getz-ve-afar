/** Integration: an idea's share link shows its newest model and the business, nothing else, until it is stopped. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routes, testDb } from '../testing/harness.ts';
import { registerIdeas } from './ideas.ts';

test('a shared idea opens with its newest model; the link can be stopped', async () => {
  const db = testDb();
  db.sqlite.exec(`
    UPDATE settings SET business_name = 'עסק לדוגמה', business_phone = '050-0000000' WHERE id = 1;
    INSERT INTO jobs (title, description, idea) VALUES ('פרגולה', 'רעיון לחצר', 1);
    INSERT INTO jobs (title) VALUES ('עבודה של לקוח');
    INSERT INTO job_models (job_id, layout_json, mode, source) VALUES (1, '{"title":"ישן","members":[]}', 'new', 'builder'), (1, '{"title":"חדש","members":[],"design":{"grid":{}}}', 'edit', 'builder');
  `);
  const api = routes(registerIdeas as never, { DB: db });

  // A client's job can't be shared this way
  assert.equal((await api.call('POST', '/jobs/2/share')).status, 400);
  const made = await api.call('POST', '/jobs/1/share');
  assert.equal(made.status, 201);
  const { token } = (await made.json()) as { token: string };
  assert.match(token, /^[A-Za-z0-9_-]{20,}$/);
  // Asking again gives the same link
  assert.equal(((await (await api.call('POST', '/jobs/1/share')).json()) as { token: string }).token, token);

  const page = (await (await api.call('GET', `/public/models/${token}`)).json()) as Record<string, unknown>;
  assert.equal(page.title, 'פרגולה');
  assert.deepEqual(page.business, { name: 'עסק לדוגמה', phone: '050-0000000' });
  // The newest version, without the builder's grid
  assert.deepEqual(page.model, { title: 'חדש', members: [] });

  assert.equal((await api.call('DELETE', '/jobs/1/share')).status, 200);
  assert.equal((await api.call('GET', `/public/models/${token}`)).status, 404);
  assert.equal((await api.call('GET', '/public/models/short')).status, 404);
});
