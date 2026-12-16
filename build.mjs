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
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// Width/height live at fixed offsets in a PNG's IHDR chunk
function pngSize(file) {
  const b = fs.readFileSync(file);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

function slugify(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function smartTocLabel(rawTitle) {
  const clean = rawTitle.replace(/^\d+\.\s+/, '').trim();
  const main = clean.split(':')[0].trim();
  const overrides = {
    'How Confidence, Novelty, and Accuracy Are Measured': 'Confidence, Novelty & Accuracy',
    'Same Score, Different Meaning': 'Why Benchmarks Missed It',
    'Two Traps in Pooled Evaluation': 'Two Pooled Traps',
    'Why Global Grade-Curving Fails': 'Global Grade-Curving',
    'What If You Already Know Your Target Is Novel? Moving the Cutoff': 'Pocket vs. Pose Cutoff',
    'What Comes Next, and Honest Limits': 'What Comes Next & Limits',
    'References': 'References',
    'The task: pick the best dart': 'Pick the Best Dart',
    'How EquiRNA works: bottom up': 'How EquiRNA Works',
    'The trick I liked most: fixed-size messages': 'Fixed-Size Messages',
  };
  if (overrides[main]) return overrides[main];
  if (overrides[clean]) return overrides[clean];
  if (main.length <= 30) return main;
  const words = main.split(/\s+/);
  let acc = '';
  for (const w of words) {
    if ((acc + ' ' + w).trim().length > 28) break;
    acc = (acc + ' ' + w).trim();
  }
  return acc || main.slice(0, 28);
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

// Reference numbers of the post being rendered; `[0, 20, 30]` is a citation only if all exist
let knownRefs = {};

function renderInline(text, isRefSection = false, citedInBlock = null) {
  const codeSlots = [];
  let s = text.replace(/`([^`]+)`/g, (_, code) => {
    const nums = /^\[\d+(?:,\s*\d+)*\]$/.test(code) ? code.slice(1, -1).split(',').map(x => x.trim()) : [];
    if (!isRefSection && nums.length && nums.every(n => knownRefs[n])) {
      if (citedInBlock) nums.forEach(n => citedInBlock.push(n));
      const pills = nums
        .map(n => `<a href="#ref-${n}" class="cite-ref" data-ref="${n}" aria-label="Reference ${n}">[${n}]</a>`)
        .join('');
      const idx = codeSlots.push(pills) - 1;
      return `\u0000CODE${idx}\u0000`;
    }
    const idx = codeSlots.push(`<code>${escapeHtml(code)}</code>`) - 1;
    return `\u0000CODE${idx}\u0000`;
  });

  s = s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // Markdown links [label](url)
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer" class="ext-link">$1</a>');
  // Bold+italic, then non-greedy bold (supports *italic* nested inside **bold**!), then single-star italic
  s = s.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<em>$2</em>');

  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeSlots[Number(i)]);
  return s;
}

function shortRefPlain(refMd) {
  // Compact clean citation summary for in-flow Tufte margin notes
  return renderInline(refMd, true, null);
}

function renderMarkdown(md, refs) {
  knownRefs = refs;
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  const toc = [];
  const shownMarginRefs = new Set();
  let i = 0;
  let inRefSection = false;
  let figNum = 0;
  let secNum = 0;
  const hasNumberedH2 = lines.some(l => /^##\s+\d+\.\s+/.test(l));
  let hasMath = /\\\([\s\S]+?\\\)/.test(md);

  function maybeEmitSidenotes(citedNums) {
    // Emit at most 1 clean in-flow Tufte margin note per paragraph for the first appearance of a reference
    for (const n of citedNums) {
      if (!shownMarginRefs.has(n) && refs[n]) {
        shownMarginRefs.add(n);
        return `<aside class="tufte-note" data-note-ref="${n}"><span class="tufte-note-num">[${n}]</span> ${shortRefPlain(refs[n])}</aside>`;
      }
    }
    return '';
  }

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i++;
      continue;
    }

    if (/^---+\s*$/.test(line.trim())) {
      out.push('<hr class="section-rule" />');
      i++;
      continue;
    }

    // Display Math Block ($$ ... $$) rendered via KaTeX auto-render
    if (line.trim() === '$$') {
      hasMath = true;
      i++;
      const mathLines = [];
      while (i < lines.length && lines[i].trim() !== '$$') {
        mathLines.push(lines[i]);
        i++;
      }
      if (i < lines.length && lines[i].trim() === '$$') i++;
      out.push(`<div class="math-block">$$\n${escapeHtml(mathLines.join('\n'))}\n$$</div>`);
      continue;
    }

    // Headings
    const hMatch = line.match(/^(#{2,3})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const rawTitle = hMatch[2].trim();
      const id = slugify(rawTitle);
      if (level === 2) {
        const lowerTitle = rawTitle.toLowerCase();
        inRefSection = lowerTitle === 'references' || lowerTitle === 'sources';
        const numMatch = rawTitle.match(/^(\d+)\.\s+/);
        let tocNum;
        if (inRefSection) {
          tocNum = 'RF';
        } else if (numMatch) {
          tocNum = numMatch[1].padStart(2, '0');
        } else if (!hasNumberedH2) {
          secNum++;
          tocNum = String(secNum).padStart(2, '0');
        } else {
          tocNum = '··';
        }
        toc.push({ id, num: tocNum, label: smartTocLabel(rawTitle) });
        out.push(`<h2 id="${id}" class="sec-h2">${renderInline(rawTitle, false)}</h2>`);
      } else {
        out.push(`<h3 id="${id}" class="sec-h3">${renderInline(rawTitle, false)}</h3>`);
      }
      i++;
      continue;
    }

    // Standalone Image -> Proportion-aware Dual-Theme Gallery Figure (clear: both guarantees zero margin overlap!)
    const imgMatch = line.trim().match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      figNum++;
      const alt = imgMatch[1].trim();
      const filename = path.basename(imgMatch[2].trim());
      const darkSrc = `../../assets/figures/dark/${filename}`;
      const lightSrc = `../../assets/figures/light/${filename}`;
      // Reserve space before lazy images load, otherwise citation jumps land in the wrong place
      const { w, h } = pngSize(path.join(ASSETS_DIR, 'figures', 'dark', filename));
      // Single-panel reliability plot (fig2) stays compact so it doesn't blow up tall; multi-panel charts span wide
      const isCompact = filename.includes('fig2_');
      const sizeClass = isCompact ? 'gallery-fig gallery-fig--compact' : 'gallery-fig gallery-fig--wide';
      out.push(`
<figure class="${sizeClass}">
  <div class="gallery-fig-frame">
    <img class="theme-img" src="${darkSrc}" data-dark="${darkSrc}" data-light="${lightSrc}" alt="${escapeHtml(alt)}" width="${w}" height="${h}" loading="lazy" />
  </div>
  <figcaption class="gallery-fig-cap"><span class="mono-kicker">Figure ${figNum}</span></figcaption>
</figure>`);
      i++;
      continue;
    }

    // Markdown Table (wide tables >= 6 cols span across margin cleanly with clear: both)
    if (line.trim().startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) {
      const parseRow = r => r.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const headers = parseRow(line);
      const aligns = parseRow(lines[i + 1]).map(c =>
        c.endsWith(':') && c.startsWith(':') ? 'center' : (c.endsWith(':') ? 'right' : 'left')
      );
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      const wideClass = headers.length >= 5 ? 'table-wrap table-wrap--wide' : 'table-wrap';
      const ths = headers.map((h, idx) => `<th style="text-align:${aligns[idx]}">${renderInline(h, inRefSection)}</th>`).join('');
      const trs = rows.map(r => {
        const tds = r.map((c, idx) => `<td style="text-align:${aligns[idx]}">${renderInline(c, inRefSection)}</td>`).join('');
        return `<tr>${tds}</tr>`;
      }).join('\n');
      out.push(`<div class="${wideClass}"><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`);
      continue;
    }

    // Unordered list
    if (/^\s*-\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*-\s+/.test(lines[i])) {
        const m = lines[i].match(/^(\s*)-\s+(.+)$/);
        const indent = m[1].length;
        const content = m[2];
        if (inRefSection) {
          const rm = content.match(/^`?\[(\d+)\]`?\s+(.+)$/);
          if (rm) {
            items.push(`<li id="ref-${rm[1]}" class="ref-item"><span class="ref-num">[${rm[1]}]</span><span>${renderInline(rm[2], true)}</span></li>`);
          } else {
            items.push(`<li>${renderInline(content, true)}</li>`);
          }
        } else {
          items.push(`<li${indent >= 2 ? ' class="sub-item"' : ''}>${renderInline(content, false)}</li>`);
        }
        i++;
      }
      out.push(`<ul class="${inRefSection ? 'ref-list' : 'prose-list'}">${items.join('\n')}</ul>`);
      continue;
    }

    // Ordered list (supports blank lines between numbered items 1., 2., 3. AND nested indented bullets!)
    if (/^\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        const mainText = lines[i].replace(/^\d+\.\s+/, '');
        i++;
        const subs = [];
        while (i < lines.length) {
          if (/^\s{2,}-\s+/.test(lines[i])) {
            subs.push(`<li>${renderInline(lines[i].replace(/^\s+-\s+/, ''), false)}</li>`);
            i++;
          } else if (!lines[i].trim() && i + 1 < lines.length && /^\s{2,}-\s+/.test(lines[i + 1])) {
            i++;
          } else {
            break;
          }
        }
        const subHtml = subs.length ? `<ul class="prose-sublist">${subs.join('\n')}</ul>` : '';
        items.push(`<li>${renderInline(mainText, false)}${subHtml}</li>`);
        // Consume blank line ONLY if immediately followed by the next numbered item (e.g. 2., 3.)
        while (!lines[i]?.trim() && i + 1 < lines.length && /^\d+\.\s+/.test(lines[i + 1])) {
          i++;
        }
      }
      out.push(`<ol class="prose-olist">${items.join('\n')}</ol>`);
      continue;
    }

    // Paragraph (with optional in-flow Tufte margin note placed right before the paragraph so it floats cleanly aligned with the top of that paragraph!)
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^#{2,3}\s+/.test(lines[i]) &&
      !/^---+\s*$/.test(lines[i].trim()) &&
      lines[i].trim() !== '$$' &&
      !/^!\[/.test(lines[i].trim()) &&
      !/^\s*-\s+/.test(lines[i]) &&
      !/^\d+\.\s+/.test(lines[i]) &&
      !(lines[i].trim().startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim()))
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    const cited = [];
    const pHtml = renderInline(paraLines.join(' '), inRefSection, inRefSection ? null : cited);
    const noteHtml = inRefSection ? '' : maybeEmitSidenotes(cited);
    out.push(`${noteHtml}<p class="prose-p">${pHtml}</p>`);
  }

  return { html: out.join('\n\n'), toc, hasMath };
}

const SHARED_CSS = `
:root {
  --read-scale: 1;
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --serif: 'Iowan Old Style', 'Palatino Linotype', Palatino, Georgia, Cambria, serif;
  --sans: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Helvetica Neue', Arial, sans-serif;
  --mono: 'SF Mono', ui-monospace, Menlo, Monaco, Consolas, monospace;
  --prose-w: 650px;
  --note-w: 228px;
  --note-gap: 42px;
}

/* Default: Spatial Dusk */
html, html[data-theme="dusk"] {
  --bg: #100F0E;
  --surface: #171513;
  --popover: #1E1B18;
  --ink: #EDE8DF;
  --ink-soft: #D7D0C4;
  --muted: #9C9488;
  --faint: #70685E;
  --rule: #2B2723;
  --accent: #D8A775;
  --accent-soft: rgba(216, 167, 117, 0.13);
  --spot-a: rgba(216, 167, 117, 0.11);
  --spot-b: rgba(180, 122, 68, 0.04);
  --shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
}

/* Toggle: Archival Paper */
html[data-theme="light"] {
  --bg: #FAF8F3;
  --surface: #F2EEE5;
  --popover: #FFFFFF;
  --ink: #1C1A17;
  --ink-soft: #2E2B26;
  --muted: #645E55;
  --faint: #91897E;
  --rule: #DED7CA;
  --accent: #9A5222;
  --accent-soft: rgba(154, 82, 34, 0.09);
  --spot-a: rgba(186, 120, 62, 0.075);
  --spot-b: rgba(154, 82, 34, 0.03);
  --shadow: 0 10px 28px rgba(28, 26, 23, 0.12);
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
/* Reference text contains bare URLs; let them wrap inside narrow columns */
.tufte-note, .cite-popover, .ref-item { overflow-wrap: anywhere; }

/* Top Bar */
.topbar {
  position: sticky;
  top: 0;
  z-index: 40;
  border-bottom: 1px solid var(--rule);
  background: color-mix(in srgb, var(--bg) 90%, transparent);
  backdrop-filter: blur(10px);
  -webkit-backdrop-filter: blur(10px);
}
.topbar-inner {
  max-width: 1180px;
  margin: 0 auto;
  padding: 13px 28px;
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
  font-size: 13px;
  font-weight: 500;
  letter-spacing: 0.20em;
  text-transform: uppercase;
}
.topbar-right { display: flex; align-items: center; gap: 20px; }
.nav-links {
  display: flex;
  align-items: center;
  gap: 18px;
  font-family: var(--sans);
  font-size: 12.5px;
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
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 25px;
  padding: 0;
  border-radius: 3px;
  cursor: pointer;
  transition: transform 140ms var(--ease-out), background-color 160ms var(--ease-out), color 160ms var(--ease-out);
}
.theme-btn:active { transform: scale(0.96); }
.theme-btn.active { background: var(--ink); color: var(--bg); }

/* Reading Size Slider */
.size-control {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 2px 8px;
  height: 31px;
  border: 1px solid var(--rule);
  border-radius: 5px;
  background: var(--surface);
}
.size-a {
  border: 0;
  background: transparent;
  color: var(--muted);
  font-family: var(--serif);
  line-height: 1;
  padding: 2px 3px;
  cursor: pointer;
  transition: color 140ms var(--ease-out), transform 140ms var(--ease-out);
}
.size-a--sm { font-size: 11px; }
.size-a--lg { font-size: 16px; }
.size-a:hover { color: var(--ink); }
.size-a:active { transform: scale(0.92); }
.size-slider {
  -webkit-appearance: none;
  appearance: none;
  width: 68px;
  height: 2px;
  border-radius: 99px;
  background: var(--rule);
  outline: none;
  cursor: pointer;
  margin: 0;
}
.size-slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: var(--accent);
  border: 1.5px solid var(--bg);
  cursor: pointer;
  transition: transform 140ms var(--ease-out);
}
.size-slider::-webkit-slider-thumb:hover { transform: scale(1.18); }
.size-slider::-moz-range-thumb {
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: var(--accent);
  border: 1.5px solid var(--bg);
  cursor: pointer;
}
.size-slider:focus-visible { outline: 1px solid var(--accent); outline-offset: 4px; }

/* Zone 1: Architectural Hero */
.hero-zone {
  border-bottom: 1px solid var(--rule);
  background-image:
    radial-gradient(760px 360px at 80% 6%, var(--spot-a), transparent 72%),
    radial-gradient(500px 260px at 16% 18%, var(--spot-b), transparent 70%);
}
.hero-inner {
  max-width: 1060px;
  margin: 0 auto;
  padding: 44px 28px 36px;
}
.mono-kicker {
  font-family: var(--mono);
  font-size: 12.5px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--accent);
}
.hero-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  margin-bottom: 16px;
}
.hero-meta .sep { color: var(--faint); }
.hero-meta .dim { color: var(--muted); }
.hero-title {
  font-family: var(--serif);
  font-size: clamp(32px, 4.3vw, 52px);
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
  font-size: calc(20px * var(--read-scale));
  line-height: 1.6;
  color: var(--ink-soft);
  max-width: 60ch;
}
.hero-links {
  text-align: right;
  font-family: var(--mono);
  font-size: 13.5px;
  color: var(--muted);
  line-height: 1.7;
}
.hero-links a { color: var(--accent); text-decoration: none; border-bottom: 1px dotted var(--accent); }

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
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.11em;
  color: var(--ink-soft);
  margin-top: 10px;
}
.stat-sub {
  font-family: var(--sans);
  font-size: calc(14.5px * var(--read-scale));
  line-height: 1.58;
  color: var(--muted);
  margin: 6px 0 0;
}

