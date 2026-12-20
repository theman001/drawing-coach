import { byProject, del, delMany, get, getAll, getMeta, put, resolveConnection } from '../db.js';
import { icon } from '../icons.js';
import { saveImages, thumb, imageUrl } from '../images.js';
import { callLLM, canSession, generateImage, SESSION_DAYS, SESSION_KEEP, SESSION_TURNS } from '../llm.js';
import { md } from '../markdown.js';
import { drawSheet, SHEETS } from '../sheets.js';
import { METHOD_DEFAULT, METHODS, buildHistory, buildImageBriefPrompt, buildSystemPrompt, CHECK_MISS, CHECK_SYSTEM, checkPrompt, examPart, examState, examVerdict, FEEDBACK_KINDS, judgeLevel, lastFixOf, lessonById, lessonCheckPrompt, lessonProgress, lessonsOf, lessonVerdict, parseDifficulty, parseLessonFill, simplerHint, perDrawing, scoreOf, TRACE_PENALTY, traceNote, toolsRows, KIND_LABEL, parseAxes, parseCheck, parseLessonChecks, parseRetry, parseScore, PROCREATE_PREAMBLE, PROMPTS, redrawHint, stepFocus, stepOf, VISIBLE_STEPS } from '../steps.js';
import { filePicker, fmtDate, fmtShort, h, section, toast, uid } from '../ui.js';
import { levelCard, measured, radars } from './level.js';
import { firstOpenStep, nextFix, roundLabel } from './projects.js';

// 받침이 있으면(ㄹ 제외) '으로', 아니면 '로'
const toward = (w) => { const k = (w.charCodeAt(w.length - 1) - 0xac00) % 28; return k && k !== 8 ? '으로' : '로'; };
const byNewest = (a, b) => b.createdAt - a.createdAt;
const byOldest = (a, b) => a.createdAt - b.createdAt;

// AI 상태 위젯에 쓰는 이름: [무엇을, 어떻게]. "스타일 시트 작성중", "수준 진단 채점중"처럼 읽힌다
const AI_WORK = {
  dissect: ['스타일 시트', '작성'], diagnosis: ['수준 진단', '채점'], exam: ['졸업 시험', '채점'], copyFeedback: ['모작 피드백', '작성'],
  lesson: ['레슨 피드백', '작성'], drillAssign: ['미니 과제', '작성'], drillCheck: ['미니 과제 결과', '확인'], varyRules: ['적용 규칙', '작성'], varyScore: ['변주 결과', '채점'], ownCheck: ['자기화 점검', '작성'],
};
const drawWhat = (meta) => (meta.lessonId ? '레슨 연습 그림' : meta.diag ? '진단용 그림' : meta.exam ? '시험용 그림' : '연습 그림');
const picked = new Map(); // 프로젝트 id → 3단계에서 고른 레슨 id (화면 상태일 뿐이라 저장하지 않는다)

