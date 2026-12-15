import { deleteProject, getAll, put } from '../db.js';
import { imageUrl } from '../images.js';
import { STEPS } from '../steps.js';
import { fmtDate, h, section, toast, uid } from '../ui.js';

export const doneCount = (p) => STEPS.filter((s) => p.done?.[s.n]).length;
export const firstOpenStep = (p) => STEPS.find((s) => !p.done?.[s.n]) || null;

export async function projectsView(_, ctx) {
  const [projects, images, records] = await Promise.all(['projects', 'images', 'records'].map(getAll));
  projects.sort((a, b) => b.updatedAt - a.updatedAt);

  const name = h('input', { id: 'new-project-name', required: true, maxlength: 80, placeholder: '예: 수채화 동화풍 / 셀 애니 캐릭터' });
  const goal = h('textarea', { id: 'new-project-goal', rows: 2, maxlength: 2000, placeholder: '예: 3개월 안에 이 그림체로 내 캐릭터를 그리고 싶어요 (선택)' });
  const form = h('form', { class: 'form', id: 'new-project-form' },
    h('label', { class: 'field' }, h('span', {}, '프로젝트 이름'), name),
    h('label', { class: 'field' }, h('span', {}, '학습 목표 (선택)'), goal),
    h('div', { class: 'row' }, h('button', { type: 'submit', class: 'btn primary' }, '＋ 프로젝트 만들기')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const now = Date.now();
    const p = {
      id: uid(), name: name.value.trim() || '새 프로젝트', goal: goal.value.trim(), styleDesc: '', connectionId: null,
      styleSheet: '', mySheet: '', done: {}, createdAt: now, updatedAt: now,
    };
    await put('projects', p);
    toast('새 프로젝트를 만들었어요! 레퍼런스부터 모아 볼까요? 📥', 'success');
    location.hash = `#/project/${p.id}/1`;
  });

  const card = (p) => {
    const cover = images.filter((i) => i.projectId === p.id && i.kind === 'ref').sort((a, b) => a.createdAt - b.createdAt)[0];
    const n = doneCount(p);
    const open = firstOpenStep(p);
    const href = `#/project/${p.id}`;
    return h('article', { class: 'project-card', 'data-id': p.id },
      h('a', { href, class: 'cover', 'aria-label': `${p.name} 열기` },
        cover ? h('img', { src: imageUrl(cover), alt: '' }) : h('span', { class: 'cover-empty', 'aria-hidden': 'true' }, '🎨')),
      h('div', { class: 'project-body' },
        h('h3', {}, h('a', { href }, p.name)),
        p.goal && h('p', { class: 'muted clamp' }, p.goal),
        h('div', { class: 'progress-line' },
          h('progress', { max: 6, value: n, 'aria-label': '진행률' }),
          h('span', { class: 'progress-text' }, `6단계 중 ${n}`)),
        h('p', { class: 'small' }, open ? `지금: ${open.n}. ${open.title} ${open.emoji}` : '모든 단계 완료! 🎉'),
        h('p', { class: 'small muted' }, `최근 수정 ${fmtDate(p.updatedAt)}`),
        h('div', { class: 'row' },
          h('button', { type: 'button', class: 'btn ghost small', onclick: async () => {
            const next = prompt('새 프로젝트 이름', p.name)?.trim();
            if (!next || next === p.name) return;
            await put('projects', { ...p, name: next.slice(0, 80), updatedAt: Date.now() });
            toast('이름을 바꿨어요 ✏️', 'success');
            ctx.refresh();
          } }, '이름 변경'),
          h('button', { type: 'button', class: 'btn danger small', onclick: async () => {
            const imgs = images.filter((i) => i.projectId === p.id).length;
            const recs = records.filter((r) => r.projectId === p.id).length;
            if (!confirm(`"${p.name}" 프로젝트를 지울까요?\n이미지 ${imgs}장과 AI 기록 ${recs}개도 함께 사라지고, 되돌릴 수 없어요.`)) return;
            await deleteProject(p.id);
            toast('프로젝트를 지웠어요 🗑️');
            ctx.refresh();
          } }, '삭제'))));
  };

  return h('div', { class: 'stack' },
    h('h1', {}, '내 프로젝트 🗂️'),
    projects.length
      ? h('div', { class: 'project-grid' }, projects.map(card))
      : h('p', { class: 'empty' }, '아직 프로젝트가 없어요. 배우고 싶은 그림체 하나로 첫 프로젝트를 만들어 봐요! ✨'),
    section('새 프로젝트', form));
}