/* Zone 2: True Tufte 2-Column Stage (Left Sticky Wayfinder + Main Essay Stage with Dedicated Right Margin Space)
   NO sticky right column -> ZERO overlap with wide figures or wide tables ever! */
.essay-shell {
  max-width: 1200px;
  margin: 0 auto;
  padding: 48px 28px 88px;
  display: grid;
  grid-template-columns: 204px minmax(0, 920px);
  gap: 0 40px;
  align-items: start;
}

/* Left Wayfinding Rail */
.wayfinder {
  position: sticky;
  top: 84px;
  opacity: 0;
  visibility: hidden; /* keeps hidden links out of the tab order */
  transform: translateX(-6px);
  transition: opacity 220ms var(--ease-out), transform 220ms var(--ease-out), visibility 220ms;
}
.wayfinder.visible {
  opacity: 1;
  visibility: visible;
  transform: translateX(0);
}
.wf-title {
  font-family: var(--mono);
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.15em;
  color: var(--muted);
  margin-bottom: 14px;
}
.wf-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 11px;
}
.wf-link {
  display: grid;
  grid-template-columns: 24px 1fr;
  align-items: baseline;
  gap: 7px;
  text-decoration: none;
  font-family: var(--sans);
  font-size: calc(13.5px * var(--read-scale));
  line-height: 1.42;
  color: var(--muted);
  transition: color 150ms var(--ease-out);
}
.wf-link:hover, .wf-link.active { color: var(--ink); }
.wf-link.active { font-weight: 500; }
.wf-link.active .wf-num { color: var(--accent); }
.wf-num { font-family: var(--mono); font-size: 12px; }
.wf-prog {
  margin-top: 24px;
  padding-top: 14px;
  border-top: 1px solid var(--rule);
}
.wf-prog-row {
  display: flex;
  justify-content: space-between;
  font-family: var(--mono);
  font-size: 12px;
  color: var(--muted);
  margin-bottom: 6px;
}
.wf-prog-track { height: 2px; background: var(--rule); border-radius: 99px; overflow: hidden; }
.wf-prog-fill { height: 100%; width: 5%; background: var(--accent); }

