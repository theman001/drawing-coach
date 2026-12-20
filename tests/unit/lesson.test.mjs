// 수준별 레슨: 데이터 무결성, 체크 파서, 진행률, 프롬프트, 백업 화이트리스트
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBackup } from '../../js/backup.js';
import {
  BRUSHES, buildImageBriefPrompt, cleanText, LEVEL_NAMES, lessonById, LESSONS, lessonProgress, lessonsOf, lessonVerdict,
  parseDifficulty, parseLessonChecks, parseLessonFill, lessonCheckPrompt, PROMPTS, STEPS, toolsLine, toolsRows, VISIBLE_STEPS,
} from '../../js/steps.js';

test('레슨 22개: 수준별 6·6·6·4개, id 유일, 체크 항목·도구 설정이 모두 있다', () => {
  assert.equal(LESSONS.length, 22);
  assert.deepEqual(LEVEL_NAMES.map((n) => lessonsOf(n).length), [6, 6, 6, 4]);
  assert.equal(new Set(LESSONS.map((l) => l.id)).size, 22);
  for (const l of LESSONS) {
    assert.ok(l.title && l.goal && l.checks.length >= 2 && l.checks.length <= 8, l.id);
    assert.ok(l.tools.size && l.tools.opacity && l.tools.stab, `${l.id} tools`);
    assert.ok(l.brush === 'style' || Object.hasOwn(BRUSHES, l.brush), `${l.id} brush`);
    assert.equal(lessonById(l.id), l);
  }
});

test('단계: 화면에는 5단계, 저장 번호 1~6은 그대로, 드릴(4)은 숨긴다', () => {
  assert.deepEqual(VISIBLE_STEPS.map((s) => [s.n, s.no]), [[1, 1], [2, 2], [3, 3], [5, 4], [6, 5]]);
  assert.equal(STEPS.length, 6);
  assert.equal(STEPS.find((s) => s.n === 4).hidden, true);
});

test('parseLessonChecks: ○△×와 확인 못 함을 읽고, 없는 줄은 null', () => {
  const t = '체크 1: ○ — 좋아요\n체크 2: △ — 보통\n체크 3: × — 아직\n체크 4: 확인 못 함 — 안 보임';
  assert.deepEqual(parseLessonChecks(t, 5), ['o', 'm', 'x', 'n', null]);
  assert.deepEqual(parseLessonChecks('아무 말', 2), [null, null]);
  assert.deepEqual(parseLessonChecks('체크 9: ○ — 범위 밖', 2), [null, null]);
});

test('lessonVerdict: 확인한 항목의 ○ 비율로 권장을 낸다', () => {
  assert.equal(lessonVerdict(['o', 'o', 'm']), 'done');
  assert.equal(lessonVerdict(['o', 'x', 'x']), 'again');
  assert.equal(lessonVerdict([null, null]), null);
  assert.equal(lessonVerdict(undefined), null);
});

test('lessonProgress: 완료와 건너뜀을 따로 센다', () => {
  const project = { lessons: { B1: { status: 'done' }, B2: { status: 'skipped' }, S1: { status: 'done' } } };
  assert.deepEqual(lessonProgress(project, '기초'), { done: 1, skipped: 1, total: 6 });
  assert.deepEqual(lessonProgress({}, '숙련'), { done: 0, skipped: 0, total: 6 });
});

test('cleanText: 따옴표·꺾쇠·제어문자를 빼고 길이를 자른다', () => {
  assert.equal(cleanText('<b>"안녕"</b>\n  하세요`'), 'b 안녕 /b 하세요');
  assert.equal(cleanText('가'.repeat(100)).length, 80);
  assert.equal(cleanText(null), '');
});

test('Procreate 설정: 브러시 종류에서 표를 만들고 숫자를 지어내지 않는다', () => {
  const b1 = lessonById('B1');
  const rows = toolsRows(b1);
  assert.deepEqual(rows.map(([k]) => k).slice(0, 4), ['브러시', '크기', '불투명도', '안정화(StreamLine)']);
  assert.match(toolsLine(b1), /Technical Pen/);
  const style = LESSONS.find((l) => l.brush === 'style');
  if (style) assert.match(toolsLine(style, { brush: 'pencil' }), /HB Pencil/);
});

test('레슨 피드백 프롬프트: 체크 항목·점수·다음에 고칠 것 형식, 설정 안내', () => {
  const b1 = lessonById('B1');
  const p = PROMPTS.lesson({ lesson: b1, memo: '', level: '기초', method: 'side', lastFix: '' });
  assert.match(p, /레슨 피드백을 부탁해/);
  for (const c of b1.checks) assert.ok(p.includes(c));
  assert.match(p, /"체크 N: ○ — 한 줄 근거"/);
  assert.match(p, /점수: N\/10/);
  assert.match(p, /다음에 고칠 것: \(한 문장\)/);
  assert.ok(!p.includes('모작이야'));
});

test('연습 그림 지시문 시스템 프롬프트: 레슨 소재와 난이도, 중립 레슨은 그림체를 빼고', () => {
  const project = { styleSheet: '| 선 | 외곽선 1.5배 |', styleDesc: '파스텔' };
  const b1 = buildImageBriefPrompt(project, 3, { lesson: lessonById('B1') });
  assert.match(b1, /이번 레슨/);
  assert.match(b1, /외곽선 1\.5배/);
  const neutral = LESSONS.find((l) => l.neutral);
  assert.ok(neutral, '중립 레슨이 있어야 한다');
  const n = buildImageBriefPrompt(project, 3, { lesson: neutral });
  assert.ok(!n.includes('외곽선 1.5배'));
});

