import { del, getAll, getMeta, put, setMeta } from '../db.js';
import { PROVIDERS, testConnection } from '../llm.js';
import { h, section, toast, uid } from '../ui.js';

export const maskKey = (k) => (!k ? '(없음)' : k.length <= 8 ? '••••••••' : `${k.slice(0, 3)}••••${k.slice(-4)}`);

export async function settingsView(_, ctx) {
  const conns = (await getAll('connections')).sort((a, b) => a.createdAt - b.createdAt);
  const savedDefault = await getMeta('defaultConnectionId');
  const defaultId = conns.find((c) => c.id === savedDefault)?.id || conns[0]?.id;

  const intro = conns.length
    ? h('h1', {}, '설정 ⚙️')
    : h('section', { class: 'card welcome' },
        h('h1', {}, '어서 와요! 반가워요 👋'),
        h('p', {}, '드로잉 코치는 좋아하는 그림체를 6단계로 뜯어보고, 따라 그리고, 내 것으로 만드는 연습장이에요.'),
        h('p', {}, '코치 역할을 할 AI를 부르려면 연결이 하나 필요해요. 아래에서 플랫폼과 API 키를 등록해 주세요. 30초면 끝나요!'));

  const notice = h('aside', { class: 'notice' },
    h('strong', {}, '🔐 API 키 보관 안내'),
    h('ul', {},
      h('li', {}, 'API 키는 이 브라우저의 IndexedDB에 암호화 없이(평문) 저장돼요. 서버로는 각 AI 플랫폼에만 전송돼요.'),
      h('li', {}, '공용 PC나 남과 함께 쓰는 기기에서는 쓰지 마세요.'),
      h('li', {}, '플랫폼 콘솔에서 사용량 한도를 걸어 둔 이 앱 전용 키를 만들어 쓰는 걸 강력 추천해요.')));

  // ---------- form ----------
  let editing = null;
  const datalist = h('datalist', { id: 'model-options' });
  const f = {
    provider: h('select', { id: 'conn-provider' }, Object.entries(PROVIDERS).map(([k, p]) => h('option', { value: k }, p.label))),
    name: h('input', { id: 'conn-name', maxlength: 60, placeholder: '예: 내 GPT', autocomplete: 'off' }),
    model: h('input', { id: 'conn-model', list: 'model-options', required: true, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }),
    apiKey: h('input', { id: 'conn-key', type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }),
    baseUrl: h('input', { id: 'conn-base', type: 'text', inputmode: 'url', autocapitalize: 'off', spellcheck: 'false', required: true }),
  };
  const keyLabel = h('span', {}, 'API 키');
  const keyToggle = h('button', { type: 'button', class: 'btn ghost', 'aria-pressed': 'false' }, '보기');
  keyToggle.addEventListener('click', () => {
    const show = f.apiKey.type === 'password';
    f.apiKey.type = show ? 'text' : 'password';
    keyToggle.textContent = show ? '숨기기' : '보기';
    keyToggle.setAttribute('aria-pressed', String(show));
  });
  const localHint = h('p', { class: 'hint' },
    '로컬 LLM은 서버에서 CORS를 열어 줘야 해요. Ollama라면 OLLAMA_ORIGINS 환경변수에 이 사이트 주소를 넣고 다시 켜 주세요. ' +
    'https로 올린 사이트에서 http 주소를 부르면 브라우저(특히 Safari)가 막을 수 있어요. 자세한 건 README를 봐 주세요.');
  const deepseekHint = h('p', { class: 'hint' }, 'DeepSeek은 모델에 따라 이미지를 못 읽어요. 이미지 요청 전에 한 번 더 물어볼게요.');

  let prev = f.provider.value;
  const applyProvider = (fromUser) => {
    const p = PROVIDERS[f.provider.value];
    const old = PROVIDERS[prev];
    datalist.replaceChildren(...p.models.map((m) => h('option', { value: m })));
    f.model.placeholder = p.models[0];
    f.baseUrl.placeholder = p.base;
    if (fromUser) {
      if (!f.model.value || old.models.includes(f.model.value)) f.model.value = p.models[0];
      if (!f.baseUrl.value || f.baseUrl.value === old.base) f.baseUrl.value = p.base;
      if (!f.name.value || f.name.value === old.label) f.name.value = p.label;
    }
    f.apiKey.required = p.needsKey;
    keyLabel.textContent = p.needsKey ? 'API 키' : 'API 키 (선택)';
    localHint.hidden = f.provider.value !== 'local';
    deepseekHint.hidden = f.provider.value !== 'deepseek';
    prev = f.provider.value;
  };
  f.provider.addEventListener('change', () => applyProvider(true));

  const formTitle = h('h2', {}, '새 연결 추가');
  const submit = h('button', { type: 'submit', class: 'btn primary' }, '연결 저장');
  const cancel = h('button', { type: 'button', class: 'btn ghost', hidden: true }, '수정 취소');
  const reset = () => {
    editing = null;
    form.reset();
    f.apiKey.type = 'password';
    keyToggle.textContent = '보기';
    formTitle.textContent = '새 연결 추가';
    submit.textContent = '연결 저장';
    cancel.hidden = true;
    prev = f.provider.value;
    f.model.value = f.baseUrl.value = f.name.value = '';
    applyProvider(true);
  };
  cancel.addEventListener('click', reset);

  const field = (label, input, ...extra) => h('label', { class: 'field' }, h('span', {}, label), input, ...extra);
  const form = h('form', { class: 'form', id: 'conn-form', novalidate: false },
    field('플랫폼', f.provider),
    field('이름', f.name),
    field('모델명', f.model, datalist, h('small', { class: 'muted' }, '추천 목록에서 고르거나 직접 입력해도 돼요.')),
    h('div', { class: 'field' }, h('label', { for: 'conn-key' }, keyLabel), h('div', { class: 'row nowrap' }, f.apiKey, keyToggle)),
    field('Base URL', f.baseUrl),
    localHint, deepseekHint,
    h('div', { class: 'row' }, submit, cancel));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const p = PROVIDERS[f.provider.value];
    const baseUrl = f.baseUrl.value.trim().replace(/\/+$/, '') || p.base;
    if (!/^https?:\/\/[^\s/]+/i.test(baseUrl)) return toast('Base URL은 http:// 또는 https://로 시작해야 해요.', 'error');
    const now = Date.now();
    const conn = {
      ...(editing || { id: uid(), createdAt: now }),
      provider: f.provider.value,
      name: f.name.value.trim() || p.label,
      model: f.model.value.trim(),
      apiKey: f.apiKey.value.trim(),
      baseUrl,
      updatedAt: now,
    };
    await put('connections', conn);
    if (!defaultId) await setMeta('defaultConnectionId', conn.id);
    toast(editing ? '연결을 고쳤어요 ✏️' : conns.length ? '연결을 추가했어요 🔌' : '첫 연결 완료! 이제 프로젝트를 만들어 볼까요? 🎉', 'success');
    ctx.refresh();
  });

  // ---------- list ----------
  const card = (c) => {
    const p = PROVIDERS[c.provider];
    const result = h('p', { class: 'status', role: 'status' });
    const testBtn = h('button', { type: 'button', class: 'btn' }, '연결 테스트');
    testBtn.addEventListener('click', async () => {
      testBtn.disabled = true;
      result.className = 'status busy';
      result.textContent = '⏳ 코치에게 인사 보내는 중…';
      try {
        const { ms, reply } = await testConnection(c);
        result.className = 'status ok';
        result.textContent = `✅ 연결 성공! ${(ms / 1000).toFixed(2)}초 · 응답: "${reply}"`;
      } catch (err) {
        result.className = 'status error';
        result.textContent = `❌ ${err.message}`;
      } finally {
        testBtn.disabled = false;
      }
    });
    const isDefault = c.id === defaultId;
    return h('article', { class: 'conn', 'data-id': c.id },
      h('div', { class: 'conn-head' }, h('strong', { class: 'conn-name' }, c.name), isDefault && h('span', { class: 'badge accent' }, '기본')),
      h('dl', { class: 'kv' },
        h('dt', {}, '플랫폼'), h('dd', {}, p?.label || c.provider),
        h('dt', {}, '모델'), h('dd', { class: 'mono' }, c.model),
        h('dt', {}, 'API 키'), h('dd', { class: 'mono conn-key' }, maskKey(c.apiKey)),
        h('dt', {}, 'Base URL'), h('dd', { class: 'mono' }, c.baseUrl)),
      h('div', { class: 'row' },
        testBtn,
        !isDefault && h('button', { type: 'button', class: 'btn ghost', onclick: async () => { await setMeta('defaultConnectionId', c.id); toast(`"${c.name}"을(를) 기본 연결로 정했어요 ⭐`, 'success'); ctx.refresh(); } }, '기본으로 지정'),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => {
          editing = c;
          f.provider.value = c.provider;
          prev = c.provider;
          applyProvider(false);
          f.name.value = c.name;
          f.model.value = c.model;
          f.apiKey.value = c.apiKey;
          f.baseUrl.value = c.baseUrl;
          formTitle.textContent = `"${c.name}" 수정`;
          submit.textContent = '수정 저장';
          cancel.hidden = false;
          form.scrollIntoView({ behavior: 'smooth', block: 'start' });
          f.name.focus({ preventScroll: true });
        } }, '수정'),
        h('button', { type: 'button', class: 'btn danger', onclick: async () => {
          if (!confirm(`"${c.name}" 연결을 지울까요?`)) return;
          await del('connections', c.id);
          if (isDefault) await setMeta('defaultConnectionId', conns.find((x) => x.id !== c.id)?.id ?? null);
          toast('연결을 지웠어요 🗑️');
          ctx.refresh();
        } }, '삭제')),
      result);
  };

  reset();
  return h('div', { class: 'stack' },
    intro,
    notice,
    conns.length > 0 && section('내 AI 연결',
      h('div', { class: 'conn-list' }, conns.map(card)),
      h('p', {}, h('a', { href: '#/projects', class: 'btn primary' }, '프로젝트로 가기 →'))),
    h('section', { class: 'card' }, formTitle, form));
}
