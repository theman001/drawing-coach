import { buildBackup, parseBackup } from '../backup.js';
import { clearAll, clearStores, del, getAll, getMeta, replaceAll, setMeta } from '../db.js';
import { icon } from '../icons.js';
import { fmtBytes, h, section, toast } from '../ui.js';

export async function dataView(_, ctx) {
  const [projects, images, records, conns] = await Promise.all(['projects', 'images', 'records', 'connections'].map(getAll));
  const storage = navigator.storage;
  // opened from the home screen icon? (iOS Safari only reports navigator.standalone)
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

  // ---------- storage ----------
  const usage = h('div', {});
  if (storage?.estimate) {
    const { usage: used = 0, quota = 0 } = await storage.estimate();
    const persisted = storage.persisted ? await storage.persisted() : false;
    usage.append(
      h('p', {}, `사용 중 ${fmtBytes(used)} / 브라우저가 허락한 공간 ${fmtBytes(quota)}`),
      h('progress', { max: quota || 1, value: used, 'aria-label': '저장 공간 사용량' }),
      h('p', { class: persisted ? 'status ok' : 'muted' }, persisted
        ? '영구 저장이 켜져 있어요. 브라우저가 공간이 부족해도 마음대로 지우지 않아요.'
        : '영구 저장이 꺼져 있어요. 기기 공간이 부족하면 브라우저가 데이터를 지울 수도 있어요.'),
      !persisted && storage.persist ? h('button', { type: 'button', class: 'btn', onclick: async () => {
        const ok = await storage.persist();
        toast(ok ? '영구 저장을 허락받았어요.' : '브라우저가 거절했어요. Safari는 홈 화면에 추가한 뒤 다시 시도하면 잘 돼요.', ok ? 'success' : 'warn');
        ctx.refresh();
      } }, '영구 저장 요청') : ''); // native append() would print a bare false as "false"
  } else {
    usage.append(h('p', { class: 'muted' }, '이 브라우저(또는 http 주소)에서는 저장 공간 정보를 볼 수 없어요.'));
  }

  // ---------- export ----------
  const includeKeys = h('input', { type: 'checkbox', id: 'backup-include-keys' });
  const exportBtn = h('button', { type: 'button', class: 'btn dark', id: 'backup-export' }, '백업 내보내기');
  exportBtn.addEventListener('click', async () => {
    if (includeKeys.checked && !confirm('API 키가 백업 파일에 평문으로 들어가요. 파일을 안전한 곳에만 보관할 거죠?')) return;
    exportBtn.disabled = true;
    try {
      const data = await buildBackup({ includeKeys: includeKeys.checked });
      const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
      const a = h('a', { href: url, download: `drawing-coach-backup-${new Date().toISOString().slice(0, 10)}.json` });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      await setMeta('lastBackupAt', Date.now()).catch(() => {}); // 경고 띠용 기록일 뿐: 실패해도 백업·복원 결과는 그대로
      toast('백업 파일을 만들었어요.', 'success');
    } catch (e) {
      toast(`백업을 만들지 못했어요: ${e.message}`, 'error');
    } finally {
      exportBtn.disabled = false;
    }
  });

  // ---------- import ----------
  const importInput = h('input', { type: 'file', accept: '.json,application/json', id: 'backup-import', class: 'visually-hidden' });
  const importStatus = h('p', { class: 'status', role: 'status' });
  importInput.addEventListener('change', async () => {
    const file = importInput.files[0];
    if (!file) return;
    try {
      const data = parseBackup(await file.text());
      const missingKeys = data.connections.some((c) => !c.apiKey);
      if (!confirm(`백업 내용: 프로젝트 ${data.projects.length}개, 이미지 ${data.images.length}장, AI 기록 ${data.records.length}개, 연결 ${data.connections.length}개${data.dropped ? `\n(이제 지원하지 않는 플랫폼의 연결 ${data.dropped}개는 빼고 불러와요)` : ''}${data.rebased ? `\n(Base URL ${data.rebased}개는 공식 주소로 바꿔요. 프록시를 썼다면 설정에서 다시 넣어 주세요)` : ''}\n\n지금 이 브라우저의 데이터를 모두 지우고 백업으로 바꿀까요?`)) {
        importInput.value = '';
        return;
      }
      await replaceAll(data);
      await setMeta('lastBackupAt', Date.now()).catch(() => {}); // 경고 띠용 기록일 뿐: 실패해도 백업·복원 결과는 그대로
      toast(missingKeys ? '불러왔어요! 키가 빠진 연결은 설정에서 키를 다시 넣어 주세요.' : '백업을 불러왔어요.', 'success');
      location.hash = '#/projects';
    } catch (e) {
      importStatus.className = 'status error';
      importStatus.textContent = e.message;
      importInput.value = '';
    }
  });

  // ---------- reset ----------
  // 세 가지: 전체 / API(연결만) / 프로젝트(프로젝트·이미지·기록만). 모두 확인창 + "초기화" 입력, 두 번 확인한다.
  const resetBtn = (id, label, { empty, ask, run, done, goto }) => {
    const btn = h('button', { type: 'button', class: 'btn danger-outline', id }, label);
    btn.addEventListener('click', async () => {
      if (empty) return toast('지울 게 아직 없어요.');
      if (!confirm(`${ask} 되돌릴 수 없어요.`)) return;
      if (prompt('마지막 확인이에요. 지우려면 "초기화"라고 입력해 주세요.')?.trim() !== '초기화') return toast('초기화를 취소했어요. 안전해요.');
      await run();
      toast(done, 'success');
      location.hash = goto;
    });
    return btn;
  };
  const resetAll = resetBtn('reset-all', '전체 초기화', {
    ask: '정말 모든 프로젝트, 이미지, AI 기록, 연결을 지울까요?', run: clearAll, done: '전부 지웠어요. 새로 시작해요.', goto: '#/settings' });
  const resetApi = resetBtn('reset-api', 'API 초기화', {
    empty: conns.length === 0,
    ask: `등록된 AI 코치 연결 ${conns.length}개를 API 키와 함께 지울까요? 프로젝트와 기록은 남아요.`,
    run: async () => { await clearStores(['connections']); await del('meta', 'defaultConnectionId'); },
    done: 'AI 코치 연결을 모두 지웠어요. 설정에서 다시 연결해 주세요.', goto: '#/settings' });
  const resetProjects = resetBtn('reset-projects', '프로젝트 초기화', {
    empty: projects.length === 0 && images.length === 0 && records.length === 0,
    ask: `프로젝트 ${projects.length}개와 이미지 ${images.length}장, AI 기록 ${records.length}개를 지울까요? AI 코치 연결은 남아요.`,
    run: () => clearStores(['projects', 'images', 'records']), done: '프로젝트를 모두 지웠어요.', goto: '#/projects' });

  // 백업 경고: 프로젝트가 있는데 백업이 없거나 7일이 넘었을 때만 (새 데이터 없이 meta.lastBackupAt 하나만 쓴다)
  const last = await getMeta('lastBackupAt');
  const days = last ? Math.floor((Date.now() - last) / 864e5) : null;
  const banner = projects.length > 0 && (last == null || days >= 7) && h('div', { class: 'banner', role: 'note' },
    icon('warn', { size: 20 }),
    h('p', {}, last == null ? '아직 백업한 적이 없어요. 기기를 바꾸거나 브라우저 데이터를 지우면 그림과 기록이 사라져요.' : `마지막 백업이 ${days}일 전이에요. 새로 만든 그림과 기록을 지켜 둘까요?`),
    h('button', { type: 'button', class: 'btn small', onclick: () => exportBtn.click() }, '지금 백업'));

  const stat = (label, n) => h('div', { class: 'stat' }, h('span', {}, label), h('strong', {}, String(n)));
  return h('div', { class: 'stack' },
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, '데이터'), h('p', {}, '모든 기록은 이 브라우저에만 있어요. 서버는 없어요. 백업은 내가 챙겨요.'))),
    banner,
    h('div', { class: 'data-grid' },
      section('저장 공간',
        h('div', { class: 'stats' }, stat('프로젝트', projects.length), stat('이미지', images.length), stat('AI 기록', records.length), stat('연결', conns.length)),
        usage),
      section('백업',
        h('p', { class: 'muted' }, '프로젝트, 이미지, AI 기록, 연결을 JSON 파일 하나로 내려받아요. 불러오면 지금 데이터를 통째로 바꿔요.'),
        h('label', { class: 'check' }, includeKeys, h('span', {}, 'API 키도 포함하기 (파일 관리 주의!)')),
        h('div', { class: 'row' }, exportBtn, h('label', { class: 'btn pick-btn' }, importInput, '백업 불러오기')),
        importStatus,
        last && h('p', { class: 'small muted' }, `마지막 백업: ${days === 0 ? '오늘' : `${days}일 전`}`)),
      section('알아 두기',
        h('ul', { class: 'plain-list' },
          h('li', {}, '브라우저 데이터를 지우거나 기기를 바꾸면 사라지니, 백업을 자주 해 주세요.'),
          h('li', {}, '백업 파일 하나로 내보내고, 다른 기기에서 불러와요.'),
          h('li', {}, 'API 키는 기본으로 빼고 내보내요. 넣으려면 한 번 더 확인해요.')),
        !installed && h('p', { class: 'hint', id: 'install-tip' },
          'iPad Safari에서 공유 버튼 → "홈 화면에 추가"를 해 두면 앱처럼 열리고, 데이터도 더 잘 지켜져요. 인터넷이 끊겨도 앱 화면은 열려요. 단, 홈 화면 앱은 Safari와 저장 공간이 따로라서 지금 데이터는 백업 → 앱에서 불러오기로 옮겨 주세요.')),
      h('section', { class: 'card danger' },
        h('h2', {}, '초기화'),
        h('p', { class: 'muted' }, '지우기 전에 백업을 해 두면 좋아요. 모두 두 번 확인한 뒤에만 실행되고, 되돌릴 수 없어요.'),
        h('ul', { class: 'reset-list' },
          h('li', {}, h('div', {}, h('strong', {}, '프로젝트 초기화'), h('p', { class: 'muted small' }, '프로젝트, 이미지, AI 기록을 모두 지워요. 연결(API 키)은 남아요.')), resetProjects),
          h('li', {}, h('div', {}, h('strong', {}, 'API 초기화'), h('p', { class: 'muted small' }, '등록된 AI 코치 연결을 키와 함께 모두 지워요. 프로젝트와 기록은 남아요.')), resetApi),
          h('li', {}, h('div', {}, h('strong', {}, '전체 초기화'), h('p', { class: 'muted small' }, '프로젝트, 이미지, AI 기록, 연결을 모두 지워요.')), resetAll)))));
}
