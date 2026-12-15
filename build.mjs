import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const POSTS_DIR = path.join(ROOT, 'content', 'posts');
const ASSETS_DIR = path.join(ROOT, 'assets');
const DIST_DIR = path.join(ROOT, 'dist');

function parseFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!m) return { meta: {}, body: raw };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    meta[key] = val;
  }
  return { meta, body: m[2] };
}

function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function slugify(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function extractReferences(md) {
  const refs = {};
  const refSection = md.split(/^## References\s*$/m)[1];
  if (!refSection) return refs;
  for (const line of refSection.split(/\r?\n/)) {
    const m = line.match(/^\-\s+`?\[(\d+)\]`?\s+(.+)$/);
    if (m) refs[m[1]] = m[2].trim();
  }
  return refs;
}

function renderInline(text, refs = {}, isRefSection = false) {
  // Protect inline code spans first
  const codeSlots = [];
  let s = text.replace(/`([^`]+)`/g, (_, code) => {
    // Convert `[5]` or `[5, 8]` citation spans outside References into interactive citation pills
    if (!isRefSection && /^\[\d+(?:,\s*\d+)*\]$/.test(code)) {
      const nums = code.slice(1, -1).split(',').map(x => x.trim());
      const pills = nums.map(n => `<a href="#ref-${n}" class="cite-ref" data-ref="${n}">[${n}]</a>`).join('');
      const idx = codeSlots.push(pills) - 1;
      return `\u0000CODE${idx}\u0000`;
    }
    const idx = codeSlots.push(`<code>${escapeHtml(code)}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });

  s = escapeHtml(s);
  // Markdown links [label](url)
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer" class="ext-link">$1</a>');
  // Bold + italic
  s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');

  // Restore code / citation slots
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeSlots[Number(i)]);
  return s;
}

