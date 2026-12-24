#!/usr/bin/env node
// Compares two versions of a Shopify theme and lists the merchant's saved
// editor content that the new version would drop, reset or overwrite.
// Read-only. No dependencies, no network, no Shopify login. Node 18+.
import fs from 'node:fs';
import path from 'node:path';

const USAGE = `Usage: node theme-change-check.mjs <before> <after> [--live <dir>] [--json]

  before   theme folder as it is today
  after    theme folder with the change
  --live   fresh download of the live theme, if "before" may be out of date
  --json   print JSON instead of text

Exit codes: 0 no saved content at risk, 1 fix, test or decide first, 2 could not check everything`;

class InputError extends Error {}

// ---------- reading files ----------

// Shopify writes a comment header into JSON files and tolerates trailing commas.
function parseJson(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      const start = i++;
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      out += text.slice(start, ++i);
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === ',' && /^(\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*)*[}\]]/.test(text.slice(i + 1, i + 2000))) {
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return JSON.parse(out.replace(/^\uFEFF/, ''));
}

function listFiles(root, dir, ext, deep = false) {
  const base = path.join(root, dir);
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base, { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return deep ? listFiles(root, rel, ext, true) : [];
    return entry.name.endsWith(ext) ? [rel] : [];
  });
}

function isStrictJson(text) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

function loadTheme(root, label, problems) {
  if (!fs.existsSync(path.join(root, 'sections')) && !fs.existsSync(path.join(root, 'templates'))) {
    throw new InputError(`${root} is not a theme folder (no sections/ or templates/ inside)`);
  }
  const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
  const json = (rel) => {
    try {
      return parseJson(read(rel));
    } catch (error) {
      problems.push(`${label}: ${rel} could not be read (${error.message})`);
      return null;
    }
  };

  // Defaults such as "t:sections.hero.settings.title.default" live in the schema locale file.
  const localeFile = listFiles(root, 'locales', '.default.schema.json')[0];
  const locale = localeFile ? json(localeFile) : null;
  const translate = (value) => {
    if (typeof value !== 'string' || !value.startsWith('t:')) return value;
    const text = value.slice(2).split('.').reduce((node, key) => node?.[key], locale);
    return typeof text === 'string' ? text : value;
  };
  const indexSettings = (list) => new Map((Array.isArray(list) ? list : [])
    .filter((s) => s?.id)
    .map((s) => [s.id, 'default' in s ? { ...s, default: translate(s.default) } : s]));

  const liquid = new Map();
  for (const dir of ['layout', 'sections', 'blocks', 'snippets', 'templates']) {
    for (const rel of listFiles(root, dir, '.liquid', dir === 'templates')) liquid.set(rel, read(rel));
  }

  const schemas = (dir) => {
    const map = new Map();
    for (const rel of listFiles(root, dir, '.liquid')) {
      const match = liquid.get(rel).match(/\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema\s*-?%\}/);
      let schema = {};
      if (match) {
        try {
          schema = parseJson(match[1]);
        } catch (error) {
          problems.push(`${label}: schema in ${rel} could not be read (${error.message})`);
          schema = null;
        }
      }
      map.set(path.basename(rel, '.liquid'), schema && {
        file: rel,
        strict: !match || isStrictJson(match[1]),
        settings: indexSettings(schema.settings),
        maxBlocks: schema.max_blocks,
        // An entry with a name or settings is defined here; otherwise it points to /blocks.
        localBlocks: new Map((schema.blocks ?? [])
          .filter((b) => b?.type && (b.name || b.settings))
          .map((b) => [b.type, { settings: indexSettings(b.settings), limit: b.limit }])),
        accepts: new Set((schema.blocks ?? []).map((b) => b?.type)),
      });
    }
    return map;
  };

  const data = new Map();
  for (const rel of [...listFiles(root, 'templates', '.json', true), ...listFiles(root, 'sections', '.json')]) {
    data.set(rel, json(rel));
  }
  const has = (rel) => fs.existsSync(path.join(root, rel));
  const globals = has('config/settings_schema.json') ? json('config/settings_schema.json') : [];
  return {
    liquid,
    data,
    sections: schemas('sections'),
    blocks: schemas('blocks'),
    globals: globals && indexSettings(globals.flatMap((group) => group?.settings ?? [])),
    settingsData: has('config/settings_data.json') ? json('config/settings_data.json') : null,
    templates: new Set([...listFiles(root, 'templates', '.json', true), ...listFiles(root, 'templates', '.liquid', true)]),
  };
}

