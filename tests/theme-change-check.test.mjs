import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../skills/shopify-theme-change-check/scripts/theme-change-check.mjs', import.meta.url));

const base = () => ({
  hero: {
    name: 'Hero',
    max_blocks: 5,
    settings: [
      { type: 'header', content: 'Text' },
      { type: 'text', id: 'heading', label: 'Heading', default: 'Welcome' },
      { type: 'select', id: 'layout', label: 'Layout', default: 'left', options: [{ value: 'left' }, { value: 'full' }] },
      { type: 'range', id: 'padding', label: 'Padding', min: 0, max: 100, step: 4, default: 20 },
      { type: 'checkbox', id: 'show_line', label: 'Show line', default: false },
    ],
    blocks: [
      { type: 'button', name: 'Button', limit: 3, settings: [{ type: 'text', id: 'label', label: 'Label', default: 'Shop' }] },
      { type: '@theme' },
      { type: '@app' },
    ],
  },
  group: { name: 'Group', settings: [], blocks: [{ type: '@theme' }] },
  quote: { name: 'Quote', settings: [{ type: 'text', id: 'author', label: 'Author' }] },
  globals: [{ name: 'theme_info' }, { name: 'Brand', settings: [{ type: 'text', id: 'tagline', label: 'Tagline', default: '' }] }],
  heroLiquid: '<h1>{{ section.settings.heading }}</h1>',
  index: {
    sections: {
      main: {
        type: 'hero',
        settings: { heading: 'Candles made in Ohio', layout: 'full', padding: 40 },
        blocks: {
          b1: { type: 'button', settings: { label: 'Buy now' } },
          b2: { type: 'button', settings: { label: 'Shop' } },
          g1: { type: 'group', blocks: { q1: { type: 'quote', settings: { author: 'Dana' } } } },
          a1: { type: 'shopify://apps/reviews/blocks/stars/123', settings: { x: 1 } },
        },
        block_order: ['b1', 'b2', 'g1', 'a1'],
      },
    },
    order: ['main'],
  },
  settingsData: { current: { tagline: 'Slow burning' } },
  extraTemplate: true,
});

function writeTheme(theme) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'theme-'));
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  const schema = (s) => `{% schema %}\n${typeof s === 'string' ? s : JSON.stringify(s)}\n{% endschema %}`;
  if (theme.hero) write('sections/hero.liquid', `${theme.heroLiquid}\n${schema(theme.hero)}`);
  else write('sections/other.liquid', schema({ name: 'Other' }));
  if (theme.group) write('blocks/group.liquid', schema(theme.group));
  if (theme.locale) write('locales/en.default.schema.json', JSON.stringify(theme.locale));
  if (theme.quote) write('blocks/quote.liquid', schema(theme.quote));
  write('config/settings_schema.json', JSON.stringify(theme.globals));
  write('config/settings_data.json', JSON.stringify(theme.settingsData));
  write('templates/index.json', `/*\n * IMPORTANT: auto-generated "file" // by Shopify\n */\n${JSON.stringify(theme.index)}`);
  if (theme.noTemplates) fs.rmSync(path.join(root, 'templates'), { recursive: true });
  if (theme.liveOnly) write('templates/page.sale.json', '{"sections":{},"order":[]}');
  if (theme.extraTemplate && !theme.noTemplates) write('templates/product.gift.json', '{"sections":{},"order":[]}');
  return root;
}

function check(change, { live } = {}) {
  const after = base();
  change(after);
  const args = [script, writeTheme(base()), writeTheme(after), '--json'];
  if (live) {
    const theme = base();
    live(theme);
    args.push('--live', writeTheme(theme));
  }
  const run = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(run.stderr, '');
  return { code: run.status, ...JSON.parse(run.stdout) };
}
const setting = (theme, id) => theme.hero.settings.find((s) => s.id === id);
const kinds = (result, level = 'lost') => result.findings.filter((f) => f.level === level).map((f) => f.kind);

test('an unchanged theme passes', () => {
  const r = check(() => {});
  assert.deepEqual(r.findings, []);
  assert.equal(r.code, 0);
});

test('safe edits pass: new setting, new label, wider range, new option', () => {
  const r = check((t) => {
    t.hero.settings.push({ type: 'text', id: 'subheading', label: 'Subheading' });
    setting(t, 'heading').label = 'Title';
    setting(t, 'padding').max = 200;
    setting(t, 'layout').options.push({ value: 'right' });
  });
  assert.deepEqual(r.findings, []);
});

test('a renamed setting reports the saved value, the likely new id and the leftover Liquid', () => {
  const r = check((t) => { setting(t, 'heading').id = 'title'; });
  const f = r.findings.find((x) => x.kind === 'setting-removed');
  assert.equal(f.rename, 'title');
  assert.equal(f.places[0].value, 'Candles made in Ohio');
  assert.ok(kinds(r).includes('still-read'));
  assert.equal(r.code, 1);
});