function renderMarkdown(md, refs) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  const toc = [];
  let i = 0;
  let inRefSection = false;
  let figNum = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^---+\s*$/.test(line.trim())) {
      out.push('<hr class="section-rule" />');
      i++;
      continue;
    }

    // Headings
    const hMatch = line.match(/^(#{2,3})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const rawTitle = hMatch[2].trim();
      const id = slugify(rawTitle);
      if (level === 2) {
        inRefSection = rawTitle.toLowerCase() === 'references';
        const numMatch = rawTitle.match(/^(\d+)\.\s+(.+)$/);
        const tocNum = numMatch ? numMatch[1].padStart(2, '0') : (inRefSection ? 'RF' : '··');
        const shortTitle = (numMatch ? numMatch[2] : rawTitle).split(':')[0].slice(0, 26);
        toc.push({ id, num: tocNum, label: shortTitle });
        out.push(`<h2 id="${id}" class="sec-h2">${renderInline(rawTitle, refs, false)}</h2>`);
      } else {
        out.push(`<h3 id="${id}" class="sec-h3">${renderInline(rawTitle, refs, false)}</h3>`);
      }
      i++;
      continue;
    }

    // Standalone Image -> Wide Dual-Theme Gallery Figure
    const imgMatch = line.trim().match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      figNum++;
      const alt = imgMatch[1].trim();
      const filename = path.basename(imgMatch[2].trim());
      const darkSrc = `../../assets/figures/dark/${filename}`;
      const lightSrc = `../../assets/figures/light/${filename}`;
      out.push(`
<figure class="gallery-fig">
  <div class="gallery-fig-head">
    <span class="mono-kicker">Figure ${figNum}</span>
    <span class="fig-title">${escapeHtml(alt)}</span>
  </div>
  <div class="gallery-fig-frame">
    <img class="theme-img" src="${darkSrc}" data-dark="${darkSrc}" data-light="${lightSrc}" alt="${escapeHtml(alt)}" loading="lazy" />
  </div>
</figure>`);
      i++;
      continue;
    }

    // Markdown Table
    if (line.trim().startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) {
      const parseRow = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const headers = parseRow(line);
      const aligns = parseRow(lines[i + 1]).map(c => c.endsWith(':') && c.startsWith(':') ? 'center' : (c.endsWith(':') ? 'right' : 'left'));
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      const ths = headers.map((h, idx) => `<th style="text-align:${aligns[idx]}">${renderInline(h, refs, inRefSection)}</th>`).join('');
      const trs = rows.map(r => {
        const tds = r.map((c, idx) => `<td style="text-align:${aligns[idx]}">${renderInline(c, refs, inRefSection)}</td>`).join('');
        return `<tr>${tds}</tr>`;
      }).join('\n');
      out.push(`<div class="table-wrap"><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`);
      continue;
    }

    // Unordered list (including nested 3-space sub-bullets)
    if (/^\s*-\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*-\s+/.test(lines[i])) {
        const m = lines[i].match(/^(\s*)-\s+(.+)$/);
        const indent = m[1].length;
        const content = m[2];
        if (inRefSection) {
          const rm = content.match(/^`?\[(\d+)\]`?\s+(.+)$/);
          if (rm) {
            items.push(`<li id="ref-${rm[1]}" class="ref-item"><span class="ref-num">[${rm[1]}]</span><span>${renderInline(rm[2], refs, true)}</span></li>`);
          } else {
            items.push(`<li>${renderInline(content, refs, true)}</li>`);
          }
        } else {
          items.push(`<li${indent >= 2 ? ' class="sub-item"' : ''}>${renderInline(content, refs, false)}</li>`);
        }
        i++;
      }
      out.push(`<ul class="${inRefSection ? 'ref-list' : 'prose-list'}">${items.join('\n')}</ul>`);
      continue;
    }

    // Ordered list (with optional indented sub-bullets inside an item)
    if (/^\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        const mainText = lines[i].replace(/^\d+\.\s+/, '');
        i++;
        const subs = [];
        while (i < lines.length && /^\s{2,}-\s+/.test(lines[i])) {
          subs.push(`<li>${renderInline(lines[i].replace(/^\s+-\s+/, ''), refs, false)}</li>`);
          i++;
        }
        const subHtml = subs.length ? `<ul class="prose-sublist">${subs.join('\n')}</ul>` : '';
        items.push(`<li>${renderInline(mainText, refs, false)}${subHtml}</li>`);
      }
      out.push(`<ol class="prose-olist">${items.join('\n')}</ol>`);
      continue;
    }

    // Paragraph
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^#{2,3}\s+/.test(lines[i]) &&
      !/^---+\s*$/.test(lines[i].trim()) &&
      !/^!\[/.test(lines[i].trim()) &&
      !/^\s*-\s+/.test(lines[i]) &&
      !/^\d+\.\s+/.test(lines[i]) &&
      !(lines[i].trim().startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim()))
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    out.push(`<p>${renderInline(paraLines.join(' '), refs, inRefSection)}</p>`);
  }

  return { html: out.join('\n\n'), toc };
}