/* Main Essay Stage: prose constrained to --prose-w (650px), leaving 270px on the right for in-flow Tufte sidenotes */
.prose {
  min-width: 0;
  font-size: calc(20px * var(--read-scale));
  line-height: 1.74;
  color: var(--ink-soft);
}
.prose::after {
  content: "";
  display: table;
  clear: both;
}
.prose-p, .prose-list, .prose-olist, .sec-h2, .sec-h3, .ref-list {
  max-width: var(--prose-w);
}
.prose-p { margin: 0 0 1.22em; }
.prose strong { color: var(--ink); font-weight: 600; }

/* Clean unboxed monospace in flowing prose (zero fake padding gaps inside parentheses!) */
.prose code {
  font-family: var(--mono);
  font-size: 0.85em;
  color: var(--ink);
}

.prose .ext-link {
  color: var(--accent);
  text-decoration: none;
  border-bottom: 1px dotted var(--accent);
}
.prose .ext-link:hover { border-bottom-style: solid; }

/* In-flow Tufte Margin Sidenote: floats into the 270px right gutter, cleared before any wide figure/table/heading */
.tufte-note {
  float: right;
  clear: right;
  width: var(--note-w);
  margin: 4px 0 20px var(--note-gap);
  padding-top: 10px;
  border-top: 1px solid var(--rule);
  font-family: var(--sans);
  font-size: calc(14px * var(--read-scale));
  line-height: 1.56;
  color: var(--muted);
  transition: border-color 160ms var(--ease-out), color 160ms var(--ease-out), background-color 160ms var(--ease-out);
}
.tufte-note.lit {
  border-top-color: var(--accent);
  color: var(--ink);
}
.tufte-note-num {
  font-family: var(--mono);
  font-size: 12.5px;
  color: var(--accent);
  font-weight: 500;
  margin-right: 4px;
}

