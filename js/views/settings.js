import { del, getAll, getMeta, put, setMeta } from '../db.js';
import { icon } from '../icons.js';
import { okBaseUrl, PROVIDERS, providerOf, testConnection } from '../llm.js';
import { h, section, toast, uid } from '../ui.js';

export const maskKey = (k) => (!k ? '(없음)' : k.length <= 8 ? '••••••••' : `${k.slice(0, 3)}••••${k.slice(-4)}`);

export async function settingsView(_, ctx) {
  const conns = (await getAll('connections')).sort((a, b) => a.createdAt - b.createdAt);
  const savedDefault = await getMeta('defaultConnectionId');
  const defaultId = conns.find((c) => c.id === savedDefault)?.id || conns[0]?.id;

  const head = h('div', { class: 'page-head' }, h('div', {},
    h('h1', {}, 'AI 코치 연결'),
    h('p', {}, '플랫폼, 모델, API 키를 한 묶음(연결)으로 저장해요. 여러 개 등록해 두고 프로젝트마다 골라 쓸 수 있어요.')));
  const welcome = !conns.length && h('section', { class: 'card accent welcome' },
    h('h2', {}, '어서 와요! 반가워요'),
    h('p', {}, '드로잉 코치는 좋아하는 그림체를 6단계로 뜯어보고, 따라 그리고, 내 것으로 만드는 연습장이에요.'),
    h('p', {}, '코치 역할을 할 AI를 부르려면 연결이 하나 필요해요. 아래에서 플랫폼과 API 키를 등록해 주세요. 30초면 끝나요!'));

  const notice = h('aside', { class: 'notice' },
    h('strong', {}, icon('shield', { size: 18 }), 'API 키 보관 안내'),
    h('ul', {},
      h('li', {}, 'API 키는 이 브라우저의 IndexedDB에 암호화 없이(평문) 저장돼요. 서버로는 각 AI 플랫폼에만 전송돼요.'),
      h('li', {}, '공용 PC나 남과 함께 쓰는 기기에서는 쓰지 마세요.'),
      h('li', {}, '플랫폼 콘솔에서 사용량 한도를 걸어 둔 이 앱 전용 키를 만들어 쓰는 걸 강력 추천해요.')));

  // ---------- form ----------
  let editing = null;
  // platform picker: a segmented control (radio group) that quacks like a <select>: .value, change events
  const providerBox = h('div', { id: 'conn-provider', class: 'segmented', role: 'radiogroup', 'aria-labelledby': 'conn-provider-label' },
    Object.entries(PROVIDERS).map(([k, p], i) => h('label', { class: 'seg' },
      h('input', { type: 'radio', name: 'conn-provider', value: k, checked: i === 0, class: 'visually-hidden' }), h('b', {}, p.label))));
  const f = {
    provider: {
      el: providerBox,
      get value() { return providerBox.querySelector('input:checked')?.value; },
      set value(v) { providerBox.querySelectorAll('input').forEach((r) => { r.checked = r.value === v; }); },
      addEventListener: (type, fn) => providerBox.addEventListener(type, fn),
    },
    name: h('input', { id: 'conn-name', maxlength: 60, placeholder: '예: 내 GPT', autocomplete: 'off' }),
    model: h('select', { id: 'conn-model' }),
    imageModel: h('select', { id: 'conn-image-model' }),
    apiKey: h('input', { id: 'conn-key', type: 'password', required: true, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }),
    baseUrl: h('input', { id: 'conn-base', type: 'text', inputmode: 'url', autocapitalize: 'off', spellcheck: 'false', required: true }),
  };
  const keyToggle = h('button', { type: 'button', class: 'btn ghost', 'aria-pressed': 'false' }, '보기');
  keyToggle.addEventListener('click', () => {
    const show = f.apiKey.type === 'password';
    f.apiKey.type = show ? 'text' : 'password';
    keyToggle.textContent = show ? '숨기기' : '보기';
    keyToggle.setAttribute('aria-pressed', String(show));
  });
  // The platform's list, plus a saved model that is no longer on it, so editing never swaps it silently
  const fillModels = (select, list, saved) => {
    select.replaceChildren(...[...new Set([...list, saved].filter(Boolean))].map((m) => h('option', { value: m }, m)));
    select.value = saved || list[0];
  };
  let prev = f.provider.value;
  /** Refill both model lists for the chosen platform. `conn`: the connection being edited, else follow the platform. */
  const applyProvider = (conn) => {
    const p = PROVIDERS[f.provider.value];
    const old = PROVIDERS[prev];
    fillModels(f.model, p.models, conn?.model);
    fillModels(f.imageModel, p.imageModels, conn?.imageModel);
    f.baseUrl.placeholder = p.base;
    if (!conn) {
      if (!f.baseUrl.value || f.baseUrl.value === old.base) f.baseUrl.value = p.base;
      if (!f.name.value || f.name.value === old.label) f.name.value = p.label;
    }
    prev = f.provider.value;
  };
  f.provider.addEventListener('change', () => applyProvider());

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
    f.baseUrl.value = f.name.value = '';
    applyProvider();
  };
  cancel.addEventListener('click', reset);

  const field = (label, input, ...extra) => h('label', { class: 'field' }, h('span', {}, label), input, ...extra);
  const stepHead = (num, title, id) => h('h3', { id }, h('span', { class: 'num' }, num), title);
  const form = h('form', { class: 'form', id: 'conn-form', novalidate: false },
    h('div', { class: 'form-step' }, stepHead(1, '플랫폼', 'conn-provider-label'), f.provider.el),
    h('div', { class: 'form-step' }, stepHead(2, '모델'),
      h('div', { class: 'field-row' },
        field('추론 모델', f.model, h('small', {}, '그림을 보고 분석·피드백하는 코치 모델이에요.')),
        field('이미지 생성 모델', f.imageModel, h('small', {}, '연습 그림을 만들어 낼 때 쓸 모델이에요.')))),
    h('div', { class: 'form-step' }, stepHead(3, 'API 키와 이름'),
      field('이름', f.name),
      h('div', { class: 'field' }, h('label', { for: 'conn-key' }, 'API 키'), h('div', { class: 'row nowrap' }, f.apiKey, keyToggle)),
      field('Base URL', f.baseUrl)),
    h('div', { class: 'form-foot' }, submit, cancel));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const p = PROVIDERS[f.provider.value];
    const baseUrl = f.baseUrl.value.trim().replace(/\/+$/, '') || p.base;
    if (!okBaseUrl(baseUrl)) return toast('Base URL은 https:// 주소여야 해요. (http는 이 기기의 localhost·127.0.0.1만 돼요)', 'error');
    const now = Date.now();
    const conn = {
      ...(editing || { id: uid(), createdAt: now }),
      provider: f.provider.value,
      name: f.name.value.trim() || p.label,
      model: f.model.value,
      imageModel: f.imageModel.value,
      apiKey: f.apiKey.value.trim(),
      baseUrl,
      updatedAt: now,
    };
    await put('connections', conn);
    if (!defaultId) await setMeta('defaultConnectionId', conn.id);
    toast(editing ? '연결을 고쳤어요' : conns.length ? '연결을 추가했어요' : '첫 연결 완료! 이제 프로젝트를 만들어 볼까요?', 'success');
    ctx.refresh();
  });

  // ---------- list ----------
  const card = (c) => {
    const p = providerOf(c.provider);
    const result = h('p', { class: 'status', role: 'status' });
    const testBtn = h('button', { type: 'button', class: 'btn' }, '연결 테스트');
    testBtn.addEventListener('click', async () => {
      testBtn.disabled = true;
      result.className = 'status busy';
      result.textContent = '코치에게 인사 보내는 중…';
      try {
        const { ms, reply } = await testConnection(c);
        result.className = 'status ok';
        result.textContent = `연결 성공! ${(ms / 1000).toFixed(2)}초 · 응답: "${reply}"`;
      } catch (err) {
        result.className = 'status error';
        result.textContent = err.message;
      } finally {
        testBtn.disabled = false;
      }
    });
    const isDefault = c.id === defaultId;
    return h('article', { class: `conn${isDefault ? ' is-default' : ''}`, 'data-id': c.id },
      h('div', { class: 'conn-head' }, h('strong', { class: 'conn-name' }, c.name), isDefault && h('span', { class: 'badge accent' }, '기본')),
      h('dl', { class: 'kv' },
        h('dt', {}, '플랫폼'), h('dd', {}, p?.label || c.provider),
        h('dt', {}, '추론 모델'), h('dd', { class: 'mono' }, c.model),
        h('dt', {}, '이미지 모델'), h('dd', { class: 'mono' }, c.imageModel || '(없음)'),
        h('dt', {}, 'API 키'), h('dd', { class: 'mono conn-key' }, maskKey(c.apiKey)),
        h('dt', {}, 'Base URL'), h('dd', { class: 'mono' }, c.baseUrl)),
      // a platform this app dropped (e.g. from an old version): it can only be deleted
      !p && h('p', { class: 'hint' }, '이제 지원하지 않는 플랫폼이에요. 지우고 새로 연결해 주세요.'),
      h('div', { class: 'conn-actions' },
        p && testBtn,
        p && !isDefault && h('button', { type: 'button', class: 'btn ghost', onclick: async () => { await setMeta('defaultConnectionId', c.id); toast(`"${c.name}"을(를) 기본 연결로 정했어요`, 'success'); ctx.refresh(); } }, '기본으로 지정'),
        p && h('button', { type: 'button', class: 'btn ghost', onclick: () => {
          editing = c;
          f.provider.value = c.provider;
          prev = c.provider;
          applyProvider(c);
          f.name.value = c.name;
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
          toast('연결을 지웠어요');
          ctx.refresh();
        } }, '삭제')),
      result);
  };

  reset();
  const addNew = h('button', { type: 'button', class: 'btn add-conn', onclick: () => { reset(); f.name.focus(); } }, icon('plus', { size: 18 }), '새 연결 추가');
  return h('div', { class: 'stack settings' }, head, welcome,
    h('div', { class: 'settings-grid' },
      h('div', { class: 'stack' },
        conns.length > 0 && h('section', { class: 'card' },
          h('div', { class: 'card-title' }, h('h2', {}, '내 연결'), h('span', { class: 'muted small' }, `${conns.length}개`)),
          h('div', { class: 'conn-list' }, conns.map(card)),
          h('div', { class: 'row' }, addNew)),
        notice),
      h('section', { class: 'card' }, formTitle, form)));
}