const SHARED_CSS = `
:root {
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --serif: 'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, Cambria, serif;
  --sans: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', Arial, sans-serif;
  --mono: 'SF Mono', ui-monospace, Menlo, Monaco, Consolas, monospace;
}

/* Default: Spatial Dusk (Architectural Lighting) */
html, html[data-theme="dusk"] {
  --bg: #100F0E;
  --surface: #171513;
  --surface-elev: #1F1C19;
  --ink: #EDE8DF;
  --ink-soft: #D6CFC3;
  --muted: #9A9286;
  --faint: #6E675E;
  --rule: #2A2622;
  --accent: #D8A775;
  --accent-soft: rgba(216, 167, 117, 0.12);
  --spot-a: rgba(216, 167, 117, 0.11);
  --spot-b: rgba(180, 122, 68, 0.04);
}

/* Toggle: Archival Paper (E-Ink Monograph) */
html[data-theme="light"] {
  --bg: #FAF8F3;
  --surface: #F2EEE5;
  --surface-elev: #EBE5D9;
  --ink: #1C1A17;
  --ink-soft: #312E29;
  --muted: #666057;
  --faint: #968E83;
  --rule: #E2DBD0;
  --accent: #9A5222;
  --accent-soft: rgba(154, 82, 34, 0.09);
  --spot-a: rgba(186, 120, 62, 0.075);
  --spot-b: rgba(154, 82, 34, 0.03);
}

* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--ink);
  font-family: var(--serif);
  -webkit-font-smoothing: antialiased;
  transition: background-color 220ms var(--ease-out), color 220ms var(--ease-out);
}
a { color: inherit; }

/* Top Navigation Bar */
.topbar {
  position: sticky;
  top: 0;
  z-index: 30;
  border-bottom: 1px solid var(--rule);
  background: color-mix(in srgb, var(--bg) 88%, transparent);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}
.topbar-inner {
  max-width: 1120px;
  margin: 0 auto;
  padding: 13px 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  text-decoration: none;
  font-family: var(--sans);
  font-size: 12px;
  font-weight: 500;
  letter-spacing: 0.22em;
  text-transform: uppercase;
}
.topbar-right {
  display: flex;
  align-items: center;
  gap: 20px;
}
.nav-links {
  display: flex;
  align-items: center;
  gap: 18px;
  font-family: var(--sans);
  font-size: 12px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--muted);
}
.nav-links a { text-decoration: none; transition: color 150ms var(--ease-out); }
.nav-links a:hover, .nav-links a.active { color: var(--ink); }

.theme-toggle {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--rule);
  border-radius: 5px;
  background: var(--surface);
}
.theme-btn {
  border: 0;
  background: transparent;
  color: var(--muted);
  font-family: var(--sans);
  font-size: 11.5px;
  font-weight: 500;
  padding: 4px 10px;
  border-radius: 3px;
  cursor: pointer;
  transition: transform 140ms var(--ease-out), background-color 160ms var(--ease-out), color 160ms var(--ease-out);
}
.theme-btn:active { transform: scale(0.96); }
.theme-btn.active { background: var(--ink); color: var(--bg); }

/* Zone 1: Architectural Hero (trimmed ~25% vertical padding so numerals + prose start fast) */
.hero-zone {
  border-bottom: 1px solid var(--rule);
  background-image:
    radial-gradient(760px 360px at 80% 6%, var(--spot-a), transparent 72%),
    radial-gradient(500px 260px at 16% 18%, var(--spot-b), transparent 70%);
}
.hero-inner {
  max-width: 1040px;
  margin: 0 auto;
  padding: 44px 24px 36px;
}
.mono-kicker {
  font-family: var(--mono);
  font-size: 11.5px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--accent);
}
.hero-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  margin-bottom: 18px;
}
.hero-meta .sep { color: var(--faint); }
.hero-meta .dim { color: var(--muted); }
.hero-title {
  font-family: var(--serif);
  font-size: clamp(32px, 4.4vw, 52px);
  line-height: 1.09;
  letter-spacing: -0.025em;
  font-weight: 400;
  margin: 0 0 18px;
  max-width: 19ch;
  text-wrap: balance;
}
.hero-sub-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 24px;
  align-items: end;
  padding-bottom: 26px;
  border-bottom: 1px solid var(--rule);
}
.hero-subtitle {
  margin: 0;
  font-size: 19px;
  line-height: 1.55;
  color: var(--muted);
  max-width: 58ch;
}
.hero-links {
  text-align: right;
  font-family: var(--mono);
  font-size: 12px;
  color: var(--muted);
  line-height: 1.7;
}
.hero-links a { color: var(--accent); text-decoration: none; border-bottom: 1px dotted var(--accent); }

/* Giant Editorial Numeral Strip */
.stats-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 28px;
  padding-top: 26px;
}
.stat-val {
  font-family: var(--serif);
  font-size: clamp(28px, 3vw, 40px);
  line-height: 1.05;
  letter-spacing: -0.02em;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}
.stat-val.accent { color: var(--accent); }
.stat-label {
  font-family: var(--mono);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.12em;
  color: var(--muted);
  margin-top: 8px;
}
.stat-sub {
  font-family: var(--sans);
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--muted);
  margin: 4px 0 0;
}

/* Zone 2: Scroll-Revealed Left Rail + Tufte Prose + Right Margin Citation Panel */
.essay-shell {
  max-width: 1160px;
  margin: 0 auto;
  padding: 48px 24px 80px;
  display: grid;
  grid-template-columns: 168px minmax(0, 680px) 224px;
  gap: 0 36px;
  align-items: start;
}

/* Left Wayfinding Rail */
.wayfinder {
  position: sticky;
  top: 82px;
  opacity: 0;
  transform: translateX(-6px);
  pointer-events: none;
  transition: opacity 220ms var(--ease-out), transform 220ms var(--ease-out);
}
.wayfinder.visible {
  opacity: 1;
  transform: translateX(0);
  pointer-events: auto;
}
.wf-title {
  font-family: var(--mono);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.16em;
  color: var(--faint);
  margin-bottom: 12px;
}
.wf-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.wf-link {
  display: flex;
  align-items: baseline;
  gap: 8px;
  text-decoration: none;
  font-family: var(--sans);
  font-size: 12px;
  line-height: 1.35;
  color: var(--faint);
  transition: color 150ms var(--ease-out);
}
.wf-link:hover, .wf-link.active { color: var(--ink); }
.wf-link.active { font-weight: 500; }
.wf-link.active .wf-num { color: var(--accent); }
.wf-num { font-family: var(--mono); font-size: 11px; flex-shrink: 0; }
.wf-prog {
  margin-top: 22px;
  padding-top: 14px;
  border-top: 1px solid var(--rule);
}
.wf-prog-row {
  display: flex;
  justify-content: space-between;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--faint);
  margin-bottom: 6px;
}
.wf-prog-track { height: 2px; background: var(--rule); border-radius: 99px; overflow: hidden; }
.wf-prog-fill { height: 100%; width: 5%; background: var(--accent); }

/* Center Prose Column */
.prose {
  min-width: 0;
  font-size: 18.5px;
  line-height: 1.78;
  color: var(--ink-soft);
}
.prose p { margin: 0 0 1.25em; }
.prose strong { color: var(--ink); font-weight: 600; }
.prose code {
  font-family: var(--mono);
  font-size: 0.84em;
  color: var(--ink);
  background: var(--surface);
  padding: 1px 5px;
  border-radius: 3px;
}
.prose .ext-link {
  color: var(--accent);
  text-decoration: none;
  border-bottom: 1px dotted var(--accent);
}
.prose .ext-link:hover { border-bottom-style: solid; }
.sec-h2 {
  font-family: var(--serif);
  font-size: clamp(23px, 2.5vw, 30px);
  line-height: 1.22;
  font-weight: 400;
  color: var(--ink);
  letter-spacing: -0.015em;
  margin: 2.2em 0 0.7em;
  scroll-margin-top: 84px;
}
.sec-h3 {
  font-family: var(--sans);
  font-size: 14px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  font-weight: 600;
  color: var(--accent);
  margin: 2.2em 0 0.9em;
  scroll-margin-top: 84px;
}
.section-rule {
  border: 0;
  border-top: 1px solid var(--rule);
  margin: 2.4em 0;
}
.prose-list, .prose-olist {
  margin: 0 0 1.4em;
  padding-left: 1.35em;
}
.prose-list li, .prose-olist li { margin-bottom: 0.65em; }
.prose-sublist { margin-top: 0.55em; padding-left: 1.25em; }
.prose-sublist li { margin-bottom: 0.5em; }

/* Citation Pills */
.cite-ref {
  font-family: var(--mono);
  font-size: 0.72em;
  vertical-align: super;
  color: var(--accent);
  text-decoration: none;
  padding: 0 2px;
  border-radius: 2px;
  transition: background-color 140ms var(--ease-out);
}
.cite-ref:hover { background: var(--accent-soft); }

/* Wide Gallery Figures breaking into the right margin */
.gallery-fig {
  margin: 2em 0;
  width: calc(100% + 260px);
  max-width: 940px;
  background: var(--surface);
  border: 1px solid var(--rule);
  border-radius: 4px;
  padding: 18px 20px 16px;
}
.gallery-fig-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 12px;
}
.fig-title {
  font-family: var(--sans);
  font-size: 13px;
  color: var(--muted);
}
.gallery-fig-frame {
  overflow-x: auto;
  border: 1px solid var(--rule);
  background: var(--bg);
}
.gallery-fig-frame img {
  display: block;
  width: 100%;
  height: auto;
}

/* Tables */
.table-wrap {
  margin: 1.6em 0;
  overflow-x: auto;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--sans);
  font-size: 13.5px;
  line-height: 1.45;
}
th {
  font-weight: 500;
  color: var(--muted);
  padding: 10px 10px 10px 0;
  border-bottom: 1px solid var(--rule);
  white-space: nowrap;
}
td {
  padding: 10px 10px 10px 0;
  border-bottom: 1px solid var(--rule);
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
}
td code { background: transparent; padding: 0; font-size: 0.92em; }

/* References */
.ref-list {
  list-style: none;
  padding: 0;
  margin: 0;
  font-family: var(--sans);
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--muted);
}
.ref-item {
  display: grid;
  grid-template-columns: 38px 1fr;
  gap: 6px;
  margin-bottom: 10px;
  scroll-margin-top: 90px;
}
.ref-num { font-family: var(--mono); color: var(--accent); font-size: 12px; }

/* Right Margin Live Citation Inspector (Tufte Margin) */
.margin-rail {
  position: sticky;
  top: 82px;
  font-family: var(--sans);
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--muted);
  display: flex;
  flex-direction: column;
  gap: 20px;
}
.margin-card {
  border-top: 1px solid var(--rule);
  padding-top: 12px;
  transition: border-color 180ms var(--ease-out), background-color 180ms var(--ease-out);
}
.margin-card.active {
  border-top-color: var(--accent);
  color: var(--ink);
}
.margin-kicker {
  font-family: var(--mono);
  font-size: 11px;
  color: var(--accent);
  margin-bottom: 5px;
  display: block;
}

/* Home Index Page */
.home-wrap {
  max-width: 900px;
  margin: 0 auto;
  padding: 64px 24px 96px;
}
.home-lead {
  font-size: clamp(30px, 4.2vw, 48px);
  line-height: 1.13;
  letter-spacing: -0.02em;
  font-weight: 400;
  max-width: 22ch;
  margin: 16px 0 18px;
}
.home-bio {
  font-family: var(--sans);
  font-size: 15px;
  line-height: 1.65;
  color: var(--muted);
  max-width: 58ch;
  margin: 0 0 54px;
}
.post-row {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 24px;
  padding: 28px 0;
  border-top: 1px solid var(--rule);
  text-decoration: none;
}
.post-row:hover .post-row-title { text-decoration: underline; text-underline-offset: 4px; }
.post-row-title {
  font-family: var(--serif);
  font-size: 24px;
  line-height: 1.28;
  font-weight: 400;
  margin: 8px 0 8px;
  color: var(--ink);
}
.post-row-desc {
  font-family: var(--sans);
  font-size: 14px;
  line-height: 1.6;
  color: var(--muted);
  margin: 0;
  max-width: 60ch;
}
.post-row-cta {
  font-family: var(--mono);
  font-size: 12px;
  color: var(--accent);
  white-space: nowrap;
}

.site-footer {
  border-top: 1px solid var(--rule);
  padding: 28px 24px;
  font-family: var(--mono);
  font-size: 12px;
  color: var(--faint);
}
.site-footer-inner {
  max-width: 1040px;
  margin: 0 auto;
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 12px;
}

@media (max-width: 1120px) {
  .essay-shell {
    grid-template-columns: minmax(0, 720px);
    justify-content: center;
  }
  .wayfinder, .margin-rail { display: none; }
  .gallery-fig { width: 100%; max-width: none; }
}
@media (max-width: 720px) {
  .hero-sub-grid { grid-template-columns: 1fr; }
  .hero-links { text-align: left; }
  .stats-grid { grid-template-columns: 1fr; gap: 20px; }
  .prose { font-size: 17px; }
  .post-row { flex-direction: column; gap: 10px; }
  .nav-links { gap: 12px; }
}
@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
  body, .wayfinder, .theme-btn { transition: none; }
}
`;

