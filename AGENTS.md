# AGENTS.md — Blog Authoring & Build Contract (`mettafore.github.io`)

Personal research blog for Luv Suneja. Pure Markdown compiled by a zero-dependency Node.js script (`build.mjs`) into static HTML/CSS/JS under `dist/`, deployed via GitHub Actions Pages (`.github/workflows/pages.yml`).

For prose voice, cold-reader clarity, and research rigor, follow the global `luv-research-voice` skill (zero em-dashes, zero parenthetical stuffing, zero unintroduced terms or numbers, plain verbs). This file locks down the **technical and stylistic contract** of the blog itself so every post renders consistently across threads and assistants.

---

## 1. Build & Local Preview

- Build: `node build.mjs` (Node 18+, zero npm packages).
- Output: `dist/` (gitignored; never commit `dist/`).
- Local preview: `python3 -m http.server 4324 --directory dist`.
- Iterate locally without committing micro-edits. Wait for the user's explicit **"ship"** before committing and pushing.

---

## 2. Post Frontmatter Contract

Create each post at `content/posts/<slug>.md` with YAML frontmatter:

```yaml
---
slug: know-when-to-fold
number: "02"
title: "Main Title: Clear Subtitle Question?"
summary: "Two-line plain-English summary shown on the Home Index card."
subtitle: "Full 2-to-4 sentence hero opener shown at the top of the post page."
tag: "Biomolecular Co-Folding"
date: "2026-12-01"
dateDisplay: "1 Dec 2026"
updatedDisplay: "16 Dec 2026"
readTime: "24 min read"
repo: "https://github.com/mettafore/know-when-to-fold"
repoLabel: "mettafore/know-when-to-fold"
ogImage: "https://mettafore.github.io/assets/figures/dark/fig1_same_score_different_meaning.png"
stat1Value: "88% → 38%"
stat1Label: "Short uppercase label"
stat1Sub: "Plain-English explanation of the number."
stat2Value: "..."
stat2Label: "..."
stat2Sub: "..."
stat3Value: "..."
stat3Label: "..."
stat3Sub: "..."
---
```

Rules:
- **`number`:** Two-digit chronological sequence starting at `"01"` for the oldest published post (`01`, `02`, `03`...). The Home Index sorts newest-first (`date` descending), so the top post always carries the highest number.
- **`summary` vs `subtitle`:** Always provide a crisp 2-line `summary` when `subtitle` is longer than 2 sentences, so Home Index cards stay balanced.
- **`readTime`:** Estimate honestly at ~220–260 words/minute (`word_count / 240`, rounded).
- **`stat1..3`:** Optional. Include only for empirical essays with headline numbers; omit on conceptual essays.

---

## 3. Standardized Citations & References (STRICT)

`build.mjs` parses citations to generate **interactive `[N]` pills, hover popovers, and in-flow Tufte margin notes**. Every post with references MUST follow this exact syntax:

1. **Section heading:** Always `## References` at the very bottom of the post (never `## Sources`, `## Further Reading`, or unheaded link lists).
2. **Reference list format:** Numbered backticked brackets, authors, italicized title, venue + year, and short clickable link text:
   ```markdown
   ## References

   - `[1]` Abramson et al. *Accurate structure prediction of biomolecular interactions with AlphaFold 3.* Nature (2024).
   - `[2]` Li, Cen, Huang, Wang & Song. *Size-Generalizable RNA Structure Evaluation by Exploring Hierarchical Geometries.* ICLR (2025), [PDF](https://proceedings.iclr.cc/paper_files/paper/2025/file/691fe5a436d53e23c08fbbb2da529617-Paper-Conference.pdf).
   ```
   - Never put a bare raw URL as visible text if a short label (`arXiv:2102.09844`, `doi:...`, `PDF`, `GitHub`) is cleaner.
   - Every `[N]` listed under `## References` must be cited at least once in the body, and every inline `` `[N]` `` in the body must exist in `## References`.
3. **Inline citations:** Wrap citation numbers in backticks: `` `[1]` `` or `` `[1, 2]` ``. `build.mjs` only converts backticked `[N]` when every `N` exists in `## References` (so code arrays like `` `[0, 1]` `` are never misparsed as citations).

---

## 4. Headings, Lists, Tables & Math

- **H2 (`##`) sections:** Keep casing consistent across a post (prefer sentence case). Either number all core body sections (`## 1. ...`, `## 2. ...`) or leave all unnumbered (`build.mjs` auto-numbers unnumbered posts `01`, `02`, ... in the Contents rail).
- **Ordered lists (`1.`, `2.`, `3.`):** Blank lines between numbered items and 2-space indented sub-bullets are supported.
- **Tables:** Standard GitHub-flavored Markdown pipe tables. Keep column headers concise so 5–7 column tables never clip on desktop.
- **Math:** Use `\(...\)` for inline math and `$$` on its own lines for display equations. KaTeX loads automatically only on posts containing math.

---

## 5. Dual-Theme Figures

The blog supports **Dark (Dusk `#100F0E`)** and **Light (Paper `#FAF8F3`)** themes and swaps figures live on toggle.

- Every figure MUST exist in **both** directories with the **exact same filename**:
  - `assets/figures/dark/<filename>.png` (dark background `#100F0E`, light axes/labels)
  - `assets/figures/light/<filename>.png` (light/white background, dark axes/labels)
- Embed in Markdown as a standalone line: `![Descriptive alt text](<filename>.png)`.
- `build.mjs` automatically reads PNG dimensions (`width`/`height`) from the dark asset to prevent layout shift and wraps the image in a numbered `Figure N` gallery frame.

---

## 6. UI Chrome & Layout Guardrails

- **Do not break the Tufte 2-column stage:** `.tufte-note` floats right inside `.prose`, and `.gallery-fig`, `.table-wrap`, `.sec-h2`, and `.section-rule` use `clear: both` so wide figures and tables never collide with margin notes.
- **Keep the reading-size slider (`--read-scale`) intact:** New reading text styles should scale with `calc(<px> * var(--read-scale))`; keep chrome (`.topbar`, `.data-table`) fixed so large text sizes never break layout.
- **Keep favicon and brand mark unified:** Both use `MARK_BAR` (`viewBox="4 2 26 26"`).

---

## 7. Pre-Ship Checklist

Before pushing any new or edited post to `main`:
1. `node build.mjs` completes with zero errors and prints the expected post count.
2. Every figure referenced in Markdown exists in both `assets/figures/dark/` and `assets/figures/light/`.
3. Every inline `` `[N]` `` resolves to a `- `[N]`` entry under `## References` (no phantom or unused citations).
4. Post checked visually in both Dark and Light modes on localhost, including mobile width and max reading-size slider.
