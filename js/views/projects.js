import { deleteProject, getAll, put } from '../db.js';
import { icon } from '../icons.js';
import { imageUrl } from '../images.js';
import { FEEDBACK_KINDS, VISIBLE_STEPS } from '../steps.js';
import { fmtShort, h, toast, uid } from '../ui.js';

const TOTAL = VISIBLE_STEPS.length; // 화면에 보이는 단계 수 (5)
export const doneCount = (p) => VISIBLE_STEPS.filter((s) => p.done?.[s.n]).length;
export const firstOpenStep = (p) => VISIBLE_STEPS.find((s) => !p.done?.[s.n]) || null;
/** 수준별 회차: 승급할 때마다 3~5단계를 새로 돈다. 저장 필드 없이 승급 기록 수로 센다. 수준이 없으면 ''. */
export const roundLabel = (p) => (p.level ? `회차 ${(p.level.history?.length ?? 0) + 1} · ${p.level.current}` : '');

/** 코치 답장에서 "다음에 고칠 것: …" 한 줄을 뽑는다. 새 저장 필드 없이 화면에서 읽는다. */
export const nextFix = (text) => (text || '').match(/다음에 고칠 것\s*[:：]\s*(.+)$/m)?.[1].replace(/\*+/g, '').trim() || '';
export const latestFix = (records, projectId) => {
  const r = records.filter((x) => x.projectId === projectId && FEEDBACK_KINDS.includes(x.kind) && nextFix(x.text)).sort((a, b) => b.createdAt - a.createdAt)[0];
  return r ? nextFix(r.text) : '';
};