const THEME_SCRIPT = `
<script>
(function() {
  const saved = localStorage.getItem('luv-theme');
  const initial = saved === 'light' ? 'light' : 'dusk';
  function applyTheme(mode) {
    document.documentElement.setAttribute('data-theme', mode);
    localStorage.setItem('luv-theme', mode);
    document.querySelectorAll('.theme-btn').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-mode') === mode);
    });
    document.querySelectorAll('.theme-img').forEach(img => {
      const next = mode === 'light' ? img.getAttribute('data-light') : img.getAttribute('data-dark');
      if (next && img.getAttribute('src') !== next) img.setAttribute('src', next);
    });
  }
  window.__setTheme = applyTheme;
  applyTheme(initial);

  // Scroll-revealed left wayfinding rail + progress + active heading
  const hero = document.getElementById('hero-zone');
  const rail = document.getElementById('wayfinder');
  const links = Array.from(document.querySelectorAll('.wf-link'));
  const headings = links.map(a => document.getElementById(a.getAttribute('data-target'))).filter(Boolean);
  const progPct = document.getElementById('prog-pct');
  const progFill = document.getElementById('prog-fill');

  if (hero && rail) {
    const onScroll = () => {
      rail.classList.toggle('visible', hero.getBoundingClientRect().bottom < 90);
      const docH = document.documentElement.scrollHeight - window.innerHeight;
      const pct = docH > 0 ? Math.min(100, Math.max(0, Math.round((window.scrollY / docH) * 100))) : 0;
      if (progPct) progPct.textContent = pct + '%';
      if (progFill) progFill.style.width = Math.max(4, pct) + '%';
      let current = headings[0]?.id;
      for (const h of headings) {
        if (h.getBoundingClientRect().top <= 140) current = h.id;
      }
      links.forEach(a => a.classList.toggle('active', a.getAttribute('data-target') === current));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  // Hovering any inline citation [N] illuminates its full reference live in the right margin
  const refBox = document.getElementById('live-ref-card');
  const refNum = document.getElementById('live-ref-num');
  const refBody = document.getElementById('live-ref-body');
  if (refBox && window.__REFS) {
    document.querySelectorAll('.cite-ref').forEach(el => {
      const showRef = () => {
        const n = el.getAttribute('data-ref');
        if (!window.__REFS[n]) return;
        refNum.textContent = 'Citation [' + n + ']';
        refBody.innerHTML = window.__REFS[n];
        refBox.classList.add('active');
      };
      el.addEventListener('mouseenter', showRef);
      el.addEventListener('focus', showRef);
    });
  }
})();
</script>`;

