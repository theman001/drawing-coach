// Minimal, safe markdown for untrusted AI output.
// 1) the whole input is HTML-escaped first, 2) only fixed tags are added back for
// headings, bold, lists, tables, code, quotes and hr. No links, no images, no attributes
// from the input. md() is the ONLY place in the app that assigns innerHTML.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

function inline(s) {
  const codes = [];
  s = s.replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`);
  s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, n) => `<code>${codes[n]}</code>`);
}

const FENCE = /^\s*```/;
const HEADING = /^\s*(#{1,6})\s+(.*)$/;
const HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s*&gt;/;
const LI = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const isTable = (lines, i) => lines[i].includes('|') && TABLE_SEP.test(lines[i + 1] || '');
const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => inline(c.trim()));
const startsBlock = (lines, i) =>
  FENCE.test(lines[i]) || HEADING.test(lines[i]) || HR.test(lines[i]) || QUOTE.test(lines[i]) || LI.test(lines[i]) || isTable(lines, i);

function list(items, ordered, start) {
  const tag = ordered ? 'ol' : 'ul';
  const attr = ordered && start > 1 ? ` start="${start}"` : '';
  const li = items.map((it) => `<li>${inline(it.text)}${it.sub.length ? list(it.sub, it.subOrdered, 1) : ''}</li>`);
  return `<${tag}${attr}>${li.join('')}</${tag}>`;
}

/** lines are already escaped */
function blocks(lines) {
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    let m;
    if (!line.trim()) { i++; continue; }
    if (FENCE.test(line)) {
      const buf = [];
      for (i++; i < lines.length && !FENCE.test(lines[i]); i++) buf.push(lines[i]);
      i++;
      out.push(`<pre><code>${buf.join('\n')}</code></pre>`);
    } else if ((m = line.match(HEADING))) {
      const lv = Math.min(6, m[1].length + 2); // #→h3: the page already owns h1/h2
      out.push(`<h${lv}>${inline(m[2].replace(/\s+#+\s*$/, ''))}</h${lv}>`);
      i++;
    } else if (HR.test(line)) {
      out.push('<hr>');
      i++;
    } else if (QUOTE.test(line)) {
      const buf = [];
      while (i < lines.length && QUOTE.test(lines[i])) buf.push(lines[i++].replace(/^\s*&gt;\s?/, ''));
      out.push(`<blockquote>${blocks(buf)}</blockquote>`);
    } else if (isTable(lines, i)) {
      const head = cells(line);
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++) rows.push(cells(lines[i]));
      out.push(
        '<div class="table-wrap"><table><thead><tr>' + head.map((c) => `<th>${c}</th>`).join('') + '</tr></thead><tbody>' +
        rows.map((r) => '<tr>' + head.map((_, k) => `<td>${r[k] ?? ''}</td>`).join('') + '</tr>').join('') +
        '</tbody></table></div>',
      );
    } else if ((m = line.match(LI))) {
      const ordered = /\d/.test(m[2]);
      const start = ordered ? parseInt(m[2], 10) : 1;
      const items = [];
      while (i < lines.length && (m = lines[i].match(LI))) {
        const nested = m[1].length >= 2 && items.length;
        if (!nested && /\d/.test(m[2]) !== ordered) break; // "- a" then "1. b" → two lists
        if (nested) {
          const last = items[items.length - 1];
          last.subOrdered ??= /\d/.test(m[2]);
          last.sub.push({ text: m[3], sub: [] });
        } else items.push({ text: m[3], sub: [] });
        for (i++; i < lines.length && /^\s{2,}\S/.test(lines[i]) && !LI.test(lines[i]); i++) {
          const last = items[items.length - 1];
          (last.sub.at(-1) || last).text += ' ' + lines[i].trim();
        }
      }
      out.push(list(items, ordered, start));
    } else {
      const buf = [];
      while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) buf.push(inline(lines[i++].trim()));
      if (!buf.length) buf.push(inline(lines[i++].trim())); // safety: always advance
      out.push(`<p>${buf.join('<br>')}</p>`);
    }
  }
  return out.join('');
}

export function renderMarkdown(src) {
  const text = String(src ?? '').replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
  return blocks(escapeHtml(text).split('\n'));
}

/** <div class="md"> with rendered markdown */
export function md(src) {
  const el = document.createElement('div');
  el.className = 'md';
  el.innerHTML = renderMarkdown(src); // safe: renderMarkdown escapes everything first
  return el;
}
