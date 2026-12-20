// JSON backup: images travel as data URLs, API keys are dropped unless asked for.
// parseBackup is a trust boundary: it whitelists fields and accepts only data:image/ URLs.
import { getAll } from './db.js';
import { providerOf } from './llm.js';
import { SHEETS } from './sheets.js';
import { AXIS_KEYS, BRUSHES, cleanText, LEVEL_NAMES, LESSONS, METHODS } from './steps.js';

const blobToDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });

export async function buildBackup({ includeKeys = false } = {}) {
  const [connections, projects, images, records, meta] = await Promise.all(
    ['connections', 'projects', 'images', 'records', 'meta'].map(getAll),
  );
  return {
    app: 'drawing-coach',
    version: 1,
    exportedAt: new Date().toISOString(),
    includesKeys: includeKeys,
    connections: connections.map((c) => (includeKeys ? c : { ...c, apiKey: '' })),
    projects: projects.map(({ session, ...p }) => p), // the chat id belongs to one key's server-side history
    records,
    meta,
    images: await Promise.all(images.map(async ({ blob, ...rest }) => ({ ...rest, dataUrl: await blobToDataUrl(blob) }))),
  };
}

const DATA_URL = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/;
const ID = /^[\w-]{1,64}$/;
const fail = (msg) => { throw new Error(`백업 파일을 읽을 수 없어요: ${msg}`); };
const str = (v, max = 200_000) => (typeof v === 'string' ? v.slice(0, max) : '');
const time = (v) => (Number.isFinite(v) ? v : Date.now());
const num = (v) => (Number.isFinite(v) ? v : 0);
const step = (v) => (Number.isInteger(v) && v >= 1 && v <= 6 ? v : fail('단계 번호가 잘못됐어요.'));
const id = (v, what) => (typeof v === 'string' && ID.test(v) ? v : fail(`${what} id가 잘못됐어요.`));
/** 수준: 이름 4개 중 하나일 때만, 승급 기록은 이름·시험 기록 id 형식이 맞는 것만 */
const level = (v) => (LEVEL_NAMES.includes(v?.start) && LEVEL_NAMES.includes(v?.current) ? {
  start: v.start, current: v.current, diagnosed: v.diagnosed === true, at: num(v.at),
  history: (Array.isArray(v.history) ? v.history : [])
    .filter((x) => LEVEL_NAMES.includes(x?.from) && LEVEL_NAMES.includes(x?.to) && typeof x.examId === 'string' && ID.test(x.examId))
    .map((x) => ({ from: x.from, to: x.to, examId: x.examId, at: num(x.at) })).slice(-10), // 최근 10개 (마지막 승급이 "올라온 수준" 문구를 정한다)
} : undefined);
const sameOrigin = (url, base) => { try { return new URL(url).origin === new URL(base).origin; } catch { return false; } };