// ---------- comparing ----------

const isBlank = (v) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
const same = (a, b) => canonical(a) === canonical(b);
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

// Lists each saved value that differs, so the report can name what a push would replace.
function changedValues(live, pushed, file, at = []) {
  if (same(live, pushed)) return [];
  const isObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
  if (!isObject(live) || !isObject(pushed)) return [{ file, path: at.join('.'), value: live ?? null, pushed: pushed ?? null }];
  return [...new Set([...Object.keys(live), ...Object.keys(pushed)])]
    .flatMap((key) => changedValues(live[key], pushed[key], file, [...at, key]));
}

const TEXT_TYPES = new Set(['text', 'textarea', 'html', 'liquid']);
const OPTION_TYPES = new Set(['select', 'radio']);
function typeChangeIsSafe(from, to) {
  if (from === to) return true;
  if (OPTION_TYPES.has(from) && OPTION_TYPES.has(to)) return true;
  return TEXT_TYPES.has(from) && ['textarea', 'html'].includes(to);
}

// Shopify resets a saved value that is not valid for the new type. Only the
// clear cases are called lost; the rest need a test on an unpublished copy.
const BLOCK_TAG = /<(p|ul|ol|h[1-6])[\s>]/i;
function valueIsInvalidFor(type, value) {
  if (type === 'checkbox') return typeof value !== 'boolean';
  if (type === 'range' || type === 'number') return typeof value !== 'number';
  if (type === 'richtext') return !BLOCK_TAG.test(String(value));
  if (type === 'inline_richtext') return BLOCK_TAG.test(String(value));
  return typeof value !== 'string' && !type.endsWith('_list');
}

