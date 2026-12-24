# Example: a tidy-up branch on Dawn 15.4

The branch renamed a setting in `featured-collection` (schema and Liquid), dropped the "Large" banner height and raised a padding limit. After the branch was cut, the client changed the homepage banner heading on the live theme.

## Script output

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

## The report Claude wrote from it (shortened)

```text
THEME CHANGE CHECK: tidy-up
Verdict: FIX FIRST

MUST FIX
1. The homepage banner heading "New Year sale: 20% off" would go back to "Candles poured by hand in Ohio".
   Cause: the client changed it on the live theme after your copy was made, so templates/index.json in the repo is stale.
   Fix: copy the live templates/index.json into the branch.
2. The homepage collection heading "Holiday favourites" would go back to the default, "Featured collection".
   Cause: sections/featured-collection.liquid renames the setting "title" to "heading".
   Fix: put the ID back to "title" in the schema and in both Liquid references. To change the wording in the editor, change only the label.
3. The homepage banner would get shorter: "Large" would drop to "Medium".
   Cause: sections/image-banner.liquid removes the "large" option, and the homepage has it saved.
   Fix: put the "large" option back.
4. The same edit left a trailing comma in the image-banner schema.
   Fix: restoring "large" removes the problem.

ALSO NOTICED
- Rich text: the maximum top padding goes from 100 to 120. This is safe; the client's saved value is 40.

NOT CHECKED
- Shopify CLI is not installed here, so shopify theme check was not run.
- Nothing was opened in a preview.
```