test('a removed block setting separates custom values from saved defaults', () => {
  const r = check((t) => { t.hero.blocks[0].settings = []; });
  assert.deepEqual(kinds(r), ['setting-removed']);
  assert.deepEqual(kinds(r, 'default'), ['setting-removed']);
});

test('removed option, tighter range and changed type are reported', () => {
  const r = check((t) => {
    setting(t, 'layout').options.pop();
    setting(t, 'padding').max = 32;
    setting(t, 'heading').type = 'richtext';
  });
  assert.deepEqual(kinds(r).sort(), ['option-removed', 'range-changed', 'type-changed']);
});

test('a type change that can keep the value is marked for testing, not as lost', () => {
  const r = check((t) => { setting(t, 'heading').type = 'inline_richtext'; });
  assert.deepEqual(kinds(r), []);
  assert.deepEqual(kinds(r, 'verify'), ['type-changed']);
  assert.equal(r.code, 1);
});

test('a changed default is reported only where the merchant never set a value', () => {
  const r = check((t) => {
    setting(t, 'show_line').default = true;
    setting(t, 'heading').default = 'Hello';
  });
  assert.deepEqual(r.findings.map((f) => f.setting), ['show_line']);
  assert.equal(r.code, 0);
});

test('removed local block, nested theme block and lower limits are reported', () => {
  assert.deepEqual(kinds(check((t) => { t.hero.blocks.shift(); })), ['block-removed']);
  const nested = check((t) => { t.quote = null; });
  assert.equal(nested.findings[0].places[0].value.author, 'Dana');
  assert.deepEqual(kinds(check((t) => { t.hero.blocks[0].limit = 1; })), ['too-many-blocks']);
  assert.deepEqual(kinds(check((t) => { t.hero.max_blocks = 2; })), ['too-many-blocks']);
});

test('a nested theme block setting rename is reported', () => {
  const r = check((t) => { t.quote.settings[0].id = 'author_name'; });
  assert.equal(r.findings[0].rename, 'author_name');
});

test('removed section, template and global setting are reported', () => {
  assert.deepEqual(kinds(check((t) => { t.hero = null; })), ['section-removed']);
  assert.deepEqual(kinds(check((t) => { t.extraTemplate = false; })), ['template-removed']);
  assert.deepEqual(kinds(check((t) => { t.globals[1].settings = []; })), ['setting-removed']);
});

test('--live finds edits made after the copy and files that would overwrite them', () => {
  const r = check((t) => { setting(t, 'heading').id = 'title'; t.heroLiquid = ''; }, {
    live: (t) => { t.index.sections.main.settings.heading = 'Holiday sale'; },
  });
  assert.equal(r.findings.find((f) => f.kind === 'setting-removed').places[0].value, 'Holiday sale');
  assert.deepEqual(kinds(r, 'overwrite'), ['overwrite']);
  assert.deepEqual(r.findings.find((f) => f.level === 'overwrite').places.map((p) => [p.value, p.pushed]),
    [['Holiday sale', 'Candles made in Ohio']]);
});

test('a saved value equal to a translated default is low risk', () => {
  const before = base();
  before.locale = { hero: { heading: 'Candles made in Ohio' } };
  setting(before, 'heading').default = 't:hero.heading';
  const after = structuredClone(before);
  after.hero.settings = after.hero.settings.filter((s) => s.id !== 'heading');
  after.heroLiquid = '';
  const run = spawnSync(process.execPath, [script, writeTheme(before), writeTheme(after), '--json'], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(run.stdout).findings.map((f) => f.level), ['default']);
});

test('a new trailing comma in a schema is flagged', () => {
  const r = check((t) => { t.hero = JSON.stringify(t.hero).replace(/\]\}$/, ',]}'); });
  assert.deepEqual(kinds(r, 'verify'), ['schema-json']);
});

test('a template made in the live editor is protected from a push', () => {
  const r = check(() => {}, { live: (t) => { t.liveOnly = true; } });
  assert.deepEqual(r.findings.map((f) => [f.level, f.kind]), [['overwrite', 'template-only-live']]);
});

test('a repo without JSON templates is not reported as deleting them', () => {
  const r = check((t) => { t.noTemplates = true; setting(t, 'heading').id = 'title'; }, { live: () => {} });
  assert.ok(!r.findings.some((f) => f.kind.startsWith('template-')));
  assert.ok(kinds(r).includes('setting-removed'));
});

test('a schema that cannot be read is never reported as a pass', () => {
  const r = check((t) => { t.hero = '{ "name": '; });
  assert.equal(r.code, 2);
  assert.match(r.problems[0], /hero\.liquid/);
});

test('a wrong folder gives a clear error', () => {
  const run = spawnSync(process.execPath, [script, os.tmpdir(), os.tmpdir()], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /not a theme folder/);
});