.sec-h2 {
  clear: both;
  font-family: var(--serif);
  font-size: clamp(26px, 2.7vw, 33px);
  line-height: 1.2;
  font-weight: 400;
  color: var(--ink);
  letter-spacing: -0.018em;
  margin: 2.1em 0 0.7em;
  scroll-margin-top: 84px;
}
.sec-h3 {
  clear: both;
  font-family: var(--sans);
  font-size: 14px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  font-weight: 600;
  color: var(--accent);
  margin: 2.2em 0 0.9em;
  scroll-margin-top: 84px;
}
.section-rule {
  clear: both;
  border: 0;
  border-top: 1px solid var(--rule);
  margin: 2.4em 0;
  max-width: var(--prose-w);
}
.prose-list, .prose-olist {
  margin: 0 0 1.4em;
  padding-left: 1.3em;
}
.prose-list li, .prose-olist li { margin-bottom: 0.65em; }
.prose-sublist { margin-top: 0.55em; padding-left: 1.2em; }
.prose-sublist li { margin-bottom: 0.5em; }

/* Citation Pills & Floating Origin-Aware Tooltip */
.cite-ref {
  font-family: var(--mono);
  font-size: 0.72em;
  vertical-align: super;
  line-height: 0;
  color: var(--accent);
  text-decoration: none;
  padding: 1px 2px;
  border-radius: 2px;
  transition: background-color 140ms var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .cite-ref:hover { background: var(--accent-soft); }
}

