# The website

This folder builds https://smoffyy.github.io/open-quill/. It has nothing to do with the app itself: nobody who installs Open Quill runs it, and the app never connects to it.

| Page | Where its text comes from |
| --- | --- |
| Front page | `site/home.md` |
| A major release | `release/30/page.md`, then its part of `CHANGELOG.md` |
| A major release without a `page.md` | `release/30/notes.md`, then `CHANGELOG.md` |
| Every other release | `CHANGELOG.md` |

New releases appear by themselves. Only a major release can have a page of its own, and it does not need one.

## Make the page for a new major

1. Write its changes in `CHANGELOG.md`, as always, under a heading like `## [30.0.0] - TBD`.
2. Draft the page:

   ```shell
   npm run release:page -- --codename Name --photo "C:\path\to\photo.jpg"
   ```

   This creates `release/30/` with a `page.md` written from the changelog and the photo in two sizes. It never overwrites a file you have, except the photo when you pass a new one.
3. Run `npm run site`, open http://localhost:5174 and edit `release/30/page.md`. The page reloads as you save.

Until the heading in the changelog has a date, the page says "Next release". Merging into `main` publishes the site.

## Writing a page

A page is ordinary Markdown, so it also reads well on GitHub.

```markdown
---
summary: One sentence, shown on the front page and at the top of the page.
credit: Who took the photo.
---

## The first section

Text, **bold text**, lists, links and tables work as usual.

![What the picture shows](images/code.webp "The caption under it")
```

- Each `##` heading is a section and joins the contents list.
- The text in quotes after an image becomes its caption. `.mp4` and `.webm` files become a video.
- Put images in `release/30/images/`. If `code-dark.webp` is next to `code.webp`, the page shows it in the dark theme.
- In a table with three or more columns, the second one is highlighted.
- A code block can have a title: ` ```shell Docker `.
- A link such as `docs/docker.md` leads to that file on GitHub.

In `site/home.md`, `###` headings become a row of cards.

## The photo

Pick one with a calm or dark area on the left, where the title goes. It gets the grain, the day and night colors and a darker left side by itself. Use a photo you may publish, and add it to `CREDITS.md`.

To move the crop, add `release/30/images/hero.json`. Every value is optional:

```json
{ "focus": { "x": 0.5, "y": 0.4 }, "mirrored": false, "burn": 0.42, "wind": 0 }
```

`focus` is the part to keep in view, `burn` is how much the left side is darkened, and `wind` makes clouds drift at `1`.