---
name: shopify-theme-change-check
description: Check a Shopify theme change against the merchant's saved theme editor content before it ships. Use when reviewing a theme pull request, branch or edit, updating a theme to a new version, or before pushing or publishing a theme, to find saved text, options, blocks and templates that the change would drop, reset or overwrite.
---

# Shopify Theme Change Check

A theme change can pass Theme Check, look fine on a development theme, and still reset a client's homepage heading. Merchant content is stored under setting IDs, block types and file names. Shopify treats a changed setting ID as a removal, and resets a value the new version no longer allows ([Shopify's theme update rules](https://shopify.dev/docs/storefronts/themes/store/success/updates)).

This skill compares the theme before and after the change, using what the merchant has actually saved. It only reads files. Never push, publish or edit a live theme as part of this check.

## 1. Get the folders

- **before**: the theme as it is today.
- **after**: the theme with the change.
- **live** (use it whenever you can): a fresh download of the live theme. Merchants keep editing after a branch is cut, so the copy in git is often stale.

For a branch, export the base without touching the working tree:

```bash
BEFORE=$(mktemp -d) && git archive "$(git merge-base origin/main HEAD)" | tar -x -C "$BEFORE"
```

Use the repository's real base branch, and drop `origin/` if there is no remote. The working tree is **after**.

For the live theme, ask before connecting to the client's store, then download into an empty folder:

```bash
LIVE=$(mktemp -d) && shopify theme pull --live --store <store>.myshopify.com --path "$LIVE"
```

No store access? Ask for the theme file from Online Store > Themes > Download theme file, and unzip it. If neither is possible, continue without `--live` and say in the report that recent editor changes were not checked.

## 2. Run the check

```bash
node <this skill's folder>/scripts/theme-change-check.mjs "$BEFORE" . --live "$LIVE"
```

It needs Node 18 or newer and nothing else. Exit code 0 means no saved content is at risk, 1 means something needs a fix, a test or a decision, 2 means part of the theme could not be checked. Never report exit code 2 as a pass.

If Shopify CLI is installed, also run `shopify theme check` on both folders and report only the new offenses. The two overlap a little; neither replaces the other. If it isn't installed, list that under NOT CHECKED.

## 3. Read the change yourself

The script compares saved data with schemas. It can't judge code. Read the diff for:

- **App hooks.** Apps find the page by class, ID, form and event. Look for removed or renamed selectors, `{% render %}` lines for app snippets, `@app` block support, and cart or variant events.
- **Metafields.** A changed namespace or key prints nothing and raises no error.
- **Settings read through snippets.** A renamed setting may still be read in a snippet the section renders. Search for the old ID.
- **Confirmed renames.** The script says "possibly renamed". Check the diff before you repeat it as fact.

## 4. Fix it the cheap way

| Finding | Default fix |
| --- | --- |
| Setting renamed | Put the old `id` back and change only the `label`. Merchants see the label, never the ID. |
| Option, block type or section removed | Keep it until no template uses it. |
| Range tightened | Keep the old limits, or agree the new value with the client. |
| Setting type changed | Add a new setting beside the old one, or test on an unpublished copy with the client's data. |
| Default changed | Restore the old default. Put the new look in a preset, which only affects newly added sections. |
| Live file would be overwritten | Bring the live version into the branch first. With `shopify theme push`, `--ignore` also leaves it out. A Git branch connected to the theme has no such flag, so update the branch. |
| Template exists only on the live theme | Pull it into the branch, or use `shopify theme push --nodelete`. |
| Schema no longer strict JSON | Remove the stray comma or comment. |

If the removal is intended, list each value that will be lost so someone can re-enter it. Offer fixes; apply them only when asked.

## 5. Report

```
THEME CHANGE CHECK: <branch or version>
Verdict: SAFE TO SHIP | FIX FIRST | CLIENT DECISION NEEDED

MUST FIX
1. <what the client would see>, for example: The homepage heading "Holiday favourites" would go back to the default.
   Cause: <file and setting>. Fix: <one line>.

CLIENT DECISION
- <what changes, in the client's words, and the choice>

ALSO NOTICED
- <default changes and code review notes, most visible first>

NOT CHECKED
- <no live copy, unreadable files, anything skipped>
```

- Overwritten live content goes under MUST FIX. Use CLIENT DECISION only when the removal looks intended.
- Lead with what a shopper or the client would see, then the code.
- Quote the saved value. "Homepage heading resets" is weaker than the heading itself.
- Say SAFE TO SHIP only when the exit code is 0, the diff has been read, and NOT CHECKED holds nothing that could change the answer.
- This is a check of theme files. It doesn't replace opening the preview.