function navBar(rootRel, active) {
  return `
<div class="topbar">
  <div class="topbar-inner">
    <a href="${rootRel}index.html" class="brand">
      <svg width="20" height="20" viewBox="0 0 28 28" fill="none" aria-hidden="true">
        <polygon points="14,2 25,8.5 25,19.5 14,26 3,19.5 3,8.5" stroke="currentColor" stroke-width="1.3" opacity="0.85" />
        <polygon points="14,7.5 20,11 20,17 14,20.5 8,17 8,11" stroke="var(--accent)" stroke-width="1.3" />
        <circle cx="14" cy="14" r="1.8" fill="var(--accent)" />
      </svg>
      <span>Luv Suneja</span>
    </a>
    <div class="topbar-right">
      <nav class="nav-links">
        <a href="${rootRel}index.html"${active === 'home' ? ' class="active"' : ''}>Index</a>
        <a href="https://github.com/mettafore" target="_blank" rel="noopener noreferrer">GitHub</a>
      </nav>
      <div class="theme-toggle" role="group" aria-label="Theme">
        <button class="theme-btn" data-mode="dusk" onclick="window.__setTheme('dusk')">Dusk</button>
        <button class="theme-btn" data-mode="light" onclick="window.__setTheme('light')">Paper</button>
      </div>
    </div>
  </div>
</div>`;
}