.cite-popover {
  position: fixed;
  z-index: 60;
  max-width: 340px;
  padding: 10px 13px;
  border-radius: 5px;
  background: var(--popover);
  border: 1px solid var(--rule);
  box-shadow: var(--shadow);
  font-family: var(--sans);
  font-size: 13.5px;
  line-height: 1.52;
  color: var(--ink);
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transform: translateY(4px) scale(0.98);
  transition: opacity 140ms var(--ease-out), transform 140ms var(--ease-out), visibility 140ms;
}
.cite-popover.open {
  opacity: 1;
  visibility: visible;
  transform: translateY(0) scale(1);
}
.cite-popover-num {
  font-family: var(--mono);
  font-size: 12px;
  color: var(--accent);
  display: block;
  margin-bottom: 3px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
}

/* Gallery Figures: clear: both guarantees zero collision with any Tufte margin note! */
.math-block {
  clear: both;
  max-width: var(--prose-w);
  margin: 1.6em 0;
  padding: 16px 20px;
  border: 1px solid var(--rule);
  border-radius: 4px;
  background: var(--surface);
  overflow-x: auto;
  text-align: center;
  color: var(--ink);
}
.math-block .katex-display { margin: 0; }
.prose .katex { font-size: 1.02em; color: var(--ink); }

.gallery-fig {
  clear: both;
  margin: 2.1em 0;
}
.gallery-fig--wide {
  width: 100%;
  max-width: 920px;
}
.gallery-fig--compact {
  width: 100%;
  max-width: 580px;
}
.gallery-fig-frame {
  border: 1px solid var(--rule);
  border-radius: 4px;
  padding: 12px;
  background: var(--bg);
  overflow-x: auto;
}
.gallery-fig-frame img {
  display: block;
  width: 100%;
  height: auto;
}
.gallery-fig-cap {
  margin-top: 8px;
}

/* Tables */
.table-wrap {
  margin: 1.7em 0;
  max-width: var(--prose-w);
  overflow-x: auto;
}
.table-wrap--wide {
  clear: both;
  max-width: 920px;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-family: var(--sans);
  font-size: 14.5px;
  line-height: 1.48;
}
.table-wrap--wide table {
  font-size: 14px;
}
th {
  font-weight: 500;
  color: var(--muted);
  padding: 10px 12px 10px 0;
  border-bottom: 1px solid var(--rule);
  white-space: normal;
  vertical-align: bottom;
  line-height: 1.34;
}
th:last-child, td:last-child { padding-right: 0; }
td {
  padding: 11px 12px 11px 0;
  border-bottom: 1px solid var(--rule);
  color: var(--ink-soft);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
td:first-child {
  color: var(--ink);
}
td code { font-size: 0.94em; }

/* References */
.ref-list {
  list-style: none;
  padding: 0;
  margin: 0;
  font-family: var(--sans);
  font-size: calc(15px * var(--read-scale));
  line-height: 1.62;
  color: var(--muted);
}
.ref-item {
  display: grid;
  grid-template-columns: 42px 1fr;
  gap: 6px;
  margin-bottom: 11px;
  scroll-margin-top: 90px;
}
.ref-num { font-family: var(--mono); color: var(--accent); font-size: 13px; }

/* Closing mark at the end of each article */
.end-mark {
  display: block;
  clear: both;
  margin: 72px 0 0 -13px; /* line the L up with the text edge */
  color: var(--ink);
}

/* Home Index */
.home-wrap {
  max-width: 900px;
  margin: 0 auto;
  padding: 64px 28px 96px;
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
  font-size: 16.5px;
  line-height: 1.65;
  color: var(--muted);
  max-width: 58ch;
  margin: 0 0 18px;
}
.social-links {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 18px;
  font-family: var(--mono);
  font-size: 12.5px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--muted);
}
.social-links--home {
  margin: 0 0 46px;
}
.social-links a {
  text-decoration: none;
  border-bottom: 1px dotted transparent;
  transition: color 150ms var(--ease-out), border-color 150ms var(--ease-out);
}
.social-links a:hover {
  color: var(--accent);
  border-bottom-color: var(--accent);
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
  font-size: 26px;
  line-height: 1.28;
  font-weight: 400;
  margin: 8px 0 8px;
  color: var(--ink);
}
.post-row-desc {
  font-family: var(--sans);
  font-size: calc(15.5px * var(--read-scale));
  line-height: 1.62;
  color: var(--muted);
  margin: 0;
  max-width: 62ch;
}
.post-row-cta {
  font-family: var(--mono);
  font-size: 13.5px;
  color: var(--accent);
  white-space: nowrap;
}

