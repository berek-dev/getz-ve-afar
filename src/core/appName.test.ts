import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { APP_NAME } from './appName.ts';

const root = new URL('../../', import.meta.url);

test('the app has one name: login screen, browser tab and home screen agree', () => {
  const html = readFileSync(new URL('index.html', root), 'utf8');
  assert.match(html, new RegExp(`<title>${APP_NAME}</title>`));
  assert.match(html, new RegExp(`name="apple-mobile-web-app-title" content="${APP_NAME}"`));
  const manifest = JSON.parse(readFileSync(new URL('public/manifest.webmanifest', root), 'utf8')) as { name: string; short_name: string };
  assert.equal(manifest.name, APP_NAME);
  assert.ok(manifest.short_name.length <= 12, 'the label under the icon is short');
  assert.ok(APP_NAME.startsWith(manifest.short_name) || manifest.short_name === APP_NAME);
});