function renderPostPage(post) {
  const { meta, html, toc, refsHtml } = post;
  const tocItems = toc.map(t =>
    `<li><a href="#${t.id}" data-target="${t.id}" class="wf-link"><span class="wf-num">${t.num}</span><span>${escapeHtml(t.label)}</span></a></li>`
  ).join('\n');

  return `<!DOCTYPE html>
<html lang="en" data-theme="dusk">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(meta.title)} · Luv Suneja</title>
  <meta name="description" content="${escapeHtml(meta.subtitle || '')}" />
  <style>${SHARED_CSS}</style>
</head>
<body>
  ${navBar('../../', 'post')}

  <header id="hero-zone" class="hero-zone">
    <div class="hero-inner">
      <div class="hero-meta mono-kicker">
        <span>Monograph ${escapeHtml(meta.number || '01')}</span>
        <span class="sep">·</span>
        <span class="dim">${escapeHtml(meta.tag || 'Research')}</span>
        <span class="sep">·</span>
        <span class="dim">${escapeHtml(meta.dateDisplay || meta.date || '')}</span>
        ${meta.updatedDisplay ? `<span class="sep">·</span><span class="dim">Revised ${escapeHtml(meta.updatedDisplay)}</span>` : ''}
      </div>
      <h1 class="hero-title">${escapeHtml(meta.title)}</h1>
      <div class="hero-sub-grid">
        <p class="hero-subtitle">${escapeHtml(meta.subtitle || '')}</p>
        <div class="hero-links">
          <div>${escapeHtml(meta.readTime || '')}</div>
          ${meta.repo ? `<div><a href="${escapeHtml(meta.repo)}" target="_blank" rel="noopener noreferrer">${escapeHtml(meta.repoLabel || 'Code & Notebooks')}</a></div>` : ''}
        </div>
      </div>
      ${meta.stat1Value ? `
      <div class="stats-grid">
        <div>
          <div class="stat-val">${escapeHtml(meta.stat1Value)}</div>
          <div class="stat-label">${escapeHtml(meta.stat1Label || '')}</div>
          <p class="stat-sub">${escapeHtml(meta.stat1Sub || '')}</p>
        </div>
        <div>
          <div class="stat-val">${escapeHtml(meta.stat2Value || '')}</div>
          <div class="stat-label">${escapeHtml(meta.stat2Label || '')}</div>
          <p class="stat-sub">${escapeHtml(meta.stat2Sub || '')}</p>
        </div>
        <div>
          <div class="stat-val accent">${escapeHtml(meta.stat3Value || '')}</div>
          <div class="stat-label">${escapeHtml(meta.stat3Label || '')}</div>
          <p class="stat-sub">${escapeHtml(meta.stat3Sub || '')}</p>
        </div>
      </div>` : ''}
    </div>
  </header>

  <main class="essay-shell">
    <aside id="wayfinder" class="wayfinder" aria-label="Contents">
      <div class="wf-title">Contents</div>
      <ol class="wf-list">${tocItems}</ol>
      <div class="wf-prog">
        <div class="wf-prog-row"><span>Progress</span><span id="prog-pct">0%</span></div>
        <div class="wf-prog-track"><div id="prog-fill" class="wf-prog-fill"></div></div>
      </div>
    </aside>

    <article class="prose">
      ${html}
    </article>

    <aside class="margin-rail" aria-label="Margin notes">
      <div id="live-ref-card" class="margin-card">
        <span id="live-ref-num" class="margin-kicker">Margin Reference</span>
        <div id="live-ref-body">Hover any citation like <code>[5]</code> in the text to inspect the source right here without losing your place.</div>
      </div>
      <div class="margin-card">
        <span class="margin-kicker">Reproducibility</span>
        <div>All 4 notebooks, cluster bootstraps, and figure scripts live at <a href="${escapeHtml(meta.repo || 'https://github.com/mettafore/runs-n-poses')}" target="_blank" rel="noopener noreferrer" style="color:var(--accent);text-decoration:none;border-bottom:1px dotted var(--accent)">${escapeHtml(meta.repoLabel || 'GitHub')}</a>.</div>
      </div>
    </aside>
  </main>

  <footer class="site-footer">
    <div class="site-footer-inner">
      <span>Luv Suneja · mettafore.github.io</span>
      <span>Spatial Dusk &amp; Archival Paper · Pure Markdown on GitHub Pages</span>
    </div>
  </footer>

  <script>window.__REFS = ${JSON.stringify(refsHtml)};</script>
  ${THEME_SCRIPT}
</body>
</html>`;
}