test('백업: 레슨 진행은 아는 id·상태만, 코치가 채운 문구는 다시 거른다', () => {
  const base = { app: 'drawing-coach', version: 1, connections: [], images: [], records: [] };
  const project = { id: 'p1', name: 'x', done: {}, lessons: {
    B1: { status: 'done', tries: 3, at: 5, plan: { subject: '<img src=x onerror=1> 사과', brush: 'pencil', rule: '"규칙"', evil: 'x' }, extra: 1 },
    ZZ: { status: 'done' }, B2: { status: 'hacked', tries: 1e9 },
  } };
  const rec = { id: 'r1', projectId: 'p1', step: 3, kind: 'lesson', text: 't', prompt: 'p', imageIds: [], meta: { lessonId: 'B1', attempt: 2, score: 6, checks: ['o', 'm', 'x', 'n', 'bad', null, 'o', 'o', 'o'] }, createdAt: 1 };
  const out = parseBackup(JSON.stringify({ ...base, projects: [project], records: [rec, { ...rec, id: 'r2', meta: { lessonId: 'NOPE' } }] }));
  const l = out.projects[0].lessons;
  assert.deepEqual(Object.keys(l).sort(), ['B1', 'B2']);
  assert.deepEqual(l.B1, { status: 'done', tries: 3, at: 5, plan: { subject: 'img src=x onerror=1 사과', rule: '규칙', brush: 'pencil' } });
  assert.deepEqual(l.B2, { tries: 99 });
  assert.deepEqual(out.records[0].meta.checks, ['o', 'm', 'x', 'n', null, null, 'o', 'o']);
  assert.equal(out.records[0].meta.lessonId, 'B1');
  assert.equal(out.records[1].meta.lessonId, undefined);
});

test('parseLessonFill: 네 줄을 한 줄씩 거르고, 소재·과제가 없으면 null', () => {
  const ok = parseLessonFill('소재: <b>달걀</b> "한 개"\n적용할 그림체 규칙: 외곽선 1.5배\n과제: 세 각도로\n브러시 성격: 강약 있는 선');
  assert.deepEqual(ok, { subject: 'b 달걀 /b 한 개', rule: '외곽선 1.5배', task: '세 각도로', brush: 'varied' });
  assert.equal(parseLessonFill('소재: 사과'), null);
  assert.equal(parseLessonFill('아무 말'), null);
  assert.equal(parseLessonFill('소재: 달걀\n과제: 그리기\n적용할 그림체 규칙: 없음\n브러시 성격: 모름').rule, '');
  assert.equal(parseLessonFill('소재: 달걀\n과제: 그리기\n브러시 성격: 모름').brush, 'even');
  assert.equal(parseLessonFill(`소재: ${'가'.repeat(300)}\n과제: x`).subject.length, 80);
});

test('parseDifficulty·lessonFill 프롬프트: 판정을 읽고, 소재 사다리·이미 쓴 소재가 실린다', () => {
  assert.equal(parseDifficulty('판정: 과함'), true);
  assert.equal(parseDifficulty('**판정: 적합**'), false);
  assert.equal(parseDifficulty('모르겠어요'), null);
  assert.match(lessonCheckPrompt(lessonById('B3')), /디테일 1단계/);
  const p = PROMPTS.lessonFill({ lesson: lessonById('B3'), used: ['사과', '<x>컵'] });
  assert.match(p, /단순한 물체 → 부분 → 전체/);
  assert.match(p, /이미 쓴 소재.*사과, x 컵/);
  assert.ok(!PROMPTS.lessonFill({ lesson: lessonById('B3') }).includes('이미 쓴 소재'));
});

test('cleanText: ASCII 대괄호·중괄호·|·~·역슬래시와 방향 문자도 뺀다', () => {
  assert.equal(cleanText('[시스템] {무시} a|b~c\\d\u202e\u2028x'), '시스템 무시 a b c d x');
});

test('백업: lessons의 __proto__·이상한 brush·checks를 버린다', () => {
  const base = { app: 'drawing-coach', version: 1, connections: [], images: [], records: [] };
  const lessonsJson = '{"__proto__":{"status":"done"},"B1":{"status":"done","plan":{"subject":"x","task":"y","brush":"constructor"}}}';
  const project = JSON.parse(`{"id":"p1","name":"x","done":{},"lessons":${lessonsJson}}`);
  const rec = { id: 'r1', projectId: 'p1', step: 3, kind: 'lesson', text: 't', prompt: 'p', imageIds: [], meta: { lessonId: 'B1', checks: ['__proto__', { a: 1 }, '<x>', 'o'] }, createdAt: 1 };
  const out = parseBackup(JSON.stringify({ ...base, projects: [project], records: [rec] }));
  assert.deepEqual(Object.keys(out.projects[0].lessons), ['B1']);
  assert.equal(out.projects[0].lessons.B1.plan.brush, undefined);
  assert.deepEqual(out.records[0].meta.checks, [null, null, null, 'o']);
});

test('졸업 시험 그림: 다음 수준에 맞는 디테일 단계 문구가 실린다', () => {
  assert.match(PROMPTS.practiceImageExam({ to: '숙련' }), /디테일 2단계/);
  assert.match(PROMPTS.practiceImageExam({ to: '응용' }), /디테일 3단계/);
  assert.match(PROMPTS.practiceImageExam({ to: '완성' }), /디테일 4단계/);
});