.site-footer {
  border-top: 1px solid var(--rule);
  padding: 28px;
  font-family: var(--mono);
  font-size: 13px;
  color: var(--muted);
}
.site-footer-inner {
  max-width: 1060px;
  margin: 0 auto;
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 12px;
}

/* Responsive Breakpoints */
@media (max-width: 1180px) {
  .essay-shell {
    grid-template-columns: minmax(0, 900px);
    justify-content: center;
  }
  .wayfinder { display: none; }
}
@media (max-width: 960px) {
  .tufte-note {
    display: none; /* Floating hover/tap popover handles citations cleanly below 960px */
  }
  .prose-p, .prose-list, .prose-olist, .sec-h2, .sec-h3, .ref-list, .section-rule, .table-wrap {
    max-width: 680px;
  }
  .essay-shell {
    grid-template-columns: minmax(0, 680px);
  }
}
@media (max-width: 720px) {
  .topbar-inner, .hero-inner, .essay-shell, .home-wrap { padding-left: 20px; padding-right: 20px; }
  .hero-sub-grid { grid-template-columns: 1fr; }
  .hero-links { text-align: left; }
  .stats-grid { grid-template-columns: 1fr; gap: 20px; }
  .prose { font-size: calc(17.5px * var(--read-scale)); }
  .gallery-fig-frame img { min-width: 640px; }
  .gallery-fig--compact .gallery-fig-frame img { min-width: 0; }
  .post-row { flex-direction: column; gap: 10px; }
}
@media (max-width: 560px) {
  .size-slider { display: none; }
  .size-control { gap: 2px; padding: 2px 5px; }
}
@media (max-width: 480px) {
  .topbar-inner { gap: 10px; }
  .topbar-right { gap: 10px; }
  .brand { white-space: nowrap; gap: 8px; letter-spacing: 0.12em; }
  .nav-links { letter-spacing: 0.06em; }
  .nav-links a:first-child { display: none; } /* brand already links to the index */
}
@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
  body, .wayfinder, .theme-btn, .cite-popover { transition: none; }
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

  // Reading text size slider (persisted across posts)
  const scaleSlider = document.getElementById('font-scale-slider');
  const clampScale = v => Math.round(Math.min(1.36, Math.max(0.88, v)) * 100) / 100;
  function applyFontScale(val) {
    const s = clampScale(Number(val) || 1);
    document.documentElement.style.setProperty('--read-scale', String(s));
    localStorage.setItem('luv-font-scale', String(s));
    if (scaleSlider && Number(scaleSlider.value) !== s) scaleSlider.value = String(s);
  }
  window.__stepFontScale = delta => {
    const cur = Number(localStorage.getItem('luv-font-scale')) || 1;
    applyFontScale(cur + delta);
  };
  applyFontScale(Number(localStorage.getItem('luv-font-scale')) || 1);
  if (scaleSlider) {
    scaleSlider.addEventListener('input', e => applyFontScale(e.target.value));
    scaleSlider.addEventListener('dblclick', () => applyFontScale(1));
  }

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

  // Origin-aware citation hover popover + matching Tufte margin note highlight
  const pop = document.getElementById('cite-popover');
  const popNum = document.getElementById('cite-popover-num');
  const popBody = document.getElementById('cite-popover-body');
  if (pop && window.__REFS) {
    let current = null;
    function showCite(el) {
      const n = el.getAttribute('data-ref');
      if (!window.__REFS[n]) return;
      current = el;
      document.querySelectorAll('.tufte-note').forEach(tn => {
        tn.classList.toggle('lit', tn.getAttribute('data-note-ref') === n);
      });
      // If a visible in-flow Tufte margin note for [n] is currently on screen, illuminate it without covering text;
      // otherwise show the floating popover anchored right above the citation pill!
      const marginNote = document.querySelector('.tufte-note[data-note-ref="' + n + '"]');
      if (marginNote && getComputedStyle(marginNote).display !== 'none') {
        const mr = marginNote.getBoundingClientRect();
        if (mr.top >= 60 && mr.bottom <= window.innerHeight) {
          pop.classList.remove('open');
          return;
        }
      }
      popNum.textContent = 'Reference [' + n + ']';
      popBody.innerHTML = window.__REFS[n];
      pop.classList.add('open');
      el.setAttribute('aria-describedby', 'cite-popover');
      const r = el.getBoundingClientRect();
      const pw = Math.min(340, window.innerWidth - 24);
      let left = r.left + r.width / 2 - pw / 2;
      left = Math.max(12, Math.min(window.innerWidth - pw - 12, left));
      const ph = pop.offsetHeight || 84;
      let top = r.top - ph - 10;
      if (top < 60) top = r.bottom + 10;
      pop.style.left = left + 'px';
      pop.style.top = top + 'px';
    }
    function hideCite() {
      pop.classList.remove('open');
      if (current) current.removeAttribute('aria-describedby');
      current = null;
      document.querySelectorAll('.tufte-note.lit').forEach(tn => tn.classList.remove('lit'));
    }
    document.querySelectorAll('.cite-ref').forEach(el => {
      el.addEventListener('mouseenter', () => showCite(el));
      el.addEventListener('mouseleave', hideCite);
      el.addEventListener('focus', () => showCite(el));
      el.addEventListener('blur', hideCite);
      // Touch: first tap previews, second tap follows the link
      let firstTap = false;
      el.addEventListener('pointerdown', e => { firstTap = e.pointerType === 'touch' && current !== el; });
      el.addEventListener('click', e => {
        if (!firstTap) return;
        firstTap = false;
        e.preventDefault();
        showCite(el);
      });
    });
    document.addEventListener('pointerdown', e => { if (!e.target.closest('.cite-ref')) hideCite(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') hideCite(); });
    window.addEventListener('scroll', hideCite, { passive: true });
  }
})();
</script>`;

// Logo: an L that is also chart axes, holding an empty ring.
// The full version adds an arc and a diagonal. MARK_BAR is the same drawing with heavier
// lines so it stays clear at 28px; MARK_SMALL is for 16px tab icons.
const MARK_SMALL = `<path d="M6 3V26H29" fill="none" stroke="currentColor" stroke-width="3.4"/><circle cx="19" cy="13" r="3.9" fill="none" stroke="var(--accent)" stroke-width="2.6"/>`;
const MARK_BAR = `<g fill="none" stroke="currentColor"><path d="M6 3V26H29" stroke-width="2.6"/><path d="M6 7A19 19 0 0 1 15.47 9.53M22.47 16.53A19 19 0 0 1 25 26M10 22L15.9 16.1" stroke-width="1.7"/></g><circle cx="19.44" cy="12.56" r="2.8" fill="none" stroke="var(--accent)" stroke-width="1.9"/>`;
const MARK_LARGE = `<g fill="none" stroke="currentColor"><path d="M6 3V26H29" stroke-width="2.2"/><path d="M6 7A19 19 0 0 1 15.98 9.83M22.17 16.02A19 19 0 0 1 25 26M9.6 22.4L16.32 15.68" stroke-width="1.2"/></g><circle cx="19.44" cy="12.56" r="2.6" fill="none" stroke="var(--accent)" stroke-width="1.4"/>`;
// Tab icon follows the browser's light/dark setting, since it sits outside the page theme
const FAVICON = `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="4 2 26 26"><style>:root{color:#1C1A17;--accent:#9A5222}@media(prefers-color-scheme:dark){:root{color:#EDE8DF;--accent:#D8A775}}</style>${MARK_BAR}</svg>`
)}" />`;