function renderHomePage(posts) {
  const rows = posts.map(p => `
  <a href="posts/${p.meta.slug}/index.html" class="post-row">
    <div>
      <div class="mono-kicker">${escapeHtml(p.meta.number || '01')} · ${escapeHtml(p.meta.tag || 'Research')} · ${escapeHtml(p.meta.dateDisplay || p.meta.date || '')}</div>
      <h2 class="post-row-title">${escapeHtml(p.meta.title)}</h2>
      <p class="post-row-desc">${escapeHtml(p.meta.subtitle || '')}</p>
    </div>
    <span class="post-row-cta">Read →</span>
  </a>`).join('\n');

  return `<!DOCTYPE html>
<html lang="en" data-theme="dusk">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Luv Suneja · Research Monographs</title>
  <meta name="description" content="Research monographs and empirical audits on geometric deep learning, biomolecular structure prediction, and calibrated trust." />
  <style>${SHARED_CSS}</style>
</head>
<body class="hero-zone" style="border-bottom:0;min-height:100vh;display:flex;flex-direction:column;">
  ${navBar('', 'home')}
  <main class="home-wrap" style="flex:1;width:100%;">
    <div class="mono-kicker">Research Monographs &amp; Empirical Audits</div>
    <h1 class="home-lead">Geometric deep learning, biomolecular structure, and calibrated trust.</h1>
    <p class="home-bio">
      By Luv Suneja. Every empirical essay ships with reproducible notebooks, cluster-bootstrapped uncertainty, and open code.
    </p>
    <div class="mono-kicker" style="color:var(--faint);margin-bottom:12px;">Monographs</div>
    ${rows}
    <div class="post-row" style="opacity:0.55;pointer-events:none;">
      <div>
        <div class="mono-kicker" style="color:var(--muted);">02 · Biomolecular Co-Folding · In Progress</div>
        <h2 class="post-row-title">Does 3D Pose Agreement Rescue Novel-Ligand Abstention?</h2>
        <p class="post-row-desc">Testing Oxford's CORE 3-nearest-neighbour agreement and cross-model consensus under crystal-disjoint folds.</p>
      </div>
      <span class="post-row-cta">Soon</span>
    </div>
  </main>
  <footer class="site-footer">
    <div class="site-footer-inner">
      <span>Luv Suneja · mettafore.github.io</span>
      <span>Pure Markdown · GitHub Pages</span>
    </div>
  </footer>
  ${THEME_SCRIPT}
</body>
</html>`;
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function main() {
  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  fs.mkdirSync(DIST_DIR, { recursive: true });
  fs.writeFileSync(path.join(DIST_DIR, '.nojekyll'), '');

  if (fs.existsSync(ASSETS_DIR)) {
    copyDir(ASSETS_DIR, path.join(DIST_DIR, 'assets'));
  }

  const files = fs.readdirSync(POSTS_DIR).filter(f => f.endsWith('.md'));
  const posts = files.map(f => {
    const raw = fs.readFileSync(path.join(POSTS_DIR, f), 'utf8');
    const { meta, body } = parseFrontmatter(raw);
    meta.slug = meta.slug || f.replace(/\.md$/, '');
    const refsRaw = extractReferences(body);
    const refsHtml = Object.fromEntries(
      Object.entries(refsRaw).map(([k, v]) => [k, renderInline(v, {}, true)])
    );
    const { html, toc } = renderMarkdown(body, refsRaw);
    return { meta, html, toc, refsHtml };
  }).sort((a, b) => (b.meta.date || '').localeCompare(a.meta.date || ''));

  for (const post of posts) {
    const dir = path.join(DIST_DIR, 'posts', post.meta.slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), renderPostPage(post), 'utf8');
  }

  fs.writeFileSync(path.join(DIST_DIR, 'index.html'), renderHomePage(posts), 'utf8');
  console.log(`Built ${posts.length} post(s) -> dist/`);
}

main();
