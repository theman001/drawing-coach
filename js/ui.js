import { icon } from './icons.js';

// DOM helpers. Text always goes in as text nodes; nothing here touches innerHTML.

/** h('button', { class: 'btn', onclick }, '텍스트', childEl) */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'value') value = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  if (value !== undefined) el.value = value; // after children so <select> options exist
  return el;
}

// crypto.randomUUID needs a secure context; getRandomValues works on plain-http LAN too.
export const uid = () =>
  Date.now().toString(36) + '-' + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');

export const fmtDate = (ts) =>
  new Date(ts).toLocaleString('ko-KR', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** "12.14 수정"-style short date for cards */
export const fmtShort = (ts) => { const d = new Date(ts); return `${d.getMonth() + 1}.${d.getDate()}`; };

export function fmtBytes(n) {
  if (!Number.isFinite(n)) return '?';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
}

export function toast(msg, type = 'info') {
  const el = h('div', { class: `toast ${type}`, role: type === 'error' ? 'alert' : 'status' }, msg);
  const box = document.getElementById('toasts');
  while (box.children.length >= 3) box.firstElementChild.remove();
  box.append(el);
  setTimeout(() => el.remove(), type === 'error' ? 7000 : 3500);
}

/** Card section with a title. */
export const section = (title, ...children) => h('section', { class: 'card' }, title && h('h2', {}, title), ...children);

/**
 * Image picker with drag & drop. Keeps files in memory until the caller takes them.
 * onChange(files) fires on every change; `auto` mode hands files over immediately and clears.
 */
export function filePicker({ multiple = true, max = 0, label = '이미지를 고르거나 여기로 끌어다 놓으세요', onChange } = {}) {
  let files = [];
  const input = h('input', { type: 'file', accept: 'image/*', multiple, class: 'visually-hidden' });
  const preview = h('div', { class: 'thumbs small' });
  const hint = h('span', { class: 'muted' });
  const urls = [];
  const set = (list) => {
    files = [...list].filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|heic|heif|bmp)$/i.test(f.name));
    if (!multiple) files = files.slice(0, 1);
    if (max && files.length > max) { toast(`최대 ${max}장까지만 고를 수 있어요. 앞의 ${max}장만 쓸게요.`, 'warn'); files = files.slice(0, max); }
    urls.splice(0).forEach(URL.revokeObjectURL);
    preview.replaceChildren(...files.map((f) => { const u = URL.createObjectURL(f); urls.push(u); return h('img', { class: 'thumb', src: u, alt: f.name }); }));
    hint.textContent = files.length ? `${files.length}장 선택됨` : '';
    onChange?.(files);
  };
  input.addEventListener('change', () => set(input.files));
  const zone = h('label', { class: 'dropzone' }, input, h('span', { class: 'dropzone-icon' }, icon('upload', { size: 28 })), h('strong', {}, label), hint);
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('over'); set(e.dataTransfer.files); });
  return {
    el: h('div', { class: 'picker' }, zone, preview),
    get files() { return files; },
    clear() { input.value = ''; set([]); },
  };
}