export async function projectView([id, stepStr], ctx) {
  const project = await get('projects', id);
  if (!project) {
    return section('프로젝트를 찾을 수 없어요', h('p', {}, '지워졌거나 주소가 바뀐 것 같아요.'), h('a', { href: '#/projects', class: 'btn' }, icon('arrow-left', { size: 18 }), '작업대로'));
  }
  if (!stepStr) {
    location.replace(`#/project/${id}/${firstOpenStep(project)?.n ?? 1}`);
    return null;
  }
  const n = Math.min(6, Math.max(1, Number(stepStr)));
  if (n === 4) { // 옛 드릴 단계(저장 번호 4)는 3단계 연습에 합쳐졌다. 옛 주소로 들어오면 3단계로 보낸다
    location.replace(`#/project/${id}/3`);
    return null;
  }
  const step = stepOf(n);
  project.done ??= {};

  const [images, records, conns, defaultId] = await Promise.all([
    byProject('images', id), byProject('records', id), getAll('connections'), getMeta('defaultConnectionId'),
  ]);
  const imgById = new Map(images.map((i) => [i.id, i]));
  const refs = images.filter((i) => i.kind === 'ref').sort(byOldest);
  const fills = images.filter((i) => i.kind === 'gen' && i.fill).sort(byOldest); // 옛 "레퍼런스 보충"으로 AI가 채운 원본 (이제 만들지 않고, 이미지 모델이 없을 때 연습 그림으로 고를 수 있다)
  const originals = [...refs, ...fills];
  const recs = records.sort(byNewest);
  const ofKind = (k) => recs.filter((r) => r.kind === k);
  const scored = ofKind('varyScore').filter((r) => Number.isFinite(r.meta?.score));
  const lessonScored = recs.filter((r) => (r.kind === 'lesson' || r.kind === 'copyFeedback') && Number.isFinite(r.meta?.score)); // 레슨 피드백(과 옛 모작 피드백)의 점수
  const levelNow = project.level?.current ?? '기초'; // 수준을 모르면 기초 레슨을 보여 준다
  const prog = lessonProgress(project, levelNow);
  const stats = {
    lessonDone: prog.done,
    lessonTotal: prog.total,
    highScores: perDrawing(scored).filter((r) => scoreOf(r) >= 7).length,
  };
  // 처음 채점된 진단이 수준을 정한 뒤(또는 승급한 뒤)의 진단은 측정만 남긴다
  const levelLocked = recs.some((r) => r.kind === 'diagnosis' && judgeLevel(r.meta?.axes)) || !!project.level?.history?.length;

  const save = (patch = {}) => put('projects', Object.assign(project, patch, { updatedAt: Date.now() }));
  // steps 1 and 2 complete themselves from data
  const auto = { 1: refs.length > 0, 2: !!project.styleSheet?.trim() };
  if (project.done[1] !== auto[1] || project.done[2] !== auto[2]) {
    project.done = { ...project.done, ...auto };
    await put('projects', project);
  }

  const status = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
  const lessonDrawStatus = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' }); // 3단계 레슨 연습 그림 (retry도 여기에 보인다)
  const diagStatus = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' }); // 2단계 수준 진단
  // AI 상태 위젯 (오른쪽 위젯 맨 위): 지금 AI가 하는 일을 보여 주고, 누르면 그 작업이 돌아가는 영역으로 데려간다.
  const aiLabel = h('span', { class: 'ai-label', 'aria-live': 'polite' }, '대기 중');
  const aiTime = h('span', { class: 'ai-time', 'aria-hidden': 'true' });
  const aiWidget = h('button', { type: 'button', class: 'ai-widget', id: 'ai-widget', 'data-state': 'idle', disabled: true, onclick: () => aiGoto() },
    h('span', { class: 'ai-dot', 'aria-hidden': 'true' }),
    h('span', { class: 'ai-text' }, h('span', { class: 'mono-label' }, 'AI 상태'), aiLabel),
    aiTime);
  let aiTarget = null; // 누르면 가는 곳: 그 작업의 진행·오류 문구가 있는 카드
  const aiSet = (state, label = '', statusEl = null, secs = '') => {
    aiWidget.dataset.state = state;
    aiWidget.disabled = state === 'idle';
    aiLabel.textContent = state === 'idle' ? '대기 중' : label;
    aiTime.textContent = state === 'busy' && secs !== '' ? `${secs}초` : '';
    if (statusEl) aiTarget = statusEl.closest('.card') || statusEl;
  };
  function aiGoto() {
    const el = aiTarget;
    if (!el?.isConnected) return;
    el.tabIndex = -1;
    el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    el.focus({ preventScroll: true });
    el.classList.add('flash');
    setTimeout(() => el.classList.remove('flash'), 1600);
  }
  const view = h('div', { class: 'stack project-view' });
  const recordList = h('div', { class: 'records' });

  /**
   * Save new uploads → ask the AI → store a record. On any failure the uploads are rolled back.
   * existing: already-stored images to send first (e.g. the original for a copy).
   * draw: 연습 그림. Two calls (reasoning model writes the image brief, image model paints it), one stored image.
   * statusEl: where the progress / error text goes.
   */
  async function runAI({ kind, text, files = [], fileKind, existing = [], meta = {}, draw = false, lesson = null, statusEl = draw && lesson ? lessonDrawStatus : status }) {
    const conn = await resolveConnection(project);
    if (!conn) {
      statusEl.className = 'status error';
      statusEl.replaceChildren('먼저 AI 코치를 연결해 주세요. ', h('a', { href: '#/settings' }, 'AI 코치 연결로 가기'));
      return false;
    }
    if (draw && !conn.imageModel) {
      statusEl.className = 'status error';
      statusEl.replaceChildren('이 연결에는 이미지 생성 모델이 없어요. ', h('a', { href: '#/settings' }, '설정에서 골라 주세요'));
      return false;
    }
    const sendsImages = files.length + existing.length > 0;
    let painting = false; // draw: false while the brief is written, true while the image is painted
    let phase = ''; // draw: '' → 'fill'(레슨 소재 정하기) → 'check' (진단·시험 그림이 채점에 쓸 근거를 갖췄는지 확인) → 'redraw' (모자라서 한 번 더)
    const buttons = [...view.querySelectorAll('.ai-btn, .record-actions button')];
    buttons.forEach((b) => { b.disabled = true; });
    statusEl.className = 'status busy';
    statusEl.removeAttribute('role');
    const t0 = Date.now();
    let writing = false;
    const tick = () => {
      const s = Math.round((Date.now() - t0) / 1000);
      const [noun, verb] = draw ? [drawWhat(meta), phase === 'fill' ? '소재 정하기' : phase === 'check' ? '점검' : phase === 'redraw' ? '다시 생성' : '생성'] : AI_WORK[kind] || ['코치 답장', '작성'];
      aiSet('busy', `${noun} ${verb}중`, draw ? statusEl : records_, s); // 글 답장은 "이 단계의 AI 기록" 맨 위 임시 카드에 실시간으로 써진다. 그림은 진행 문구가 있는 카드
      statusEl.textContent = draw
        ? (phase === 'fill' ? `이 레슨에서 그릴 소재를 정하는 중… ${s}초` : phase === 'check' ? (lesson ? `연습 그림 난이도를 확인하는 중… ${s}초` : `그림이 채점에 쓸 수 있는지 확인하는 중… ${s}초`) : phase === 'redraw' ? (lesson ? `연습 그림이 어려워 보여 더 단순하게 한 번 더 그리는 중… ${s}초 (최대 3분)` : `채점에 필요한 요소가 모자라 한 번 더 그리는 중… ${s}초 (최대 3분)`)
          : painting ? `그림을 그리는 중… ${s}초 (최대 3분)` : `코치가 그릴 장면을 구상하는 중… ${s}초`)
        : writing ? `코치가 답장을 쓰는 중… ${s}초` : `코치가 ${sendsImages ? '그림을 들여다보는' : '생각하는'} 중… ${s}초 (최대 3분)`;
    };
    tick();
    const timer = setInterval(tick, 1000);
    // Temporary card at the top of the records. Partial replies are untrusted too: md() only,
    // redrawn at most once per frame.
    const liveText = h('div');
    const live = h('article', { class: 'live-card', 'aria-busy': 'true' },
      h('header', { class: 'record-head' }, h('span', { class: 'badge accent' }, '코치가 쓰는 중…')), liveText);
    let latest = '';
    let queued = false;
    const onDelta = (t) => {
      latest = t;
      if (!writing) { writing = true; tick(); }
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; liveText.replaceChildren(md(latest)); });
    };
    if (!draw) recordList.prepend(live);
    let saved = [];
    try {
      let reply;
      let sent;
      let nextChat = ''; // the chat id to remember once this whole run has succeeded
      let chatStart = 0; // when this project's current chat began (records before it are not history)
      let turns = 0; // successful turns in the chat nextChat belongs to
      if (draw) {
        let plan = lesson && project.lessons?.[lesson.id]?.plan;
        if (lesson && !plan) { // 레슨을 처음 열 때 한 번: 스타일 시트와 학습자 약점을 보고 소재·규칙·과제·브러시 성격을 정한다. 못 읽으면 레슨의 기본 소재를 쓴다
          phase = 'fill';
          tick();
          const used = Object.values(project.lessons ?? {}).map((x) => x?.plan?.subject).filter(Boolean).slice(-12);
          plan = await callLLM(conn, { system: buildSystemPrompt(project, n, { records: recs }), text: PROMPTS.lessonFill({ lesson, used }) }, { timeoutMs: 60_000 }).then(parseLessonFill, () => null);
          if (plan) await save({ lessons: { ...project.lessons, [lesson.id]: { ...project.lessons?.[lesson.id], plan } } });
          phase = '';
        }
        if (lesson) meta.subject = plan?.subject || lesson.subject;
        reply = await callLLM(conn, { system: buildImageBriefPrompt(project, n, lesson ? { lesson, plan } : { neutral: n === 5 || meta.part === 'vary' }), text });
        painting = true;
        tick();
        let blob = await generateImage(conn, { prompt: reply.slice(0, 1500) });
        if ((meta.diag || meta.exam) && meta.part !== 'vary') { // 변주 소재는 그림체가 없어 검수하지 않는다. 채점할 근거(선·비율·명암·색·질감·구도)가 그림에 없으면 점수를 못 매긴다: 비전 모델로 확인하고, 모자라면 딱 한 번 다시 그린다
          phase = 'check';
          tick();
          const missing = await callLLM(conn, { system: CHECK_SYSTEM, text: checkPrompt(), images: [blob] }, { timeoutMs: 60_000 }).then(parseCheck, () => null); // 검수가 실패해도 그림은 그대로 쓴다
          if (missing && missing.length >= CHECK_MISS) {
            phase = 'redraw';
            tick();
            blob = await generateImage(conn, { prompt: reply.slice(0, 1300) + redrawHint(missing) }).catch(() => blob); // 다시 그리기가 실패하면 처음 그림을 쓴다
          }
          phase = '';
        }
        if (lesson) { // 레슨 난이도 점검: 기준보다 복잡하면 딱 한 번 더 단순하게 다시 그린다. 점검이나 다시 그리기가 실패하면 처음 그림을 쓴다
          phase = 'check';
          tick();
          const tooHard = await callLLM(conn, { system: CHECK_SYSTEM, text: lessonCheckPrompt(lesson), images: [blob] }, { timeoutMs: 60_000 }).then(parseDifficulty, () => null);
          if (tooHard) {
            phase = 'redraw';
            tick();
            blob = await generateImage(conn, { prompt: reply.slice(0, 1300) + simplerHint }).catch(() => blob);
          }
          phase = '';
        }
        saved = await saveImages([new File([blob], 'ai-image', { type: blob.type })], { projectId: id, step: n, kind: 'gen' });
        sent = saved;
      } else {
        saved = files.length ? await saveImages(files, { projectId: id, step: n, kind: fileKind }) : [];
        sent = [...existing, ...saved];
        // Gemini·OpenAI·xAI: 프로젝트마다 서버 대화 하나를 이어 가고, Procreate 안내는 첫 턴에만 보낸다 (시스템 프롬프트엔 안 넣는다).
        // 진단·졸업 시험 채점과 그림체 해부(레퍼런스 최대 8장)는 대화 밖에서 한 번만 보낸다: 채점이 지난 칭찬·점수에 끌려가지 않게,
        // 해부 그림이 대화에 남아 요청마다 다시 과금되지 않게. 해부 결과는 기록·스타일 시트로 다음 대화에 닿는다.
        const scoring = kind === 'diagnosis' || kind === 'exam';
        const chat = canSession(conn) && !scoring && kind !== 'dissect';
        const old = chat ? project.session : undefined; // the saved chat; undefined after "새 대화로 시작" (then nothing from before is sent)
        // the chat belongs to one connection, one server address (editing the Base URL keeps the connection id) and one model,
        // and the platform forgets it after its retention time
        const usable = old && old.connId === conn.id && old.base === (conn.baseUrl || '') && (!old.model || old.model === conn.model)
          && !(SESSION_DAYS[conn.provider] && Date.now() - old.at > (SESSION_DAYS[conn.provider] - 1) * 864e5);
        const full = usable && (old.turns ?? 0) >= SESSION_TURNS; // 앞 턴이 매번 다시 과금되니 길어진 대화는 새 대화로 정리한다
        const history = old ? buildHistory(recs, old.start ?? 0) : ''; // a chat that replaces a lost one starts with the local records
        if (history && !usable) toast('이어 가던 대화를 쓸 수 없어서(보관 기간이 지났거나 연결·모델이 바뀌었어요) 최근 기록을 새 대화에 같이 보냈어요.', 'warn');
        chatStart = old ? old.start ?? 0 : Date.now();
        let fresh = !usable || full;
        const tidied = '대화가 길어져서 새 대화로 정리했어요. 최근 기록을 같이 보냈어요.';
        const session = chat && {
          previousId: fresh ? '' : old.id,
          preamble: PROCREATE_PREAMBLE,
          history, // also used when the server turns out to have lost the chat
          onId: (v) => { nextChat = v; },
          onReset: (e) => { // e.code 'context': the chat grew past what the model reads at once
            fresh = true;
            toast(e?.code === 'context' ? tidied : '이어 가던 대화가 서버에서 사라져서 새 대화로 시작했어요. 최근 기록을 같이 보냈어요.', 'warn');
          },
        };
        reply = await callLLM(conn, { system: buildSystemPrompt(project, n, { guide: !chat, records: recs, scoring }), text, images: sent.map((i) => i.blob) }, { onDelta, session: session || undefined });
        if (full) toast(tidied, 'warn');
        turns = fresh ? 1 : (old.turns ?? 0) + 1;
      }
      if (kind === 'varyScore' || kind === 'copyFeedback' || kind === 'lesson') meta.score = parseScore(reply) ?? undefined;
      if (kind === 'lesson') { // 체크 항목별 결과(○△×)는 답장 줄에서 읽는다. 못 읽은 칸은 null
        const lsn = lesson ?? lessonById(meta.lessonId);
        if (lsn) meta.checks = parseLessonChecks(reply, lsn.checks.length);
      }
      let levelPatch; // 진단: 열 항목을 읽으면 기록에 점수를 남긴다. 수준은 처음 채점된 진단만 정한다 (다시 진단해서 수준을 굴리거나 시험을 건너뛰지 못하게)
      if (kind === 'diagnosis') {
        delete meta.axes; delete meta.score;
        const axes = parseAxes(reply);
        const j = judgeLevel(axes, meta.method);
        if (j) {
          meta.axes = axes; meta.score = j.overall;
          if (!levelLocked) levelPatch = { level: { start: j.level, current: j.level, diagnosed: true, at: Date.now(), history: [] } };
        }
      }
      if (kind === 'exam') { // 합격은 저장하지 않고 axes와 합격선에서 다시 계산한다 (examVerdict)
        delete meta.axes; delete meta.score;
        const axes = parseAxes(reply);
        const v = examVerdict(axes, meta.from, meta.method);
        if (v) { meta.axes = axes; meta.score = v.overall; }
      }
      await save(nextChat ? { session: { connId: conn.id, base: conn.baseUrl || '', model: conn.model, id: nextChat, at: Date.now(), start: chatStart, turns } } : undefined); // before the record: if this fails, the rollback below leaves no record pointing at a deleted image
      await put('records', {
        id: uid(), projectId: id, step: n, kind, text: reply, prompt: text, imageIds: sent.map((i) => i.id), meta,
        model: `${conn.name} · ${conn.model}${draw ? ` / ${conn.imageModel}` : ''}`, createdAt: Date.now(),
      });
      if (kind === 'lesson' && lesson) { // 시도 횟수 (레슨 목록의 진행 표시에 쓴다)
        const old = project.lessons?.[lesson.id];
        await save({ lessons: { ...project.lessons, [lesson.id]: { ...old, tries: (old?.tries ?? 0) + 1 } } });
      }
      if (levelPatch) await save(levelPatch); // 기록이 저장된 뒤에: 점수 기록 없이 "진단됨"만 남지 않게
      toast(draw ? '연습 그림이 도착했어요' : '코치의 답장이 도착했어요', 'success');
      ctx.refresh();
      return true;
    } catch (e) {
      live.remove(); // a half-written reply is never kept (no-op for draw: the card was never shown)
      if (saved.length) await delMany('images', saved.map((i) => i.id));
      statusEl.className = 'status error';
      statusEl.setAttribute('role', 'alert');
      statusEl.textContent = `${e.message}${saved.length && !draw ? '\n방금 올린 이미지는 저장하지 않았어요. 다시 시도해 주세요.' : ''}`;
      const [noun, verb] = draw ? [drawWhat(meta), '생성'] : AI_WORK[kind] || ['코치 답장', '작성'];
      aiSet('error', `${noun} ${verb} 실패`, statusEl);
      return false;
    } finally {
      clearInterval(timer);
      buttons.forEach((b) => { b.disabled = false; });
    }
  }

  const aiBtn = (label, onclick, primary = true) => h('button', { type: 'button', class: `btn${primary ? ' primary' : ''} ai-btn`, onclick }, label);
  const field = (label, input) => h('label', { class: 'field' }, h('span', {}, label), input);
  /** 진단·졸업 시험 제출 때 "어떻게 그렸는지" 고르기 (점수 신뢰도에 쓰이고, 트레이싱이면 기록에 태그가 붙는다) */
  const methodPick = (id) => h('select', { id, 'aria-label': '그린 방식' }, Object.entries(METHODS).map(([k, label]) => h('option', { value: k }, label)));
  const memoBox = (id, placeholder = '헷갈렸던 점, 의도한 점 등 (선택)') => h('textarea', { id, rows: 2, maxlength: 2000, placeholder });
  const needRefs = () => h('p', { class: 'empty' }, '먼저 ', h('a', { href: `#/project/${id}/1` }, '1단계에서 레퍼런스'), '를 올려 주세요.');
  const sheetWarning = () => !project.styleSheet?.trim() &&
    h('p', { class: 'hint warn' }, '아직 스타일 시트가 없어서 코치가 기준 없이 봐요. ', h('a', { href: `#/project/${id}/2` }, '2단계에서 저장'), '하는 걸 추천해요.');

  /** 2단계: 진단 그림을 만들고(AI), 한 번 따라 그려 올리면 두 축으로 채점해 시작 수준을 추정한다. 수준이 정해진 뒤의 진단은 측정만 한다. */
  function diagnosisBox() {
    if (!project.styleSheet?.trim()) return section('수준 진단', h('p', { class: 'hint' }, '스타일 시트를 저장하면 진단 그림을 만들 수 있어요.'));
    const imgRec = recs.find((r) => r.kind === 'practiceImage' && r.meta?.diag);
    const original = imgRec && imgById.get(imgRec.imageIds?.[0]);
    const picker = filePicker({ multiple: false, label: '진단 그림을 따라 그린 내 그림을 고르거나 끌어다 놓으세요' });
    const memo = memoBox('diag-memo');
    const method = methodPick('diag-method');
    method.value = METHOD_DEFAULT;
    return section('수준 진단',
      h('p', { class: 'muted' }, '스타일 시트의 규칙이 또렷이 보이는 쉬운 그림을 AI가 한 장 만들어요. 한 번 따라 그려 올리면 그림체 재현도와 드로잉 기본기를 채점하고 시작 수준을 추정해요. 한 장만 보는 추정이라 틀릴 수 있고, 오른쪽 "내 실력"에서 직접 바꿀 수 있어요.'),
      levelLocked && h('p', { class: 'hint' }, '이미 수준이 있어요. 다시 진단하면 측정 기록만 남고, 수준은 오른쪽 "내 실력"에서 직접 바꿔요.'),
      h('div', { class: 'pair' },
        h('div', {}, h('div', { class: 'pair-head' }, h('span', {}, '① 진단 그림 만들기')),
          original && h('div', { class: 'thumbs' }, thumb(original, '진단 그림')),
          h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ai-btn', id: 'diag-make', onclick: () =>
            runAI({ kind: 'practiceImage', draw: true, text: PROMPTS.practiceImageDiag(), meta: { diag: true }, statusEl: diagStatus }) }, original ? '다시 만들기' : '진단 그림 만들기')),
          h('p', { class: 'small muted' }, '이미지 모델 요금이 들어요. 누를 때만 만들어요. 채점에 필요한 요소가 모자라 보이면 한 번 더 그릴 수 있어요.')),
        h('div', {}, h('div', { class: 'pair-head' }, h('span', {}, '② 내 모작 올리기')), picker.el)),
      field('③ 어떻게 그렸나요?', method),
      field('④ 메모 (선택)', memo),
      h('div', { class: 'row' }, aiBtn('수준 진단 받기', () => {
        if (!original) return toast('먼저 진단 그림을 만들어 주세요.', 'warn');
        if (!picker.files.length) return toast('따라 그린 그림을 올려 주세요.', 'warn');
        runAI({ kind: 'diagnosis', text: PROMPTS.diagnosis({ sheet: project.styleSheet, memo: memo.value, method: method.value }), existing: [original], files: picker.files, fileKind: 'diag', meta: { originalId: original.id, method: method.value }, statusEl: diagStatus });
      })),
      diagStatus);
  }

  const examStatus = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' }); // 5단계 졸업 시험
  const promote = async (rec) => {
    const old = project.level;
    if (old.current !== rec.meta.from) return; // 이미 올라갔다 (버튼을 두 번 눌러도 기록이 한 번만 쌓인다)
    const at = Date.now();
    // 새 수준은 새 회차: 3~5단계를 다시 돈다 (1·2단계 레퍼런스와 스타일 시트는 그대로 쓴다)
    await save({ level: { ...old, current: rec.meta.target, at, history: [...(old.history ?? []), { from: old.current, to: rec.meta.target, examId: rec.id, at }] },
      done: { ...project.done, 3: false, 4: false, 5: false, 6: false } });
    toast(`${rec.meta.target} 수준으로 올라갔어요. 축하해요!`, 'success');
    ctx.refresh();
  };

  /** 5단계: 졸업 시험. 코스 점수가 기준에 닿으면 1부: 다음 수준 난이도의 시험 그림을 한 번 따라 그려 두 축으로 채점한다.
   * VARY_EXAM 수준은 1부에 붙은 뒤 2부: 그림체 없는 소재를 직접 그림체로 옮겨 그려 같은 두 축으로 채점한다. 둘 다 붙어야 올라간다. */
  function examBox() {
    const st = examState(project, recs);
    if (!st) return section('졸업 시험', h('p', { class: 'hint' }, '먼저 2단계에서 수준을 진단하거나, 오른쪽 "내 실력"에서 수준을 골라 주세요.'));
    if (st.top) return section('졸업 시험', h('p', { class: 'muted' }, '완성은 가장 높은 수준이라 졸업 시험이 없어요.'));
    const from = project.level.current;
    const two = 'vary' in st.parts;
    const head = [
      h('p', { class: 'muted' }, `${from} → ${st.to} 졸업 시험이에요. ${two ? '1부는 시험 그림 따라 그리기, 2부는 그림체 없는 소재를 내 힘으로 이 그림체에 옮겨 그리는 변주예요. 둘 다 합격해야 올라가요. ' : ''}합격선은 종합 ${st.line}점(${st.to} 수준의 시작 점수)이고, 재현도·기본기 둘 다 ${st.line - 2}점 이상이어야 해요. 트레이싱으로 그리면 재현도에서 ${TRACE_PENALTY}점을 빼요. 종합 레슨(${st.finalLesson.id} ${st.finalLesson.title})을 마치고, 코스 점수(이 수준에서 받은 레슨·변주 점수 최근 3장 평균, 같은 그림은 한 장)가 ${st.need}점 이상인 동안에는 몇 번이든 다시 볼 수 있어요.`),
      h('p', { class: 'small' }, `종합 레슨 ${st.finalLesson.id}: ${st.finalLesson.done ? '완료' : '아직'} · 코스 점수: ${st.course.n ? `최근 ${st.course.n}장 평균 ${st.course.avg.toFixed(1)}점` : '아직 없어요'} (필요 ${st.need}점, 3장 이상)`),
      two && h('p', { class: 'small', id: 'exam-parts' }, `1부 따라 그리기: ${st.parts.copy ? '합격' : '아직'} · 2부 변주: ${st.parts.vary ? '합격' : '아직'}`)];
    if (st.pending) return section('졸업 시험', ...head,
      h('div', { class: 'exam-pass' },
        h('p', {}, h('strong', {}, '합격했어요!'), ` ${st.to} 수준으로 올라갈까요? 지금 올라가지 않아도 합격한 시험은 졸업 작품으로 남아요.`),
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn primary', onclick: () => promote(st.pending) }, `${st.to} 수준으로 올라가기`))));
    if (!st.eligible) return section('졸업 시험', ...head, h('p', { class: 'hint' }, !st.finalLesson.done
      ? `3단계에서 종합 레슨 ${st.finalLesson.id} ${st.finalLesson.title}을 마쳐 주세요.`
      : st.course.n < 3
      ? `레슨·변주 점수가 ${3 - st.course.n}장 더 필요해요. (3단계 레슨 피드백, 4단계 일치도 채점)`
      : `평균이 ${st.need}점에 닿으면 응시할 수 있어요. 3·4단계에서 점수를 더 올려 봐요.`));
    const vary = two && !!st.parts.copy; // 1부에 붙었으면 2부
    const used = new Set(recs.filter((r) => r.kind === 'exam' && r.meta?.axes).map((r) => r.meta.originalId)); // 채점이 끝난 시험은 그 그림을 다시 못 쓴다 (다시 보려면 새 그림)
    const imgRec = recs.find((r) => r.kind === 'practiceImage' && r.meta?.exam && (r.meta.part === 'vary') === vary && r.meta.target === st.to && !used.has(r.imageIds?.[0]));
    const original = imgRec && imgById.get(imgRec.imageIds?.[0]);
    const word = vary ? '소재 그림' : '시험 그림';
    const picker = filePicker({ multiple: false, label: vary ? '소재를 이 그림체로 옮겨 그린 내 그림을 고르거나 끌어다 놓으세요' : '시험 그림을 따라 그린 내 그림을 고르거나 끌어다 놓으세요' });
    const memo = memoBox('exam-memo');
    const method = methodPick('exam-method');
    method.value = METHOD_DEFAULT;
    const styleRefs = refs.slice(0, 2); // 2부 채점 기준이 되는 실제 레퍼런스 (원본이 그림체로 그려져 있지 않으니)
    return section(vary ? '졸업 시험 2부: 변주' : two ? '졸업 시험 1부: 따라 그리기' : '졸업 시험', ...head,
      vary && h('p', { class: 'hint' }, '소재 그림에는 그림체가 없어요. 레퍼런스를 보지 않고, 스타일 시트에서 익힌 규칙으로 이 소재를 직접 이 그림체로 그려 봐요. 소재와 똑같이 그릴 필요는 없어요.'),
      h('div', { class: 'pair' },
        h('div', {}, h('div', { class: 'pair-head' }, h('span', {}, `① ${word} 만들기`)),
          original && h('div', { class: 'thumbs' }, thumb(original, word)),
          h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ai-btn', id: 'exam-make', onclick: () =>
            runAI({ kind: 'practiceImage', draw: true, text: vary ? PROMPTS.practiceImageExamVary({ to: st.to }) : PROMPTS.practiceImageExam({ to: st.to }), meta: { exam: true, target: st.to, ...(vary && { part: 'vary' }) }, statusEl: examStatus }) }, original ? '다시 만들기' : `${word} 만들기`)),
          h('p', { class: 'small muted' }, `시험을 볼 때마다 이미지 1장을 새로 만들어서 이미지 모델 요금이 들어요. 누를 때만 만들어요.${vary ? '' : ' 채점에 필요한 요소가 모자라 보이면 한 번 더 그릴 수 있어요.'}`)),
        h('div', {}, h('div', { class: 'pair-head' }, h('span', {}, vary ? '② 내 그림 올리기' : '② 내 모작 올리기')), picker.el)),
      field('③ 어떻게 그렸나요?', method),
      field('④ 메모 (선택)', memo),
      h('div', { class: 'row' }, aiBtn(vary ? '변주 시험 제출' : '졸업 시험 제출', () => {
        if (!original) return toast(`먼저 ${word}을 만들어 주세요.`, 'warn');
        if (!picker.files.length) return toast(vary ? '옮겨 그린 그림을 올려 주세요.' : '따라 그린 그림을 올려 주세요.', 'warn');
        const args = { sheet: project.styleSheet, memo: memo.value, from, to: st.to, method: method.value };
        runAI({ kind: 'exam', text: vary ? PROMPTS.examVary({ ...args, refs: styleRefs.length }) : PROMPTS.exam(args), existing: vary ? [original, ...styleRefs] : [original], files: picker.files, fileKind: 'exam',
          meta: { originalId: original.id, from, target: st.to, method: method.value, ...(vary && { part: 'vary' }) }, statusEl: examStatus });
      })),
      examStatus);
  }

  /** Selectable reference tiles (checkbox or radio). */
  function refChooser({ type, name, max = 0, preselect = 1, list = refs }) {
    const box = h('div', { class: 'thumbs choose', role: type === 'radio' ? 'radiogroup' : 'group' });
    list.forEach((img, i) => {
      const input = h('input', { type, name, value: img.id, class: 'visually-hidden', checked: i < preselect });
      input.addEventListener('change', () => {
        if (max && type === 'checkbox' && box.querySelectorAll('input:checked').length > max) {
          input.checked = false;
          toast(`한 번에 최대 ${max}장까지 분석할 수 있어요.`, 'warn');
        }
      });
      box.append(h('label', { class: 'choice' }, input, h('img', { class: 'thumb', src: imageUrl(img), alt: `${img.fill ? 'AI 생성 원본' : '레퍼런스'} ${i + 1}` }), img.fill && h('span', { class: 'ai-tag' }, 'AI')));
    });
    return { el: box, selected: () => [...box.querySelectorAll('input:checked')].map((x) => imgById.get(x.value)) };
  }

  // ---------- work areas ----------
  const WORK = {
    collect() {
      const picker = filePicker({
        label: '레퍼런스 이미지를 고르거나 여기로 끌어다 놓으세요 (여러 장 OK)',
        onChange: async (files) => {
          if (!files.length) return;
          status.className = 'status busy';
          status.textContent = `${files.length}장 정리하는 중…`;
          try {
            await saveImages(files, { projectId: id, step: 1, kind: 'ref' });
            await save({ done: { ...project.done, 1: true } });
            toast(`레퍼런스 ${files.length}장 추가!`, 'success');
            ctx.refresh();
          } catch (e) {
            status.className = 'status error';
            status.textContent = e.message;
            picker.clear();
          }
        },
      });
      const goal = h('textarea', { id: 'project-goal', rows: 2, maxlength: 2000, placeholder: '예: 이 그림체로 내 오리지널 캐릭터 일러스트 완성하기', value: project.goal || '' });
      const desc = h('textarea', { id: 'project-style', rows: 3, maxlength: 3000, placeholder: '예: 굵은 외곽선, 2단 셀 명암, 채도 낮은 파스텔 톤, 큰 눈', value: project.styleDesc || '' });
      return [
        section(`레퍼런스 (${refs.length}장)`,
          picker.el,
          status,
          refs.length
            ? h('div', { class: 'thumbs' }, refs.map((img, i) => h('figure', { class: 'thumb-wrap' },
                thumb(img, `레퍼런스 ${i + 1}`),
                h('button', { type: 'button', class: 'icon-btn', 'aria-label': `레퍼런스 ${i + 1} 삭제`, onclick: async () => {
                  if (!confirm('이 레퍼런스를 지울까요?')) return;
                  await del('images', img.id);
                  await save();
                  ctx.refresh();
                } }, icon('close', { size: 16 })))))
            : h('p', { class: 'muted' }, 'Procreate에서 PNG/JPEG로 내보낸 그림도 그대로 올리면 돼요. 큰 그림은 자동으로 줄여서 저장해요.')),
        section('학습 목표와 그림체 설명 (선택)',
          field('학습 목표', goal),
          field('그림체 설명', desc),
          h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: async () => {
            await save({ goal: goal.value.trim(), styleDesc: desc.value.trim() });
            toast('저장했어요. 코치가 참고할게요.', 'success');
          } }, '저장'))),
      ];
    },

    dissect() {
      if (!refs.length) return [section('분석할 레퍼런스', needRefs())];
      const chooser = refChooser({ type: 'checkbox', name: 'dissect-ref', max: 8, preselect: 8 });
      const sheet = h('textarea', { id: 'style-sheet', rows: 14, placeholder: 'AI 결과를 "이 결과를 스타일 시트로 사용"으로 가져오거나, 직접 적어도 돼요.\n\n예)\n| 항목 | 규칙 |\n|---|---|\n| 선/형태 | 외곽선은 안쪽 선보다 1.5배 굵게 |', value: project.styleSheet || '' });
      return [
        section('분석할 레퍼런스 고르기 (최대 8장)',
          chooser.el,
          h('div', { class: 'row' }, aiBtn('그림체 해부하기', () => {
            const picked = chooser.selected();
            if (!picked.length) return toast('분석할 레퍼런스를 1장 이상 골라 주세요.', 'warn');
            runAI({ kind: 'dissect', text: PROMPTS.dissect({ count: picked.length }), existing: picked });
          })),
          status),
        section('스타일 시트',
          h('p', { class: 'muted' }, '3~4단계에서 코치가 기준으로 쓰는 규칙표예요. 내 눈으로 검토하고 다듬어 주세요.'),
          sheet,
          h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn primary', onclick: async () => {
            await save({ styleSheet: sheet.value.trim(), done: { ...project.done, 2: !!sheet.value.trim() } });
            toast(sheet.value.trim() ? '스타일 시트를 저장했어요.' : '스타일 시트를 비웠어요.', 'success');
            ctx.refresh();
          } }, '스타일 시트 저장'))),
        diagnosisBox(),
      ];
    },

    lesson() {
      const list = lessonsOf(levelNow);
      const stOf = (l) => project.lessons?.[l.id]?.status;
      const cur = list.find((l) => l.id === picked.get(id)) ?? list.find((l) => !stOf(l)) ?? list[0];
      const plan = project.lessons?.[cur.id]?.plan;
      const mine = (kind) => recs.filter((r) => r.kind === kind && r.meta?.lessonId === cur.id);
      const practice = imgById.get(mine('practiceImage')[0]?.imageIds?.[0]);
      const lastFb = mine('lesson')[0];
      const checks = lastFb?.meta?.checks;
      const verdict = lastFb && lessonVerdict(checks);
      const lastFix = lastFixOf(lastFb?.text);
      const miniRec = mine('drillAssign')[0];
      // 재도전: 가장 최근 결과 확인이 "재도전할 과제: N번"을 남겼으면, 그때 확인한 과제 글과 번호를 새 과제 요청에 넘긴다
      const miniCheck = mine('drillCheck')[0];
      const nums = miniCheck ? parseRetry(miniCheck.text) : null;
      const checked = nums?.length && recs.find((r) => r.id === miniCheck.meta?.assignmentId)?.text;
      const retry = checked ? { assignment: checked, nums } : undefined;
      const feedbackTexts = recs.filter((r) => FEEDBACK_KINDS.includes(r.kind)).slice(0, 6).map((r) => r.text);
      const canDraw = !!curConn?.imageModel;
      const sheetOnly = cur.d === 0; // D0: 앱이 그린 연습지만 쓴다 (AI 이미지가 아니라 요금도, 이미지 모델도 필요 없다)
      const chooser = originals.length ? refChooser({ type: 'radio', name: 'copy-original', list: originals }) : null;
      const refBox = chooser && h('details', { class: 'ref-practice', open: !canDraw && !practice && !sheetOnly }, h('summary', {}, '레퍼런스 그림으로 연습하기 (이미지 요금 없이)'), h('p', { class: 'small muted' }, '내 레퍼런스 중 한 장을 골라 따라 그려요. 난이도는 레슨에 맞춰져 있지 않아요.'), chooser.el);
      const picker = filePicker({ multiple: false, label: '내 그림을 고르거나 끌어다 놓으세요' });
      const memo = memoBox('lesson-memo');
      const method = methodPick('lesson-method');
      method.value = METHOD_DEFAULT;
      const miniPicker = filePicker({ max: 4, label: '미니 과제 결과를 고르거나 끌어다 놓으세요 (최대 4장)' });
      const miniMemo = memoBox('drill-memo');

      const setStatus = async (status) => {
        const lessons = { ...project.lessons };
        const { status: _s, at: _a, ...rest } = lessons[cur.id] ?? {};
        lessons[cur.id] = status ? { ...rest, status, at: Date.now() } : rest;
        await save({ lessons });
        if (status) picked.delete(id); // 다음 레슨으로
        toast(status === 'done' ? `${cur.title} 레슨 완료! 수고했어요.` : status === 'skipped' ? `${cur.title} 레슨을 건너뛰었어요. 나중에 돌아올 수 있어요.` : '레슨을 다시 열었어요.', 'success');
        ctx.refresh();
      };
      const makeSheet = async () => {
        try {
          const blob = await drawSheet(cur.sheet);
          const [img] = await saveImages([new File([blob], 'sheet.png', { type: 'image/png' })], { projectId: id, step: n, kind: 'gen' });
          await put('records', { id: uid(), projectId: id, step: n, kind: 'practiceImage', text: `앱이 그린 연습지: ${SHEETS[cur.sheet]}`, prompt: '', imageIds: [img.id], meta: { lessonId: cur.id, sheet: cur.sheet }, model: '앱이 그림', createdAt: Date.now() });
          toast('연습지를 만들었어요', 'success');
          ctx.refresh();
        } catch (e) { toast(`연습지를 만들지 못했어요: ${e.message}`, 'warn'); }
      };
      const draw = (easier) => runAI({ kind: 'practiceImage', draw: true, lesson: cur, text: PROMPTS.practiceImageLesson({ lesson: cur, retryEasier: easier }), meta: { lessonId: cur.id, ...(easier && { easier: true }) } });
      const sendFeedback = () => {
        const useRef = refBox?.open; // 레퍼런스로 연습을 펼쳤으면 레퍼런스에서 고르고, 아니면 이 레슨의 연습 그림·연습지를 쓴다
        const original = useRef ? chooser?.selected()[0] : practice;
        if (!original) return toast(useRef ? '연습할 그림을 골라 주세요.' : '먼저 연습 그림을 만들어 주세요.', 'warn');
        if (!picker.files.length) return toast('내 그림을 올려 주세요.', 'warn');
        runAI({ kind: 'lesson', lesson: cur, text: PROMPTS.lesson({ lesson: cur, plan, memo: memo.value, level: levelNow, method: method.value, lastFix }),
          existing: [original], files: picker.files, fileKind: 'lesson', meta: { lessonId: cur.id, attempt: mine('lesson').length + 1, method: method.value, originalId: original.id } });
      };
      const mark = { o: '○', m: '△', x: '×', n: '확인 못 함' };

      return [
        section(`수준별 연습 · ${levelNow}`,
          !project.level && h('p', { class: 'hint' }, '아직 수준을 몰라서 기초 레슨을 보여 줘요. ', h('a', { href: `#/project/${id}/2` }, '2단계에서 진단'), '하면 내 수준에 맞춰 줘요.'),
          h('div', { class: 'lesson-head' },
            h('p', { class: 'muted' }, `레슨 ${prog.done} / ${prog.total} 완료${prog.skipped ? ` · 건너뜀 ${prog.skipped}` : ''}`),
            h('progress', { max: prog.total, value: prog.done, 'aria-label': '레슨 진행' })),
          h('ol', { class: 'lesson-list' }, list.map((l) => h('li', {},
            h('button', { type: 'button', class: `lesson-row${l.id === cur.id ? ' cur' : ''}${stOf(l) ? ` ${stOf(l)}` : ''}`, 'aria-current': l.id === cur.id ? 'true' : null, onclick: () => { picked.set(id, l.id); ctx.refresh(); } },
              h('span', { class: 'lesson-id mono' }, stOf(l) === 'done' ? icon('check', { size: 16 }) : l.id),
              h('span', { class: 'lesson-name' }, l.title),
              stOf(l) === 'skipped' && h('span', { class: 'badge soft' }, '건너뜀'),
              h('span', { class: 'lesson-min muted small' }, `${l.min}분`)))))),
        section(`${cur.id} ${cur.title}`,
          h('p', { class: 'muted' }, cur.goal),
          plan?.subject && h('p', { class: 'small' }, h('strong', {}, '이번 소재 '), plan.subject, plan.task && [h('strong', {}, ' · 과제 '), plan.task], plan.rule && [h('strong', {}, ' · 적용할 규칙 '), plan.rule]),
          h('h3', {}, '체크 항목'),
          h('ol', { class: 'lesson-checks' }, cur.checks.map((c) => h('li', {}, c))),
          h('div', { class: 'tools-box' },
            h('span', { class: 'mono-label' }, 'PROCREATE 설정 · 출발점이에요, 손에 맞게 바꿔도 돼요'),
            h('dl', { class: 'kv' }, toolsRows(cur, plan).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]))),
          stOf(cur) === 'done' && h('p', { class: 'ok-line' }, icon('check', { size: 16 }), '완료한 레슨이에요. 더 연습하고 싶으면 새 연습 그림으로 다시 해도 돼요.'),
          h('h3', {}, '① 연습 그림'),
          !canDraw && !sheetOnly && h('p', { class: 'muted' }, '이 연결에는 이미지 생성 모델이 없어요. 아래에서 레퍼런스 중에서 연습할 그림을 고르거나, 설정에서 이미지 모델을 골라 주세요.'),
          practice && h('div', { class: 'thumbs' }, thumb(practice, '레슨 연습 그림')),
          sheetOnly
            ? [h('div', { class: 'row' }, h('button', { type: 'button', class: `btn${practice ? '' : ' primary'}`, id: 'make-sheet', onclick: makeSheet }, practice ? '새 연습지 만들기' : '연습지 만들기')),
               h('p', { class: 'small muted' }, `앱이 직접 그리는 ${SHEETS[cur.sheet]}예요. 요금이 들지 않고, 연한 밑그림 위에 따라 그리거나 옆에 띄워 두고 그려요.`)]
            : [h('div', { class: 'row' },
                aiBtn(practice ? '새 연습 그림 받기' : '연습 그림 만들기', () => draw(false), !practice),
                practice && aiBtn('너무 어려워요 (더 단순하게)', () => draw(true), false),
                cur.sheet && h('button', { type: 'button', class: 'btn', id: 'make-sheet', onclick: makeSheet }, `${SHEETS[cur.sheet]} 받기 (무료)`)),
               h('p', { class: 'small muted' }, '이미지 모델 요금이 들어요. 누를 때만 만들어요. 레슨의 난이도에 맞게 단순하게 그려요.')],
          lessonDrawStatus,
          refBox || (!canDraw && needRefs()),
          lastFix && h('p', { class: 'small muted' }, `지난번 고칠 것: ${lastFix} — 이번 피드백에서 고쳤는지 먼저 봐 줘요.`),
          h('h3', {}, '② 내 그림 올리기'),
          h('p', { class: 'small muted' }, '연습 그림은 옆에 띄워 두고 보며 그리는 게 좋아요. 트레이싱은 다 그린 뒤 차이를 확인할 때만 써요.'),
          picker.el,
          field('어떻게 그렸나요?', method),
          field('메모 (선택)', memo),
          h('div', { class: 'row' }, aiBtn('레슨 피드백 받기', sendFeedback, !!practice || !canDraw)),
          status,
          lastFb && h('div', { class: 'lesson-result' },
            h('h3', {}, '이번 피드백의 체크 결과'),
            h('ul', { class: 'check-chips' }, cur.checks.map((c, i) => h('li', { class: `chip ${checks?.[i] ?? 'none'}` }, h('strong', {}, mark[checks?.[i]] ?? '읽지 못함'), ` ${c}`))),
            verdict && h('p', { class: 'small' }, verdict === 'done' ? '코치 권장: 이 레슨은 완료해도 좋아요.' : '코치 권장: 한 번 더 해 보면 좋아요.'),
            h('div', { class: 'row' },
              stOf(cur) === 'done'
                ? h('button', { type: 'button', class: 'btn', onclick: () => setStatus(null) }, '완료 취소')
                : h('button', { type: 'button', class: `btn${verdict === 'done' ? ' primary' : ''}`, onclick: () => setStatus('done') }, '이 레슨 완료로 표시'),
              aiBtn(miniRec ? '새 미니 과제 받기' : '약점 미니 과제 받기', () => runAI({ kind: 'drillAssign', text: PROMPTS.drillAssign({ feedback: feedbackTexts, retry }), meta: { lessonId: cur.id } }), false))),
          !lastFb && stOf(cur) !== 'done' && h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => setStatus('done') }, '이 레슨 완료로 표시')),
          stOf(cur) !== 'skipped' && stOf(cur) !== 'done' && h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost', onclick: () => setStatus('skipped') }, '이 레슨 건너뛰기')),
          stOf(cur) === 'skipped' && h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn ghost', onclick: () => setStatus(null) }, '건너뜀 취소')),
          miniRec && h('details', { class: 'mini-task' },
            h('summary', {}, '미니 과제 결과 올리기'),
            h('p', { class: 'small muted' }, `${fmtDate(miniRec.createdAt)}에 받은 미니 과제를 기준으로 확인해요. 과제 내용은 아래 "이 단계의 AI 기록"에 있어요.`),
            retry && h('p', { class: 'small muted', id: 'drill-retry-note' }, `지난 결과 확인에서 ${nums.map((x) => `${x}번`).join(', ')} 과제를 다시 하기로 했어요. 새 미니 과제 맨 앞에 다듬어 넣어 줄게요.`),
            miniPicker.el,
            field('메모 (선택)', miniMemo),
            h('div', { class: 'row' }, aiBtn('결과 확인 받기', () => {
              if (!miniPicker.files.length) return toast('과제 결과 이미지를 1장 이상 올려 주세요.', 'warn');
              runAI({ kind: 'drillCheck', text: PROMPTS.drillCheck({ assignment: miniRec.text, memo: miniMemo.value, count: miniPicker.files.length }), files: miniPicker.files, fileKind: 'drill', meta: { assignmentId: miniRec.id, lessonId: cur.id } });
            })))),
      ];
    },

    vary() {
      const subject = h('input', { id: 'vary-subject', maxlength: 100, placeholder: '예: 고양이, 자전거 타는 할머니, 비 오는 골목' });
      const picker = filePicker({ multiple: false, label: '그린 결과를 고르거나 끌어다 놓으세요' });
      const memo = memoBox('vary-memo');
      const needSubject = () => { const s = subject.value.trim(); if (!s) { toast('그릴 대상을 먼저 적어 주세요.', 'warn'); subject.focus(); } return s; };
      return [section('새 대상에 그림체 입히기',
        sheetWarning(),
        field('그릴 대상', subject),
        h('div', { class: 'row' }, aiBtn('적용 규칙 받기', () => {
          const s = needSubject();
          if (s) runAI({ kind: 'varyRules', text: PROMPTS.varyRules({ subject: s }), meta: { subject: s } });
        }),
        aiBtn('소재 그림 만들기', () => {
          const s = needSubject();
          if (!s) return;
          const rules = ofKind('varyRules').find((r) => r.meta?.subject === s)?.text;
          runAI({ kind: 'practiceImage', draw: true, text: PROMPTS.practiceImage5({ subject: s, rules }), meta: { subject: s } });
        })),
        h('p', { class: 'small muted' }, '소재 그림은 그림체를 입히지 않은 사진 같은 참고 그림이에요. 보고 내가 그림체로 옮겨 그리는 게 연습이에요. 누를 때만 만들고, 이미지 모델 요금이 들어요.'),
        h('h3', {}, '그린 다음엔 채점!'),
        picker.el,
        field('메모 (선택)', memo),
        h('div', { class: 'row' }, aiBtn('일치도 채점 받기', () => {
          const s = needSubject();
          if (!s) return;
          if (!picker.files.length) return toast('그린 결과 이미지를 올려 주세요.', 'warn');
          const rules = ofKind('varyRules').find((r) => r.meta?.subject === s)?.text;
          runAI({ kind: 'varyScore', text: PROMPTS.varyScore({ subject: s, rules, memo: memo.value, level: project.level?.current }), files: picker.files, fileKind: 'variation', meta: { subject: s } });
        })),
        status)];
    },

    own() {
      const sheet = h('textarea', { id: 'my-sheet', rows: 14, placeholder: '2단계 스타일 시트를 불러와서 내 취향대로 고쳐 써 보세요.', value: project.mySheet || '' });
      const picker = filePicker({ max: 4, label: '내 시트로 그린 새 그림 2~4장을 고르거나 끌어다 놓으세요' });
      const memo = memoBox('own-memo');
      return [
        section('성장 기록',
          h('p', { class: 'muted' }, '1단계 레퍼런스부터 내 모작·드릴·변주·일관성 체크까지, 그림과 코치 피드백을 한 문서로 모아 보여 줘요. 레퍼런스·AI 생성·내 그림은 영역이 나뉘어 있고, HTML 파일로 내려받을 수 있어요.'),
          h('div', { class: 'row' }, h('a', { class: `btn${project.done[6] ? ' primary' : ''}`, href: `#/project/${id}/report` }, '성장 기록 보기'))),
        section('내 스타일 시트 v1',
          sheet,
          h('div', { class: 'row' },
            h('button', { type: 'button', class: 'btn', onclick: () => {
              if (!project.styleSheet?.trim()) return toast('2단계 스타일 시트가 아직 없어요.', 'warn');
              if (sheet.value.trim() && !confirm('지금 적힌 내용을 2단계 시트로 바꿀까요?')) return;
              sheet.value = project.styleSheet;
              toast('2단계 시트를 불러왔어요. 고쳐 쓰고 저장해 주세요.');
            } }, '2단계 시트 불러오기'),
            h('button', { type: 'button', class: 'btn primary', onclick: async () => {
              await save({ mySheet: sheet.value.trim() });
              toast('내 스타일 시트를 저장했어요.', 'success');
            } }, '내 시트 저장'))),
        section('일관성 체크',
          picker.el,
          field('메모 (선택)', memo),
          h('div', { class: 'row' }, aiBtn('일관성 체크 받기', async () => {
            if (sheet.value.trim() !== (project.mySheet || '')) await save({ mySheet: sheet.value.trim() });
            if (!project.mySheet) return toast('내 스타일 시트를 먼저 적고 저장해 주세요.', 'warn');
            if (picker.files.length < 2) return toast('새 그림을 2~4장 올려 주세요.', 'warn');
            runAI({ kind: 'ownCheck', text: PROMPTS.ownCheck({ count: picker.files.length, memo: memo.value }), files: picker.files, fileKind: 'own' });
          })),
          status),
        examBox(),
      ];
    },
  };

  // ---------- records ----------
  /** Same user prompt + same images → a new record. The system prompt is today's (latest sheets). */
  function retry(r) {
    if (r.kind === 'practiceImage') return runAI({ kind: r.kind, text: r.prompt, draw: true, lesson: lessonById(r.meta?.lessonId) ?? null, meta: { ...r.meta } });
    const imgs = (r.imageIds || []).map((x) => imgById.get(x));
    if (imgs.some((i) => !i)) return toast('이 기록에 썼던 이미지가 지워져서 다시 받을 수 없어요. 위에서 새로 요청해 주세요.', 'warn');
    runAI({ kind: r.kind, text: r.prompt, existing: imgs, lesson: lessonById(r.meta?.lessonId) ?? null, meta: { ...r.meta } });
  }

  /** Drop a record + the uploads made for it that no other record uses. References always stay. */
  async function removeRecord(r) {
    if (!confirm('이 AI 기록을 지울까요?\n이 기록에 올린 내 그림도 (다른 기록에서 안 쓰면) 함께 지워져요. 레퍼런스는 남아요.')) return;
    const usedElsewhere = new Set(records.filter((x) => x.id !== r.id).flatMap((x) => x.imageIds || []));
    const orphans = (r.imageIds || []).filter((x) => imgById.has(x) && imgById.get(x).kind !== 'ref' && !usedElsewhere.has(x));
    await del('records', r.id);
    if (orphans.length) await delMany('images', orphans);
    toast(`기록을 지웠어요${orphans.length ? ` (내 그림 ${orphans.length}장 포함)` : ''}`, 'success');
    ctx.refresh();
  }

  // 제목이 "## …"로 나뉜 답장(적용 규칙, 일관성 체크)은 색 상자로. 인식 못 하면 그냥 마크다운이다.
  const TONES = [[/핵심|중요/, 'blue'], [/실수|흔들/, 'warn'], [/잘 지킨/, 'ok'], [/의식/, 'marker'], [/팁/, 'blue']];
  function body(r) {
    if (r.kind === 'drillCheck' && parseRetry(r.text)) return md(r.text.replace(/^[ \t>*•-]*재도전할 과제.*$/gm, '')); // 재도전 줄은 아래 띠로 따로 보여 준다
    if (r.kind !== 'varyRules' && r.kind !== 'ownCheck') return md(r.kind === 'copyFeedback' || r.kind === 'lesson' ? r.text.replace(/^.*다음에 고칠 것\s*[:：].*$/m, '').replace(/^[ \t>*•-]*체크\s*\d+\s*[:：].*\n?/gm, '').replace(/^\W*점수\s*[:：].*$/m, '') : r.text); // 점수와 "다음에 고칠 것"은 큰 숫자·띠로 따로 보여 준다
    const [intro, ...parts] = r.text.split(/^#{2,4}[ \t]+/m);
    const boxes = parts.map((x) => { const [title, ...rest] = x.split('\n'); const tone = TONES.find(([re]) => re.test(title))?.[1]; return tone && { title: title.trim(), tone, text: rest.join('\n').trim() }; });
    if (!boxes.length || boxes.some((x) => !x)) return md(r.text);
    return [intro.trim() && md(intro), h('div', { class: 'rule-boxes' }, boxes.map((x) => h('section', { class: `rule-box ${x.tone}` }, h('h4', {}, x.title), md(x.text))))];
  }
  const allMeasured = measured(records); // 시험 기록 카드마다 다시 계산하지 않게 한 번만
  const numOf = (r) => ofKind(r.kind).length - ofKind(r.kind).indexOf(r); // 만든 순서 번호 (#1이 가장 오래된 것)

  const recordCard = (r) => {
    const imgs = (r.imageIds || []).map((x) => imgById.get(x)).filter(Boolean);
    const score = r.meta?.score;
    const fix = (r.kind === 'copyFeedback' || r.kind === 'lesson') && nextFix(r.text);
    const again = r.kind === 'drillCheck' && parseRetry(r.text);
    const judged = r.kind === 'diagnosis' && judgeLevel(r.meta?.axes, r.meta?.method);
    const verdict = r.kind === 'exam' && examVerdict(r.meta?.axes, r.meta?.from, r.meta?.method);
    const traced = traceNote(r.meta?.method); // 점수·판정에 트레이싱 할인이 들어갔다는 표시
    return h('article', { class: 'record', 'data-kind': r.kind },
      h('header', { class: 'record-head' },
        h('span', { class: 'badge accent' }, KIND_LABEL[r.kind] || r.kind, FEEDBACK_KINDS.includes(r.kind) && ` #${numOf(r)}`),
        r.kind === 'practiceImage' && h('span', { class: 'badge' }, r.meta?.diag ? '진단 그림' : r.meta?.part === 'vary' ? '시험 소재' : r.meta?.exam ? '시험 그림' : r.meta?.sheet ? '연습지' : r.meta?.lessonId ? '레슨 그림' : 'AI 생성'),
        r.kind === 'exam' && examPart(r) === 'vary' && h('span', { class: 'badge soft' }, '변주'),
        verdict && h('span', { class: `badge ${verdict.pass ? 'ok' : 'warn'}` }, verdict.pass ? '합격' : '불합격'),
        (r.kind === 'exam' || r.kind === 'diagnosis') && r.meta?.method === 'trace' && h('span', { class: 'badge soft', title: METHODS.trace }, '트레이싱'),
        r.meta?.lessonId && h('span', { class: 'badge soft mono' }, r.meta.lessonId),
        r.meta?.subject && h('span', { class: 'badge soft' }, r.meta.subject),
        r.meta?.focus && h('span', { class: 'badge soft' }, r.meta.focus),
        (r.kind === 'varyScore' || r.kind === 'copyFeedback' || r.kind === 'lesson' || Number.isFinite(score)) && h('span', { class: `badge ${Number.isFinite(score) ? (score >= 7 ? 'ok' : 'accent') : 'soft'}` }, Number.isFinite(score) ? `${score}/10` : '점수 못 읽음'),
        h('time', { class: 'muted small' }, fmtDate(r.createdAt)),
        r.model && h('span', { class: 'muted small' }, r.model)),
      imgs.length > 0 && h('div', { class: 'thumbs small' }, imgs.map((img) => thumb(img, img.kind === 'ref' ? '레퍼런스' : img.kind === 'gen' ? 'AI가 만든 연습 그림' : '내 그림'))),
      Number.isFinite(score) && h('p', { class: 'score-big' }, h('strong', {}, score), h('span', {}, '/ 10')),
      Number.isFinite(score) && traced && (r.kind === 'copyFeedback' || r.kind === 'lesson' || r.kind === 'varyScore') && h('p', { class: 'small muted' }, `트레이싱이라 코스 점수에는 ${scoreOf(r)}점으로 들어가요.`),
      r.kind === 'practiceImage'
        ? (r.meta?.sheet
          ? h('p', { class: 'muted small' }, '앱이 직접 그린 연습지예요. 따라 그리는 재료로 써요.')
          : [h('p', { class: 'muted small' }, 'AI가 만든 그림이에요. 따라 그리는 재료로만 쓰고, 그림체는 레퍼런스와 스타일 시트를 기준으로 봐요.'),
             h('details', { class: 'brief' }, h('summary', {}, '이미지 지시문 보기'), md(r.text))])
        : body(r),
      r.kind === 'exam' && (verdict
        ? [h('p', { class: 'small muted' }, `종합 ${verdict.overall} (합격선 ${verdict.line}) · 재현도 ${verdict.repro} · 기본기 ${verdict.basic}${traced ? ` (${traced})` : ''}${verdict.reason ? ` — ${verdict.reason}` : ''}`),
           h('div', { class: 'exam-charts' }, radars(r, allMeasured.find((m) => m.createdAt < r.createdAt)))]
        : h('p', { class: 'hint warn' }, '열 항목 점수를 읽지 못했어요. "다시 받기"를 눌러 주세요. (시험 그림은 아직 쓰이지 않았어요)')),
      r.kind === 'diagnosis' && (judged
        ? h('p', { class: 'small muted' }, `추정 수준 ${judged.level} · 재현도 ${judged.repro} · 기본기 ${judged.basic}${traced ? ` (${traced})` : ''}`)
        : h('p', { class: 'hint warn' }, '열 항목 점수를 읽지 못했어요. "다시 받기"를 누르거나, 오른쪽 "내 실력"에서 수준을 직접 골라 주세요.')),
      fix && h('div', { class: 'fix-band' }, h('strong', {}, '다음에 고칠 것'), h('span', { class: 'hl' }, fix)),
      again && h('div', { class: 'fix-band retry' }, h('strong', {}, '재도전할 과제'), h('span', {}, again.length ? again.map((x) => `${x}번`).join(', ') : '없음 · 다 달성했어요')),
      h('div', { class: 'row record-actions' },
        r.kind === 'dissect' && h('button', { type: 'button', class: 'btn', onclick: async () => {
          await save({ styleSheet: r.text, done: { ...project.done, 2: true } });
          toast('스타일 시트로 저장했어요! 위 편집창에서 다듬을 수 있어요.', 'success');
          ctx.refresh();
        } }, '이 결과를 스타일 시트로 사용'),
        r.prompt && !((r.kind === 'exam' || r.kind === 'diagnosis') && r.meta?.axes) && h('button', { type: 'button', class: 'btn', onclick: () => retry(r) }, r.kind === 'practiceImage' ? '다시 만들기' : '다시 받기'), // 채점된 시험·진단은 다시 돌려 점수를 바꾸지 못하게
        h('button', { type: 'button', class: 'btn danger', onclick: () => removeRecord(r) }, '삭제')));
  };
  // 같은 종류의 피드백은 가장 최근 것만 펼치고 나머지는 한 줄로 접는다.
  const pastRow = (r) => h('details', { class: 'past' },
    h('summary', {}, h('span', { class: 'num' }, `#${numOf(r)}`), h('span', { class: 'grow' }, nextFix(r.text) ? `다음에 고칠 것: ${nextFix(r.text)}` : KIND_LABEL[r.kind]), h('time', {}, fmtShort(r.createdAt))),
    recordCard(r));
  const stepRecs = recs.filter((r) => r.step === n || (n === 3 && r.step === 4)); // 3단계 연습에는 옛 4단계 드릴 기록도 함께 보인다
  const seen = new Set();
  recordList.append(...(stepRecs.length
    ? stepRecs.map((r) => { const old = FEEDBACK_KINDS.includes(r.kind) && seen.has(r.kind); seen.add(r.kind); return old ? pastRow(r) : recordCard(r); })
    : [h('p', { class: 'muted' }, '아직 기록이 없어요. 위에서 코치를 불러 보세요!')]));
  const avg = scored.length ? scored.reduce((s, r) => s + r.meta.score, 0) / scored.length : null;
  const records_ = section('이 단계의 AI 기록',
    n === 3 && lessonScored.length > 0 && h('p', { class: 'score-summary' },
      `평균 ${(lessonScored.reduce((t, r) => t + r.meta.score, 0) / lessonScored.length).toFixed(1)}점 · 최근 ${lessonScored[0].meta.score}점 (채점 ${lessonScored.length}번)`),
    n === 5 && h('p', { class: 'score-summary' }, avg == null
      ? '아직 채점 기록이 없어요.'
      : `평균 ${avg.toFixed(1)}점 · 7점 이상 ${stats.highScores}장 (채점 ${scored.length}번)`),
    n === 1
      ? h('p', { class: 'muted' }, '이 단계는 코치가 쉬는 시간이에요. 레퍼런스만 열심히 모아 주세요.')
      : recordList);

  // ---------- 프로젝트 바, 스테퍼, 코치 노트, 이동 ----------
  // 이 프로젝트가 이어 가는 서버 대화 (지금 쓰는 연결의 것일 때만 보인다)
  const curConn = await resolveConnection(project);
  const chatNote = canSession(curConn) && project.session?.connId === curConn.id
    && h('p', { class: 'session-note small muted' },
      `대화 이어가는 중 · 마지막 ${fmtShort(project.session.at)}`,
      h('button', { type: 'button', class: 'btn ghost small', onclick: async () => {
        await save({ session: undefined });
        toast('새 대화로 시작할게요. 다음 요청부터 처음부터 이어 가요.', 'success');
        ctx.refresh();
      } }, '새 대화로 시작'));
  // 기존 연결도 이제 서버에 대화가 저장되니, 첫 요청 전에도 항상 알린다 (설정 폼을 안 열어 본 사용자도 보게)
  const keep = canSession(curConn) && SESSION_KEEP[curConn.provider];
  const keepNote = keep && h('p', { class: 'session-keep small muted' }, `코치와의 대화는 ${keep[0]} 서버에 ${keep[1]} 저장돼요. 대화가 길수록 앞 내용을 매번 다시 읽어 요청마다 비용이 늘어서, ${SESSION_TURNS}번마다 새 대화로 정리해요.`);
  const connSelect = h('select', { id: 'project-connection', 'aria-label': '이 프로젝트에서 쓸 AI 연결' },
    h('option', { value: '' }, `기본 연결${conns.find((c) => c.id === defaultId) ? ` (${conns.find((c) => c.id === defaultId).name})` : ''}`),
    conns.map((c) => h('option', { value: c.id }, `${c.name} · ${c.model}`)));
  connSelect.value = conns.some((c) => c.id === project.connectionId) ? project.connectionId : '';
  const savedPick = connSelect.value;
  connSelect.addEventListener('change', async () => {
    const next = conns.find((c) => c.id === connSelect.value) || conns.find((c) => c.id === defaultId) || conns[0] || null; // resolveConnection과 같은 규칙
    // 실제로 쓰는 코치가 바뀔 때만 확인한다 ("기본 연결" ↔ 같은 연결을 직접 고르기는 그대로 적용)
    if (curConn && next && next.id !== curConn.id && !(await askCoachChange(curConn, next))) { connSelect.value = savedPick; return; }
    await save({ connectionId: connSelect.value || null });
    toast('이 프로젝트의 AI 연결을 바꿨어요.', 'success');
    ctx.refresh();
  });

  /** AI 코치를 바꾸기 전 주의 사항 모달. 확인이면 true, 취소·Esc·바깥 클릭이면 false. */
  function askCoachChange(from, to) {
    const notes = recs.filter((r) => r.kind !== 'practiceImage' && r.text).length;
    const keep = canSession(from) && project.session?.connId === from.id && SESSION_KEEP[from.provider];
    const items = [
      `${keep ? '이어 온 대화는 이어지지 않고 ' : ''}새 대화로 시작해요. 이전 대화로는 돌아갈 수 없어요.`,
      notes ? `최근 코치 기록(글만)과 성장 요약만 새 코치에게 넘어가요. 그림은 넘어가지 않아요. (이 프로젝트의 코치 기록 ${notes}건)` : '아직 코치 기록이 없어서 넘길 내용은 없어요.',
      '말투와 채점 기준이 조금 달라질 수 있어요.',
      !to.imageModel && from.imageModel && '새 연결에는 이미지 생성 모델이 없어서 AI 그림 만들기는 쓸 수 없어요.',
    ].filter(Boolean);
    return new Promise((resolve) => {
      let ok = false;
      const dlg = h('dialog', { class: 'modal', 'aria-labelledby': 'coach-change-title', id: 'coach-change' },
        h('div', { class: 'modal-head' },
          h('div', {}, h('h2', { id: 'coach-change-title' }, 'AI 코치를 바꿀까요?'),
            h('p', {}, `${from.name} · ${from.model} → ${to.name} · ${to.model}`)),
          h('button', { type: 'button', class: 'modal-close', 'aria-label': '닫기', onclick: () => dlg.close() }, icon('close'))),
        h('p', { class: 'hint warn' }, '바꾸기 전에 꼭 읽어 주세요.'),
        h('ul', { class: 'plain-list' }, items.map((t) => h('li', {}, t))),
        h('div', { class: 'modal-foot' },
          h('button', { type: 'button', class: 'btn', id: 'coach-change-cancel', onclick: () => dlg.close() }, '취소'),
          h('button', { type: 'button', class: 'btn primary', id: 'coach-change-ok', onclick: () => { ok = true; dlg.close(); } }, '코치 바꾸기')));
      dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
      dlg.addEventListener('close', () => { dlg.remove(); resolve(ok); });
      document.body.append(dlg);
      dlg.showModal();
      dlg.querySelector('#coach-change-cancel').focus(); // 실수로 엔터를 눌러도 취소가 되게
    });
  }

  const stepper = h('ol', { class: 'stepper' }, VISIBLE_STEPS.map((s) => {
    const done = !!project.done[s.n];
    return h('li', {},
      h('a', { href: `#/project/${id}/${s.n}`, class: `step-pill${done ? ' done' : ''}`, 'aria-current': s.n === n ? 'step' : null },
        h('span', { class: 'step-num', 'aria-hidden': 'true' }, done ? icon('check', { size: 16 }) : s.no),
        h('span', { class: 'step-text' },
          h('span', { class: 'step-state' }, done ? '완료' : s.n === n ? '진행 중' : '대기'),
          h('span', { class: 'step-title' }, s.title))));
  }));

  const doneToggle = h('input', { type: 'checkbox', id: 'step-done', checked: !!project.done[n] });
  doneToggle.addEventListener('change', async () => {
    await save({ done: { ...project.done, [n]: doneToggle.checked } });
    toast(doneToggle.checked ? `${step.no}단계 완료! 수고했어요.` : `${step.no}단계를 다시 진행 중으로 바꿨어요.`, 'success');
    ctx.refresh();
  });

  const levelGoal = n >= 3 ? stepFocus(project.level?.current, step.key) : '';
  const [have, want] = step.meter ? step.meter(stats) : [];
  const coachNote = h('section', { class: 'card coach-note', 'aria-label': '코치 노트' },
    h('span', { class: 'mono-label' }, `코치 노트 · STEP 0${step.no}`),
    h('h2', {}, step.goal),
    h('ol', {}, step.todo.map((t) => h('li', {}, t))),
    levelGoal && h('p', { class: 'level-goal' }, h('strong', {}, `${project.level.current} 수준에서는`), ` ${levelGoal}`),
    h('div', { class: 'criteria' },
      h('div', { class: 'criteria-head' }, h('span', {}, '완료 기준'), want && h('span', { class: 'mono' }, `${have} / ${want}`)),
      want && h('div', { class: 'segs', role: 'img', 'aria-label': `권장 ${want} 중 ${have}` }, Array.from({ length: want }, (_, i) => h('span', { class: i < have ? 'on' : '' }))),
      h('p', {}, step.criteria),
      step.auto
        ? (project.done[n]
          ? h('p', { class: 'ok-line' }, icon('check', { size: 16 }), '완료됐어요!')
          : h('p', {}, '아직이에요. 기준을 채우면 자동으로 체크돼요.'))
        : [h('label', { class: 'check' }, doneToggle, h('span', {}, '이 단계 완료로 표시')), step.recommend && !step.meter && h('p', { class: 'small muted' }, step.recommend(stats))]));

  const vi = VISIBLE_STEPS.indexOf(step);
  const prev = VISIBLE_STEPS[vi - 1];
  const next = VISIBLE_STEPS[vi + 1];
  const last = VISIBLE_STEPS[VISIBLE_STEPS.length - 1].n; // 마지막 단계(저장 번호 6)
  const nav = h('nav', { class: 'step-nav', 'aria-label': '단계 이동' },
    prev ? h('a', { class: 'btn ghost', href: `#/project/${id}/${prev.n}` }, icon('arrow-left', { size: 18 }), `${prev.no}단계 ${prev.title}`) : h('span'),
    next ? h('a', { class: 'btn primary', href: `#/project/${id}/${next.n}` }, `${next.no}단계 ${next.title}${toward(next.title)}`, icon('arrow-right', { size: 18 }))
      : h('div', { class: 'row' }, project.done[last] && h('a', { class: 'btn primary', href: `#/project/${id}/report` }, '성장 기록 보기'), h('a', { class: project.done[last] ? 'btn' : 'btn dark', href: '#/projects' }, '작업대로 돌아가기')));

  view.append(
    h('div', { class: 'project-bar' },
      h('div', {}, h('a', { href: '#/projects', class: 'back' }, icon('arrow-left', { size: 16 }), '작업대'), h('h1', {}, project.name)),
      conns.length
        ? h('div', { class: 'conn-box' },
          h('label', { class: 'conn-pick' }, h('span', { class: 'muted small' }, 'AI 코치'), connSelect),
          keepNote, chatNote)
        : h('a', { href: '#/settings', class: 'btn small' }, 'AI 코치 연결하기')),
    h('nav', { class: 'stepper-wrap', 'aria-label': '학습 단계' }, project.level && h('p', { class: 'mono-label round-label' }, roundLabel(project)), stepper),
    h('div', { class: 'step-layout' },
      h('div', { class: 'step-main' }, ...WORK[step.key]().filter(Boolean), records_),
      h('aside', { class: 'step-aside' }, aiWidget, coachNote, levelCard({ project, records: recs, exam: examState(project, recs), step: n, refresh: ctx.refresh, onPromote: promote, onPick: async (name) => {
        const old = project.level;
        if (old?.current === name) return toast(`이미 ${name} 수준이에요.`);
        if (old && !confirm(`${name} 수준으로 바꿀까요?\n${name} 수준의 코스 점수(모작·변주 점수)는 처음부터 다시 쌓여요.`)) return;
        await save({ level: { start: old?.start ?? name, current: name, diagnosed: false, at: Date.now(), history: old?.history ?? [] } });
        toast(`수준을 ${name}${toward(name)} 바꿨어요.`, 'success');
        ctx.refresh();
      } }))),
    nav);
  return view;
}