const SOCIAL_LINKS = [
  { label: 'GitHub', href: 'https://github.com/mettafore' },
  { label: 'LinkedIn', href: 'https://www.linkedin.com/in/luvsuneja/' },
  { label: 'X', href: 'https://x.com/SunejaLuv' },
  { label: 'Substack', href: 'https://luvsuneja.substack.com' },
  { label: 'Email', href: 'mailto:luvsuneja@gmail.com' },
];

function socialLinksHtml(extraClass = '') {
  const items = SOCIAL_LINKS.map(s => {
    const ext = s.href.startsWith('http') ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `<a href="${s.href}"${ext}>${s.label}</a>`;
  }).join('');
  return `<nav class="social-links${extraClass ? ' ' + extraClass : ''}" aria-label="Social links">${items}</nav>`;
}

function navBar(rootRel, active) {
  return `
<div class="topbar">
  <div class="topbar-inner">
    <a href="${rootRel}index.html" class="brand">
      <svg width="28" height="28" viewBox="4 2 26 26" aria-hidden="true">${MARK_BAR}</svg>
      <span>Luv Suneja</span>
    </a>
    <div class="topbar-right">
      <nav class="nav-links">
        <a href="${rootRel}index.html"${active === 'home' ? ' class="active"' : ''}>Index</a>
        <a href="https://github.com/mettafore" target="_blank" rel="noopener noreferrer">GitHub</a>
        <a href="https://www.linkedin.com/in/luvsuneja/" target="_blank" rel="noopener noreferrer">LinkedIn</a>
      </nav>
      <div class="size-control" role="group" aria-label="Reading text size" title="Drag to adjust reading size (double-click slider to reset)">
        <button type="button" class="size-a size-a--sm" aria-label="Decrease reading size" onclick="window.__stepFontScale(-0.08)">A</button>
        <input id="font-scale-slider" class="size-slider" type="range" min="0.88" max="1.36" step="0.04" value="1" aria-label="Reading text size" />
        <button type="button" class="size-a size-a--lg" aria-label="Increase reading size" onclick="window.__stepFontScale(0.08)">A</button>
      </div>
      <div class="theme-toggle" role="group" aria-label="Theme">
        <button type="button" class="theme-btn" data-mode="dusk" aria-label="Dark mode (Dusk)" title="Dark mode (Dusk)" onclick="window.__setTheme('dusk')">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
        </button>
        <button type="button" class="theme-btn" data-mode="light" aria-label="Light mode (Paper)" title="Light mode (Paper)" onclick="window.__setTheme('light')">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>
        </button>
      </div>
    </div>
  </div>
</div>`;
}

