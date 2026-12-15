# Luv Suneja · Research Monographs

Personal research blog (`mettafore.github.io`) built with zero dependencies from pure Markdown.

## Local Preview

```bash
node build.mjs
python3 -m http.server 4321 --directory dist
```

Then open `http://localhost:4321`.

## Publishing a New Post

1. Add a Markdown file to `content/posts/<slug>.md` with YAML frontmatter.
2. Put matching light and dark figures in `assets/figures/light/` and `assets/figures/dark/`.
3. Push to `main` — `.github/workflows/pages.yml` builds and deploys automatically once the repo is public (or on GitHub Pro).