function dataUrlToBlob(url) {
  const comma = url.indexOf(',');
  const mime = url.slice(5, url.indexOf(';'));
  let bin;
  try { bin = atob(url.slice(comma + 1)); } catch { fail('이미지 데이터가 깨져 있어요.'); }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** Validate + sanitize; returns rows per store, ready for db.replaceAll. Throws Error with a Korean message. */
const LESSON_IDS = new Set(LESSONS.map((l) => l.id));
/** 레슨 진행: 아는 레슨 id만, 상태는 done/skipped만. 코치가 채운 문구(plan)는 cleanText로 다시 거른다. */
function lessons(v) {
  const out = {};
  if (!v || typeof v !== 'object') return out;
  for (const [lid, x] of Object.entries(v)) {
    if (!LESSON_IDS.has(lid) || !x || typeof x !== 'object') continue;
    const e = {};
    if (x.status === 'done' || x.status === 'skipped') e.status = x.status;
    if (Number.isFinite(x.tries)) e.tries = Math.min(99, Math.max(0, Math.floor(x.tries)));
    if (Number.isFinite(x.at)) e.at = x.at;
    if (x.plan && typeof x.plan === 'object') {
      e.plan = {};
      for (const k of ['subject', 'rule', 'task']) if (typeof x.plan[k] === 'string') e.plan[k] = cleanText(x.plan[k]);
      if (Object.hasOwn(BRUSHES, x.plan.brush)) e.plan.brush = x.plan.brush;
    }
    out[lid] = e;
  }
  return out;
}

export function parseBackup(text) {
  let d;
  try { d = JSON.parse(text); } catch { fail('JSON 형식이 아니에요.'); }
  if (d?.app !== 'drawing-coach' || d.version !== 1) fail('드로잉 코치 백업(버전 1)이 아니에요.');
  for (const k of ['connections', 'projects', 'images', 'records']) if (!Array.isArray(d[k])) fail(`"${k}" 목록이 없어요.`);

  // connections to platforms this app no longer has (older backups) are left out; everything else still loads.
  // SECURITY: a Base URL off the platform's own server goes back to the official one — a shared backup must not
  // aim the key the user types in next (and their drawings) at someone else's server.
  let rebased = 0;
  const connections = d.connections.filter((c) => providerOf(c?.provider)).map((c) => {
    const { base } = providerOf(c.provider);
    const url = str(c.baseUrl, 1000);
    const keep = sameOrigin(url, base);
    if (url && !keep) rebased++;
    return {
      id: id(c.id, '연결'), provider: c.provider, name: str(c.name, 200), model: str(c.model, 200), imageModel: str(c.imageModel, 200),
      apiKey: str(c.apiKey, 1000), baseUrl: keep ? url : base, createdAt: time(c.createdAt), updatedAt: time(c.updatedAt),
    };
  });

  const cids = new Set(connections.map((c) => c.id));

  const projects = d.projects.map((p) => ({
    id: id(p?.id, '프로젝트'),
    name: str(p.name, 200) || '이름 없는 프로젝트',
    goal: str(p.goal, 5000),
    styleDesc: str(p.styleDesc, 5000),
    connectionId: cids.has(p.connectionId) ? p.connectionId : null, // a left-out connection → the default
    styleSheet: str(p.styleSheet),
    mySheet: str(p.mySheet),
    fillRefs: p.fillRefs === true,
    level: level(p.level),
    lessons: lessons(p.lessons),
    done: Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [n, p.done?.[n] === true])),
    createdAt: time(p.createdAt),
    updatedAt: time(p.updatedAt),
  }));
  const pids = new Set(projects.map((p) => p.id));
  const owned = (pid) => (pids.has(pid) ? pid : fail('없는 프로젝트를 가리키는 항목이 있어요.'));

  const images = d.images.map((i) => {
    if (typeof i?.dataUrl !== 'string' || !DATA_URL.test(i.dataUrl)) fail('이미지는 data:image/ 형식(PNG/JPEG/WebP/GIF)만 받을 수 있어요.');
    return {
      id: id(i.id, '이미지'), projectId: owned(i.projectId), step: step(i.step), kind: str(i.kind, 20), fill: i.fill === true,
      blob: dataUrlToBlob(i.dataUrl), width: num(i.width), height: num(i.height), createdAt: time(i.createdAt),
    };
  });

  const records = d.records.map((r) => {
    const meta = {};
    for (const k of ['subject', 'focus', 'originalId', 'assignmentId']) if (typeof r?.meta?.[k] === 'string') meta[k] = r.meta[k].slice(0, 200);
    if (Object.hasOwn(SHEETS, r?.meta?.sheet)) meta.sheet = r.meta.sheet; // 앱이 그린 연습지 종류
    if (LESSON_IDS.has(r?.meta?.lessonId)) meta.lessonId = r.meta.lessonId; // 레슨 id (아는 것만)
    if (Number.isFinite(r?.meta?.attempt)) meta.attempt = Math.min(999, Math.max(1, Math.floor(r.meta.attempt)));
    if (Array.isArray(r?.meta?.checks)) meta.checks = r.meta.checks.slice(0, 8).map((c) => (['o', 'm', 'x', 'n'].includes(c) ? c : null));
    if (Number.isFinite(r?.meta?.score)) meta.score = Math.min(10, Math.max(0, r.meta.score));
    if (r?.meta?.diag === true) meta.diag = true;
    if (r?.meta?.exam === true) meta.exam = true;
    if (r?.meta?.part === 'vary') meta.part = 'vary'; // 졸업 시험 2부(변주)와 그 소재 그림. 없으면 따라 그리기
    if (typeof r?.meta?.method === 'string' && Object.hasOwn(METHODS, r.meta.method)) meta.method = r.meta.method; // 진단·시험을 어떻게 그렸는지 (트레이싱 태그)
    for (const k of ['from', 'target']) if (LEVEL_NAMES.includes(r?.meta?.[k])) meta[k] = r.meta[k]; // 졸업 시험의 현재·목표 수준
    if (r?.meta?.axes && typeof r.meta.axes === 'object') { // 진단의 열 항목 점수: 아는 키만, 0~10 숫자만
      const axes = {};
      for (const k of AXIS_KEYS) if (Number.isFinite(r.meta.axes[k])) axes[k] = Math.min(10, Math.max(0, r.meta.axes[k]));
      if (Object.keys(axes).length) meta.axes = axes;
    }
    return {
      id: id(r?.id, '기록'), projectId: owned(r.projectId), step: step(r.step), kind: str(r.kind, 20), text: str(r.text), prompt: str(r.prompt),
      imageIds: Array.isArray(r.imageIds) ? r.imageIds.filter((x) => typeof x === 'string' && ID.test(x)) : [],
      meta, model: str(r.model, 300), createdAt: time(r.createdAt),
    };
  });

  const examIds = new Set(records.filter((r) => r.kind === 'exam').map((r) => r.id)); // 승급 기록은 실제 시험 기록을 가리킬 때만
  for (const p of projects) if (p.level) p.level.history = p.level.history.filter((x) => examIds.has(x.examId));

  const def = Array.isArray(d.meta) ? d.meta.find((m) => m?.key === 'defaultConnectionId' && cids.has(m.value)) : null;
  return {
    connections, projects, images, records, meta: def ? [{ key: def.key, value: def.value }] : [],
    dropped: d.connections.length - connections.length, rebased, // not stores: replaceAll ignores them
  };
}