function renderPostPage(post) {
  const { meta, html, toc, refsHtml, hasMath } = post;
  const tocItems = toc.map(t =>
    `<li><a href="#${t.id}" data-target="${t.id}" class="wf-link"><span class="wf-num">${t.num}</span><span>${escapeHtml(t.label)}</span></a></li>`
  ).join('\n');
  const ogImg = meta.ogImage || 'https://mettafore.github.io/assets/figures/dark/fig1_same_score_different_meaning.png';
  const katexHead = hasMath ? `
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css" crossorigin="anonymous" />
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js" crossorigin="anonymous"></script>
  <script defer src="https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js" crossorigin="anonymous" onload="renderMathInElement(document.querySelector('.prose'),{delimiters:[{left:'$$',right:'$$',display:true},{left:'\\\\(',right:'\\\\)',display:false}],throwOnError:false});"></script>` : '';

  return `<!DOCTYPE html>
<html lang="en" data-theme="dusk">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(meta.title)} · Luv Suneja</title>
  <meta name="description" content="${escapeHtml(meta.subtitle || '')}" />
  <meta property="og:type" content="article" />
  <meta property="og:title" content="${escapeHtml(meta.title)} · Luv Suneja" />
  <meta property="og:description" content="${escapeHtml(meta.subtitle || '')}" />
  <meta property="og:image" content="${escapeHtml(ogImg)}" />
  <meta name="twitter:card" content="summary_large_image" />
  ${FAVICON}${katexHead}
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
      <svg class="end-mark" width="88" height="88" viewBox="0 0 32 32" aria-hidden="true">${MARK_LARGE}</svg>
    </article>
  </main>

  <div id="cite-popover" class="cite-popover" role="tooltip">
    <span id="cite-popover-num" class="cite-popover-num"></span>
    <div id="cite-popover-body"></div>
  </div>

  <footer class="site-footer">
    <div class="site-footer-inner">
      <span>Luv Suneja · mettafore.github.io</span>
      ${socialLinksHtml()}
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
      <p class="post-row-desc">${escapeHtml(p.meta.summary || p.meta.subtitle || '')}</p>
    </div>
    <span class="post-row-cta">Read →</span>
  </a>`).join('\n');

  return `<!DOCTYPE html>
<html lang="en" data-theme="dusk">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Luv Suneja · Research Monographs</title>
  <meta name="description" content="I follow the geometry underneath things: how symmetry holds, what shape makes possible, and how a model learns to understand the world well enough to participate in it." />
  ${FAVICON}
  <style>${SHARED_CSS}</style>
</head>
<body class="hero-zone" style="border-bottom:0;min-height:100vh;display:flex;flex-direction:column;">
  ${navBar('', 'home')}
  <main class="home-wrap" style="flex:1;width:100%;">
    <div class="mono-kicker">Essays &amp; Research Notes</div>
    <h1 class="home-lead">I follow the geometry underneath things.</h1>
    <p class="home-bio">
      How symmetry holds, what shape makes possible, and how a model learns to understand the world well enough to participate in it.
    </p>
    ${socialLinksHtml('social-links--home')}
    <div class="mono-kicker" style="color:var(--muted);margin-bottom:12px;">Monographs</div>
    ${rows}
    <div class="post-row" style="pointer-events:none;">
      <div>
        <div class="mono-kicker" style="color:var(--muted);">Next · Biomolecular Co-Folding · In Progress</div>
        <h2 class="post-row-title" style="color:var(--muted);">Does 3D Pose Agreement Rescue Novel-Ligand Abstention?</h2>
        <p class="post-row-desc">Testing Oxford's CORE 3-nearest-neighbour agreement and cross-model consensus under crystal-disjoint folds.</p>
      </div>
      <span class="post-row-cta" style="color:var(--muted);">Soon</span>
    </div>
  </main>
  <footer class="site-footer">
    <div class="site-footer-inner">
      <span>Luv Suneja · mettafore.github.io</span>
      ${socialLinksHtml()}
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
      Object.entries(refsRaw).map(([k, v]) => [k, renderInline(v, true).replace(/<\/?a\b[^>]*>/g, '')])
    );
    const { html, toc, hasMath } = renderMarkdown(body, refsRaw);
    return { meta, html, toc, refsHtml, hasMath };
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
