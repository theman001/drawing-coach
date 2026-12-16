import { h, uid } from './ui.js';
import { put } from './db.js';

const MAX_SIDE = 1568;

/** Decode any browser-readable image, shrink to ≤1568px long side, flatten on white, encode JPEG 0.9. */
export async function toJpeg(file, maxSide = MAX_SIDE, quality = 0.9) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const hgt = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = Object.assign(document.createElement('canvas'), { width: w, height: hgt });
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, hgt);
    ctx.drawImage(img, 0, 0, w, hgt);
    const blob = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));
    if (!blob) throw new Error('encode');
    return { blob, width: w, height: hgt };
  } catch {
    throw new Error(`"${file.name}" 파일을 이미지로 읽지 못했어요. PNG나 JPEG로 내보내서 다시 올려 주세요.`);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Convert + store files; returns saved image rows. */
export async function saveImages(files, { projectId, step, kind }) {
  const rows = [];
  for (const f of files) {
    const { blob, width, height } = await toJpeg(f);
    // Safari Private Browsing can't keep Blobs in IndexedDB ("UnknownError: Error preparing Blob/File data")
    rows.push(await put('images', { id: uid(), projectId, step, kind, blob, width, height, createdAt: Date.now() }).catch((e) => {
      throw new Error(`이미지를 브라우저에 저장하지 못했어요. (${e?.name}) Safari 개인정보 보호 브라우징(비공개 탭)에서는 이미지를 저장할 수 없으니 일반 탭에서 열어 주세요. 저장 공간이 꽉 찼을 수도 있어요.`);
    }));
  }
  return rows;
}

// object URL cache: one URL per image, released once no <img> in the document shows it
const urlCache = new Map();
export function imageUrl(img) {
  if (!urlCache.has(img.id)) urlCache.set(img.id, URL.createObjectURL(img.blob));
  return urlCache.get(img.id);
}
/** Call after the view is swapped in. Revoking before that raced lazy thumbnails of the old view. */
export function pruneUrls() {
  const shown = new Set([...document.querySelectorAll('img')].map((i) => i.src));
  for (const [id, url] of urlCache) if (!shown.has(url)) { URL.revokeObjectURL(url); urlCache.delete(id); }
}

/** Clickable thumbnail that opens the lightbox. */
export function thumb(img, alt = '이미지') {
  return h('button', { type: 'button', class: 'thumb-btn', 'aria-label': `${alt} 크게 보기`, onclick: () => openLightbox(imageUrl(img), alt) },
    h('img', { class: 'thumb', src: imageUrl(img), alt, loading: 'lazy' }));
}

export function openLightbox(src, alt) {
  const dlg = document.getElementById('lightbox');
  const im = dlg.querySelector('img');
  im.src = src;
  im.alt = alt;
  dlg.showModal();
}

export function initLightbox() {
  const dlg = document.getElementById('lightbox');
  dlg.querySelector('.lightbox-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.tagName === 'IMG') dlg.close(); });
}
