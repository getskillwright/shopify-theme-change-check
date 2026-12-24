# Shopify Theme Change Check

A free Claude skill that answers one question before you ship a theme change: **will this wipe anything the merchant set up in the theme editor?**

Rename a setting from `title` to `heading`, update the Liquid to match, and the code is fine. The client's saved heading is not: Shopify treats a new setting ID as a new, empty setting. This skill compares your theme before and after a change with what the merchant has actually saved, and shows you what would go.

```text
THEME CHANGE CHECK: 2 to fix, 1 to test, 1 overwrite, 0 may look different, 1 low risk

WILL BE LOST OR BROKEN: fix or decide before release
- sections/image-banner.liquid: setting "image_height" no longer offers "large"
    templates/index.json [image_banner] = large
- sections/featured-collection.liquid: setting "title" is gone, possibly renamed to "heading"
    templates/index.json [featured_collection] = Holiday favourites

TEST ON AN UNPUBLISHED COPY: Shopify may reject or reset these
- sections/image-banner.liquid: schema is no longer strict JSON; look for a stray comma or comment

WOULD OVERWRITE LIVE EDITOR CONTENT: keep the live copy of these files
- templates/index.json: differs from the live theme
    sections.image_banner.blocks.heading.settings.heading: live = New Year sale: 20% off, this version = Candles poured by hand in Ohio

LOW RISK: removed, but the saved value was only the old default
- sections/featured-collection.liquid: setting "title" is gone, possibly renamed to "heading"
    templates/cart.json [featured-collection] = Featured collection
```

That is real output from an edited copy of Shopify's Dawn 15.4 theme. More in [examples/](examples/).

## How it fits with Theme Check

Run both. We made ten breaking edits to a copy of Dawn 15.4 and ran each tool on every one (Theme Check 4.2.0, default rules, December 2026):

| Breaking edit | Theme Check | This skill |
| --- | --- | --- |
| Section setting renamed | Yes | Yes, with the saved text |
| Block setting renamed | Yes | Yes, with the saved text |
| Block type removed | Yes | Yes |
| Section file deleted | Yes | Yes |
| Select option removed while in use | No | Yes |
| Range tightened below the saved value | No | Yes |
| Setting type changed | No | Yes |
| Block limit lowered below what's in use | No | Yes |
| Alternate template deleted | No | Yes |
| Global theme setting removed | No | Yes |

Theme Check looks at one version of the theme, so it can't see what changed. It also covers a great deal this skill doesn't, such as Liquid errors, translations and performance.

With a fresh copy of the live theme, the skill also lists edits the merchant made since you branched that your push would overwrite, like the New Year heading above.

## Install in Claude Code

```bash
git clone https://github.com/getskillwright/shopify-theme-change-check
mkdir -p ~/.claude/skills
cp -r shopify-theme-change-check/skills/shopify-theme-change-check ~/.claude/skills/
```

Then, in your theme's folder:

> Check this branch against the client's live theme before I push it.

You need Node 18 or newer. Shopify CLI is optional. Other agents that read `SKILL.md` files should work too, but we've only tested it with Claude.

## Use the script without AI

```bash
node skills/shopify-theme-change-check/scripts/theme-change-check.mjs ./before ./after --live ./live
```

Add `--json` for machine-readable output. It exits 0 when no saved content is at risk, 1 when something needs attention and 2 when it couldn't check everything, so it can block a pull request in CI.

## What it does with your data

It reads the theme folders you give it. The script has no dependencies, makes no network requests, needs no Shopify login and changes nothing.

## Limits

- It reads theme files, not the rendered page. Still open the preview.
- "Possibly renamed" is a guess from matching types, names and labels.
- App blocks and app embeds are skipped, because their settings belong to the app.
- A few type changes, such as text to inline rich text, are marked for testing because the result depends on the value.

Run the tests with `node --test`.

## More

Made by [Skillwright](https://getskillwright.com/?utm_source=github&utm_medium=readme&utm_campaign=theme-change-check), which makes AI skill packs for Shopify work. Found a miss or a false alarm? Open an issue with a small schema and template, and leave out client data.

MIT license. Not affiliated with Shopify.
