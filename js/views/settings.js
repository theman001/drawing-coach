import { del, getAll, getMeta, put, setMeta } from '../db.js';
import { icon } from '../icons.js';
import { okBaseUrl, PROVIDERS, providerOf, testConnection } from '../llm.js';
import { h, section, toast, uid } from '../ui.js';

export const maskKey = (k) => (!k ? '(없음)' : k.length <= 8 ? '••••••••' : `${k.slice(0, 3)}••••${k.slice(-4)}`);

// 플랫폼별 키 받는 법. 주소·메뉴 이름은 바뀔 수 있어서 확인한 날짜를 남긴다 (2026-12). 새 플랫폼은 PROVIDERS와 같은 키로 넣는다.
const GUIDES = {
  openai: {
    links: [['API 키 페이지 열기', 'https://platform.openai.com/api-keys'], ['결제·크레딧 페이지', 'https://platform.openai.com/settings/organization/billing/overview'], ['선불 결제 안내', 'https://help.openai.com/en/articles/8264644-setting-up-and-managing-prepaid-api-billing']],
    steps: [
      'OpenAI 계정으로 로그인해요. ChatGPT 구독과 API 결제는 따로예요. 구독 중이어도 API는 별도로 충전해야 해요.',
      '결제·크레딧 페이지에서 카드를 등록하고 선불 크레딧을 충전해요. 최소 $5부터예요. 크레딧이 없으면 호출이 거절돼요.',
      'API 키 페이지에서 새 비밀 키(Create new secret key)를 만들어요. 전체 키는 만들 때 한 번만 보이니 바로 복사해 두세요.',
      '결제 페이지에서 월 사용 한도를 걸어 두면 안심이에요.',
    ],
    note: '이미지 생성 모델은 계정 인증(조직 확인)을 요구할 수 있어요. 그럴 땐 OpenAI가 안내하는 절차를 따라 주세요.',
  },
  gemini: {
    links: [['API 키 페이지 열기', 'https://aistudio.google.com/apikey'], ['결제 페이지', 'https://aistudio.google.com/billing'], ['결제 안내 문서', 'https://ai.google.dev/gemini-api/docs/billing']],
    steps: [
      'Google 계정으로 Google AI Studio의 API 키 페이지에 들어가요.',
      'API 키 만들기(Create API key)를 눌러 프로젝트를 고르거나 새로 만들고, 키를 복사해요.',
      '코치(추론 모델)는 무료 등급으로 시작해 볼 수 있어요. 무료 한도는 모델마다 달라요.',
      '이미지 생성 모델은 유료 등급이 필요해요. 결제 페이지에서 결제 계정을 연결하거나 선불로 충전해요.',
    ],
    note: '결제를 연결했는데도 무료 등급 한도가 0이라는 오류(429)가 나면, 결제가 연결된 프로젝트에서 키를 새로 만들어 보세요.',
  },
  xai: {
    links: [['xAI 콘솔 열기', 'https://console.x.ai'], ['빠른 시작 문서', 'https://docs.x.ai/docs/quickstart'], ['팀·결제 문서', 'https://docs.x.ai/docs/teams-and-billing']],
    steps: [
      'xAI 콘솔(console.x.ai)에 가입하거나 로그인해요.',
      '콘솔의 결제(Billing) 메뉴에서 크레딧을 충전해요. 공식 안내는 충전한 뒤 키를 만드는 순서예요. 크레딧이 떨어지면 요청이 거절돼요.',
      '콘솔의 API Keys 메뉴에서 새 키를 만들고 복사해요. 창을 닫기 전에 꼭 복사해 두세요.',
    ],
    note: '키와 결제는 콘솔에서 고른 팀에 묶여요. 팀이 여러 개면 맞는 팀인지 확인해 주세요.',
  },
};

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
    session: h('input', { id: 'conn-session', type: 'checkbox' }),
    apiKey: h('input', { id: 'conn-key', type: 'password', required: true, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' }),
    baseUrl: h('input', { id: 'conn-base', type: 'text', inputmode: 'url', autocapitalize: 'off', spellcheck: 'false', required: true }),
  };
  // 선택된 플랫폼의 키 받는 법을 모달로. 열 때마다 새로 만든다.
  const openGuide = () => {
    const key = f.provider.value;
    const g = GUIDES[key];
    const dlg = h('dialog', { class: 'modal guide', 'aria-labelledby': 'guide-title' },
      h('div', { class: 'modal-head' },
        h('div', {}, h('h2', { id: 'guide-title' }, `${PROVIDERS[key].label} API 키 받는 법`),
          h('p', {}, '결제는 플랫폼이 직접 받아요. 이 앱은 결제에 관여하지 않아요.')),
        h('button', { type: 'button', class: 'modal-close', 'aria-label': '닫기', onclick: () => dlg.close() }, icon('close'))),
      h('ol', { class: 'guide-steps' }, g.steps.map((t) => h('li', {}, t))),
      g.note && h('p', { class: 'hint warn' }, g.note),
      h('p', { class: 'hint' }, '받은 키는 아래 "API 키" 칸에 붙여넣어요. 요금과 메뉴 이름은 바뀔 수 있어요. (확인: 2026-12)'),
      h('div', { class: 'guide-links' }, g.links.map(([label, href], i) =>
        h('a', { class: `btn${i ? '' : ' primary'}`, href, target: '_blank', rel: 'noopener noreferrer' }, label, i ? null : icon('arrow-right', { size: 18 })))));
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    dlg.showModal();
  };
  const keyHelp = h('button', { type: 'button', class: 'btn key-help', id: 'key-help', onclick: openGuide }, 'API 키는 어디서 받나요?');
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
  // 대화 이어가기는 Gemini(Interactions API)만. 다른 플랫폼에선 숨기고 끈 값으로 저장한다.
  const sessionRow = h('label', { class: 'check session-opt' }, f.session,
    h('span', {}, '대화 이어가기 (Google 서버에 저장)'));
  const sessionHint = h('p', { class: 'hint' },
    '켜면 프로젝트마다 코치와의 대화를 Google 서버가 기억해요. Procreate 안내를 첫 대화에 한 번만 보내고, 이전 피드백을 이어서 봐요. ' +
    '대신 대화 내용과 코치에게 보낸 그림이 Google 서버에 유료 키는 55일, 무료 키는 1일 동안 저장돼요. 이 앱에서는 지울 수 없고(Google AI Studio의 로그 화면에서 지워요), ' +
    '"새 대화로 시작"을 눌러도 이전 대화는 만료될 때까지 남아요. 끄면 저장 없이 매번 따로 보내요. 그림 지시문과 연결 테스트는 어느 쪽이든 저장하지 않아요. ' +
    '백업을 불러오면 이 설정은 꺼진 채로 들어와요.');
  const syncSession = () => {
    const on = f.provider.value === 'gemini';
    sessionRow.hidden = sessionHint.hidden = !on;
    if (!on) f.session.checked = false;
  };
  let prev = f.provider.value;
  /** Refill both model lists for the chosen platform. `conn`: the connection being edited, else follow the platform. */
  const applyProvider = (conn) => {
    const p = PROVIDERS[f.provider.value];
    const old = PROVIDERS[prev];
    fillModels(f.model, p.models, conn?.model);
    fillModels(f.imageModel, p.imageModels, conn?.imageModel);
    syncSession();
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
        field('이미지 생성 모델', f.imageModel, h('small', {}, '연습 그림을 만들어 낼 때 쓸 모델이에요.'))),
      sessionRow, sessionHint),
    h('div', { class: 'form-step' }, stepHead(3, 'API 키와 이름'),
      keyHelp,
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
      session: f.session.checked,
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
        c.provider === 'gemini' && h('dt', {}, '대화'), c.provider === 'gemini' && h('dd', {}, c.session ? '이어가기 (Google 서버에 저장)' : '매번 따로'),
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
          f.session.checked = c.session === true && c.provider === 'gemini';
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