export async function projectsView(_, ctx) {
  const [projects, images, records] = await Promise.all(['projects', 'images', 'records'].map(getAll));
  projects.sort((a, b) => b.updatedAt - a.updatedAt);

  const coverOf = (p) => images.filter((i) => i.projectId === p.id && i.kind === 'ref').sort((a, b) => a.createdAt - b.createdAt)[0];
  const cover = (p, href) => {
    const c = coverOf(p);
    return c
      ? h('a', { href, class: 'cover', 'aria-label': `${p.name} 열기` }, h('img', { src: imageUrl(c), alt: '' }))
      : h('a', { href, class: 'cover empty-cover', 'aria-label': `${p.name} 열기` }, '레퍼런스를 올리면 표지가 돼요');
  };

  // ---- 새 프로젝트 모달 (아이디는 e2e와 공유) ----
  const name = h('input', { id: 'new-project-name', required: true, maxlength: 80, placeholder: '예: 수채화 동화풍 / 셀 애니 캐릭터' });
  const goal = h('textarea', { id: 'new-project-goal', rows: 3, maxlength: 2000, placeholder: '예: 3개월 안에 이 그림체로 내 캐릭터를 그리고 싶어요 (선택)' });
  const close = () => modal.close();
  const form = h('form', { class: 'form', id: 'new-project-form' },
    h('label', { class: 'field' }, h('span', {}, '프로젝트 이름'), name),
    h('label', { class: 'field' }, h('span', {}, '학습 목표 ', h('small', {}, '(선택)')), goal),
    h('p', { class: 'next-hint' }, icon('arrow-right', { size: 16 }), '만들면 1단계 \'수집\'으로 바로 이동해요. 레퍼런스부터 모아 봐요.'),
    h('div', { class: 'modal-foot' },
      h('button', { type: 'button', class: 'btn', onclick: close }, '취소'),
      h('button', { type: 'submit', class: 'btn primary' }, '프로젝트 만들기')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const now = Date.now();
    const p = {
      id: uid(), name: name.value.trim() || '새 프로젝트', goal: goal.value.trim(), styleDesc: '', connectionId: null,
      styleSheet: '', mySheet: '', done: {}, createdAt: now, updatedAt: now,
    };
    await put('projects', p);
    toast('새 프로젝트를 만들었어요. 레퍼런스부터 모아 볼까요?', 'success');
    location.hash = `#/project/${p.id}/1`;
  });
  const modal = h('dialog', { class: 'modal', 'aria-labelledby': 'new-project-title' },
    h('div', { class: 'modal-head' },
      h('div', {}, h('h2', { id: 'new-project-title' }, '새 프로젝트'), h('p', {}, '한 프로젝트 = 한 그림체. 배우고 싶은 그림체 하나를 정해요.')),
      h('button', { type: 'button', class: 'modal-close', 'aria-label': '닫기', onclick: close }, icon('close'))),
    form);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); }); // 바깥(배경) 클릭
  modal.addEventListener('close', () => form.reset());
  const openModal = () => { modal.showModal(); name.focus(); };

  // ---- 카드 ----
  const card = (p) => {
    const n = doneCount(p);
    const open = firstOpenStep(p);
    const href = `#/project/${p.id}`;
    const menu = h('details', { class: 'menu' }, h('summary', { 'aria-label': `${p.name} 메뉴` }, icon('more')));
    const item = (label, cls, fn) => h('button', { type: 'button', class: `btn small ${cls}`, onclick: () => { menu.open = false; fn(); } }, label);
    menu.append(h('div', { class: 'menu-pop' },
      item('이름 변경', 'ghost', async () => {
        const next = prompt('새 프로젝트 이름', p.name)?.trim();
        if (!next || next === p.name) return;
        await put('projects', { ...p, name: next.slice(0, 80), updatedAt: Date.now() });
        toast('이름을 바꿨어요', 'success');
        ctx.refresh();
      }),
      item('삭제', 'danger', async () => {
        const imgs = images.filter((i) => i.projectId === p.id).length;
        const recs = records.filter((r) => r.projectId === p.id).length;
        if (!confirm(`"${p.name}" 프로젝트를 지울까요?\n이미지 ${imgs}장과 AI 기록 ${recs}개도 함께 사라지고, 되돌릴 수 없어요.`)) return;
        await deleteProject(p.id);
        toast('프로젝트를 지웠어요');
        ctx.refresh();
      })));
    return h('article', { class: 'card project-card', 'data-id': p.id },
      cover(p, href),
      h('div', { class: 'project-body' },
        h('h3', {}, h('a', { href }, p.name)),
        h('div', { class: 'segs' + (n === TOTAL ? ' ok' : ''), role: 'img', 'aria-label': `${n} / ${TOTAL} 단계 완료` },
          VISIBLE_STEPS.map((s) => h('span', { class: p.done?.[s.n] ? 'on' : s.n === open?.n ? 'cur' : '' }))),
        h('p', { class: 'progress-text' + (n === TOTAL ? ' done' : '') }, `${n} / ${TOTAL} 완료`),
        h('p', { class: 'now' }, open ? `${open.no}단계 ${open.title}` : '모든 단계 완료'),
        h('p', { class: 'small muted' }, `${fmtShort(p.updatedAt)} 수정${p.level ? ` · ${roundLabel(p)}` : ''}`),
        menu));
  };

  // ---- 이어서 하기: 가장 최근에 만진, 아직 끝나지 않은 프로젝트 ----
  const cur = projects.find((p) => firstOpenStep(p));
  const continueCard = () => {
    const open = firstOpenStep(cur);
    const fix = latestFix(records, cur.id);
    const href = `#/project/${cur.id}/${open.n}`;
    return h('section', { class: 'card continue', 'aria-label': '이어서 하기' },
      cover(cur, href),
      h('div', { class: 'continue-body' },
        h('span', { class: 'mono-label' }, 'CONTINUE'),
        h('h2', {}, cur.name),
        h('p', {}, `${cur.level ? `${roundLabel(cur)} · ` : ''}${open.no}단계 ${open.title} · ${doneCount(cur)} / ${TOTAL} 완료`),
        fix && h('div', { class: 'fix-band' }, h('strong', {}, '다음에 고칠 것'), h('span', { class: 'hl' }, fix)),
        h('div', { class: 'row' }, h('a', { class: 'btn dark', href }, `${open.no}단계 이어서 하기`, icon('arrow-right', { size: 18 })))));
  };

  return h('div', { class: 'stack' },
    h('div', { class: 'page-head' },
      h('div', {}, h('h1', {}, '작업대'), h('p', {}, '프로젝트 하나가 그림체 하나예요. 지금 연습하는 그림체를 골라 이어서 해요.')),
      h('button', { type: 'button', class: 'btn primary', onclick: openModal }, icon('plus', { size: 18 }), '새 프로젝트')),
    cur && continueCard(),
    projects.length
      ? [h('div', { class: 'section-head' }, h('h2', {}, '내 프로젝트', h('span', { class: 'count' }, projects.length))),
        h('div', { class: 'project-grid' }, projects.map(card), h('button', { type: 'button', class: 'add-card', onclick: openModal }, icon('plus', { size: 24 }), '새 프로젝트'))]
      : h('p', { class: 'empty' }, '아직 프로젝트가 없어요. 배우고 싶은 그림체 하나로 첫 프로젝트를 만들어 봐요.'),
    modal);
}