function likelyRename(id, oldSetting, before, after) {
  const words = (s) => new Set(String(s).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  let best = null;
  for (const [newId, s] of after) {
    if (before.has(newId) || s.type !== oldSetting.type) continue;
    const a = words(id);
    const b = words(newId);
    const shared = [...a].filter((w) => b.has(w)).length;
    const score = (s.label && s.label === oldSetting.label ? 2 : 0) + shared / Math.max(a.size, b.size);
    if (score >= 0.5 && (!best || score > best.score)) best = { id: newId, score };
  }
  return best?.id ?? null;
}

function compare(before, after, live, liveGiven) {
  const found = new Map();
  const add = (level, kind, where, message, place, extra = {}) => {
    const key = `${level}|${kind}|${where}|${message}`;
    if (!found.has(key)) found.set(key, { level, kind, where, message, places: [], ...extra });
    found.get(key).places.push(place);
  };

  function checkSettings(saved, oldDefs, newDefs, where, place) {
    for (const [id, value] of Object.entries(saved ?? {})) {
      const was = oldDefs.get(id);
      if (!was || isBlank(value)) continue; // unknown before the change too, or nothing to lose
      const now = newDefs.get(id);
      const customised = !same(value, was.default);
      if (!now) {
        const rename = likelyRename(id, was, oldDefs, newDefs);
        add(customised ? 'lost' : 'default', 'setting-removed', where,
          `setting "${id}" is gone${rename ? `, possibly renamed to "${rename}"` : ''}`,
          { ...place, value }, { setting: id, rename });
        continue;
      }
      if (!typeChangeIsSafe(was.type, now.type)) {
        add(valueIsInvalidFor(now.type, value) ? 'lost' : 'verify', 'type-changed', where, `setting "${id}" changed from ${was.type} to ${now.type}`,
          { ...place, value }, { setting: id });
      } else if (OPTION_TYPES.has(now.type) && !(now.options ?? []).some((o) => String(o.value) === String(value))) {
        if ((was.options ?? []).some((o) => String(o.value) === String(value))) {
          add('lost', 'option-removed', where, `setting "${id}" no longer offers "${value}"`,
            { ...place, value }, { setting: id });
        }
      } else if (now.type === 'range' && typeof value === 'number') {
        const outside = (d) => value < d.min || value > d.max ||
          Math.abs((value - d.min) / (d.step ?? 1) - Math.round((value - d.min) / (d.step ?? 1))) > 1e-6;
        if (outside(now) && !outside(was)) {
          add('lost', 'range-changed', where,
            `setting "${id}" now only allows ${now.min} to ${now.max} in steps of ${now.step ?? 1}`,
            { ...place, value }, { setting: id });
        }
      }
    }
    for (const [id, was] of oldDefs) {
      const now = newDefs.get(id);
      if (now && saved?.[id] === undefined && !same(was.default, now.default)) {
        add('look', 'default-changed', where,
          `setting "${id}" default changed from ${JSON.stringify(was.default) ?? 'none'} to ${JSON.stringify(now.default) ?? 'none'}`,
          place, { setting: id });
      }
    }
  }

  const blockDef = (theme, owner, type) => owner?.localBlocks.get(type) ?? theme.blocks.get(type);
  const accepts = (owner, type) =>
    owner.localBlocks.has(type) || owner.accepts.has(type) || (owner.accepts.has('@theme') && !type.startsWith('_'));

  function checkBlocks(blocks, oldOwner, newOwner, where, place) {
    const entries = Object.entries(blocks ?? {});
    const visible = entries.filter(([, b]) => b?.type && !b.disabled);
    if (newOwner.maxBlocks && visible.length > newOwner.maxBlocks &&
        !(oldOwner.maxBlocks && visible.length > oldOwner.maxBlocks)) {
      add('lost', 'too-many-blocks', where, `now allows ${newOwner.maxBlocks} blocks`,
        { ...place, value: `${visible.length} blocks in use` });
    }
    for (const [type, limitNow] of [...newOwner.localBlocks].map(([t, d]) => [t, d.limit])) {
      const used = visible.filter(([, b]) => b.type === type).length;
      const limitWas = oldOwner.localBlocks.get(type)?.limit;
      if (limitNow && used > limitNow && !(limitWas && used > limitWas)) {
        add('lost', 'too-many-blocks', where, `now allows ${limitNow} "${type}" block${limitNow === 1 ? '' : 's'}`,
          { ...place, value: `${used} in use` });
      }
    }
    for (const [id, block] of entries) {
      if (!block?.type || block.type.startsWith('shopify://') || block.type === '@app') continue;
      const was = blockDef(before, oldOwner, block.type);
      if (!was) continue;
      const here = { ...place, block: id, hidden: place.hidden || !!block.disabled };
      const now = blockDef(after, newOwner, block.type);
      if (now === null) continue; // unreadable schema, already reported
      if (!now || (!block.static && accepts(oldOwner, block.type) && !accepts(newOwner, block.type))) {
        add('lost', 'block-removed', where, `block type "${block.type}" is gone`,
          { ...here, value: block.settings }, { block: block.type });
        continue;
      }
      const local = newOwner.localBlocks.has(block.type);
      checkSettings(block.settings, was.settings, now.settings,
        local ? `${where} > ${block.type} block` : `blocks/${block.type}.liquid`, here);
      if (block.blocks && was.localBlocks && now.localBlocks) {
        checkBlocks(block.blocks, was, now, `blocks/${block.type}.liquid`, here);
      }
    }
  }

  function checkSection(section, type, place) {
    const was = before.sections.get(type);
    if (!was) return;
    const now = after.sections.get(type);
    if (now === null) return;
    if (!now) {
      add('lost', 'section-removed', `sections/${type}.liquid`, 'section is gone but still in use',
        { ...place, value: section.settings });
      return;
    }
    checkSettings(section.settings, was.settings, now.settings, now.file, place);
    checkBlocks(section.blocks, was, now, now.file, place);
  }

  for (const [file, json] of live.data) {
    if (!json?.sections) continue;
    // Context files such as product.context.b2b.json hold partial overrides of a parent file.
    const parent = live.data.get(file.replace(/\.context\.[^/]*\.json$/, '.json'));
    for (const [id, section] of Object.entries(json.sections)) {
      const type = section?.type ?? parent?.sections?.[id]?.type;
      if (type) checkSection(section, type, { file, section: id, hidden: !!section.disabled });
    }
  }

  const stored = live.settingsData?.current;
  const current = typeof stored === 'string' ? live.settingsData.presets?.[stored] : stored;
  if (current && before.globals && after.globals) {
    const { sections, blocks, content_for_index: _order, ...settings } = current;
    checkSettings(settings, before.globals, after.globals, 'config/settings_schema.json',
      { file: 'config/settings_data.json' });
    for (const [id, section] of Object.entries(sections ?? {})) {
      if (section?.type) {
        checkSection(section, section.type, { file: 'config/settings_data.json', section: id, hidden: !!section.disabled });
      }
    }
  }

  // Some repos leave the merchant's JSON templates out on purpose; that is not a deletion.
  const keepsTemplates = [...after.templates].some((rel) => rel.endsWith('.json'));
  for (const rel of keepsTemplates ? live.templates : []) {
    const twin = rel.endsWith('.json') ? rel.replace(/\.json$/, '.liquid') : rel.replace(/\.liquid$/, '.json');
    if (after.templates.has(rel) || after.templates.has(twin)) continue;
    if (before.templates.has(rel) || before.templates.has(twin)) {
      add('lost', 'template-removed', rel, 'template is missing from the new version', { file: rel });
    } else {
      add('overwrite', 'template-only-live', rel, 'exists only on the live theme, so a push without --nodelete deletes it', { file: rel });
    }
  }

  for (const dir of ['sections', 'blocks']) {
    for (const [name, now] of after[dir]) {
      if (now && !now.strict && before[dir].get(name)?.strict) {
        add('verify', 'schema-json', now.file, 'schema is no longer strict JSON; look for a stray comma or comment', { file: now.file });
      }
    }
  }

  // A half-finished rename: Liquid still reads a setting the change took out of the schema.
  const strip = (s) => s.replace(/\{%-?\s*schema\s*-?%\}[\s\S]*?\{%-?\s*endschema\s*-?%\}/g, '')
    .replace(/\{%-?\s*comment\s*-?%\}[\s\S]*?\{%-?\s*endcomment\s*-?%\}/g, '');
  for (const [rel, source] of after.liquid) {
    const code = strip(source);
    const name = path.basename(rel, '.liquid');
    const owner = rel.startsWith('sections/') ? 'section' : rel.startsWith('blocks/') ? 'block' : null;
    if (owner) {
      const was = before[`${owner}s`].get(name);
      const now = after[`${owner}s`].get(name);
      if (was && now) {
        for (const id of was.settings.keys()) {
          if (!now.settings.has(id) && new RegExp(`(?<![\\w.])${owner}\\.settings\\.${id}(?![\\w-])`).test(code)) {
            add('lost', 'still-read', rel, `Liquid still reads ${owner}.settings.${id}, which the schema no longer has`, { file: rel });
          }
        }
      }
    }
    if (before.globals && after.globals) {
      for (const id of before.globals.keys()) {
        if (!after.globals.has(id) && new RegExp(`(?<![\\w.])settings\\.${id}(?![\\w-])`).test(code)) {
          add('lost', 'still-read', rel, `Liquid still reads settings.${id}, which settings_schema.json no longer has`, { file: rel });
        }
      }
    }
  }

  // Pushing these files replaces what the merchant saved in the editor.
  if (liveGiven) {
    for (const [rel, json] of live.data) {
      if (json && after.data.get(rel) && !same(json, after.data.get(rel))) {
        for (const place of changedValues(json, after.data.get(rel), rel)) {
          add('overwrite', 'overwrite', rel, 'differs from the live theme', place);
        }
      }
    }
    if (live.settingsData && after.settingsData && !same(live.settingsData, after.settingsData)) {
      const rel = 'config/settings_data.json';
      for (const place of changedValues(live.settingsData, after.settingsData, rel)) {
        add('overwrite', 'overwrite', rel, 'differs from the live theme', place);
      }
    }
  }
  return [...found.values()];
}

// ---------- printing ----------

const GROUPS = [
  ['lost', 'WILL BE LOST OR BROKEN: fix or decide before release'],
  ['verify', 'TEST ON AN UNPUBLISHED COPY: Shopify may reject or reset these'],
  ['overwrite', 'WOULD OVERWRITE LIVE EDITOR CONTENT: keep the live copy of these files'],
  ['look', 'MAY LOOK DIFFERENT: the merchant never set these, and the default changed'],
  ['default', 'LOW RISK: removed, but the saved value was only the old default'],
];
function short(value) {
  if (value === undefined) return '';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  const flat = text.replace(/\s+/g, ' ');
  return ` = ${flat.length > 70 ? `${flat.slice(0, 67)}...` : flat}`;
}

function print(findings, problems, notes) {
  const count = (level) => findings.filter((f) => f.level === level).length;
  console.log(`THEME CHANGE CHECK: ${count('lost')} to fix, ${count('verify')} to test, ${count('overwrite')} overwrite, ${count('look')} may look different, ${count('default')} low risk`);
  for (const [level, title] of GROUPS) {
    const group = findings.filter((f) => f.level === level).sort((a, b) => b.places.length - a.places.length);
    if (!group.length) continue;
    console.log(`\n${title}`);
    for (const f of group) {
      console.log(`- ${f.where}: ${f.message}`);
      if (['template-removed', 'template-only-live', 'still-read', 'schema-json'].includes(f.kind)) continue;
      for (const p of f.places.slice(0, 5)) {
        if (level === 'overwrite') {
          console.log(`    ${p.path}: live${short(p.value)}, this version${short(p.pushed)}`);
          continue;
        }
        const at = [p.section, p.block].filter(Boolean).join(' / ');
        console.log(`    ${p.file}${at ? ` [${at}]` : ''}${p.hidden ? ' (hidden)' : ''}${short(p.value)}`);
      }
      if (f.places.length > 5) console.log(`    and ${f.places.length - 5} more`);
    }
  }
  if (problems.length) {
    console.log('\nCOULD NOT CHECK');
    for (const p of problems) console.log(`- ${p}`);
  }
  for (const n of notes) console.log(`\nNote: ${n}`);
}

function main(argv) {
  const args = [...argv];
  if (args.includes('--help') || args.includes('-h')) {
    console.log(USAGE);
    return 0;
  }
  const asJson = args.includes('--json');
  const rest = args.filter((a) => a !== '--json');
  let liveDir = null;
  const at = rest.indexOf('--live');
  if (at >= 0) {
    [, liveDir] = rest.splice(at, 2);
    if (!liveDir) throw new InputError('--live needs a folder');
  }
  if (rest.length !== 2 || rest.some((a) => a.startsWith('--'))) throw new InputError(USAGE);

  const problems = [];
  const before = loadTheme(rest[0], 'before', problems);
  const after = loadTheme(rest[1], 'after', problems);
  const live = liveDir ? loadTheme(liveDir, 'live', problems) : before;
  const findings = compare(before, after, live, !!liveDir);
  const notes = [];
  if (!liveDir) notes.push('saved content was read from "before". If the merchant has used the theme editor since that copy was made, run again with --live.');
  if (![...live.data.values()].some((d) => d?.sections) && !live.settingsData) {
    problems.push('no saved content found: the folder has no JSON templates or config/settings_data.json');
  }
  if (asJson) console.log(JSON.stringify({ findings, problems, notes }, null, 2));
  else print(findings, problems, notes);
  if (problems.length) return 2;
  return findings.some((f) => ['lost', 'verify', 'overwrite'].includes(f.level)) ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof InputError)) throw error;
  console.error(error.message);
  process.exitCode = 2;
}
