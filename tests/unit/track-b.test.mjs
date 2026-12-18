import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AXES, AXIS_KEYS, COACH_PRINCIPLES, judgeLevel, parseAxes, parseScore, PROMPTS } from '../../js/steps.js';

const LABELS = Object.values(AXES).flatMap((g) => Object.values(g.items));
const TIPS = '**그림 실력 팁**: 구 5분\n**Procreate 꿀팁**: 알파 잠금';

test('parseScore: 굵게·"N점/10"·"N/10점"을 읽는다', () => {
  for (const s of ['**점수**: 7/10', '**점수:** 7/10', '점수: **7**/10', '점수: 7점/10', '점수: 7/10점', '- **점수** : **7 점** / 10', '점수: 7 / 10']) assert.equal(parseScore(`본문\n${s}\n다음에 고칠 것: x`), 7, s);
});

test('parseScore: 끝 다섯 줄(빈 줄 제외)만 읽고, 그 안에선 마지막 것', () => {
  assert.equal(parseScore('지난번 점수: 3/10\n본문 1\n본문 2\n본문 3\n본문 4\n본문 5\n다음에 고칠 것: x'), null); // 점수 줄이 빠지면 본문 언급을 점수로 쓰지 않는다
  assert.equal(parseScore('지난번 점수: 3/10\n\n\n\n\n\n\n\n점수: 8/10'), 8);
  assert.equal(parseScore('a\n지난번 점수: 3/10\n\n\n\n\n\n\n'), 3); // 빈 줄은 세지 않는다
  assert.equal(parseScore('점수: 3/10\n점수: 9/10'), 9);
  assert.equal(parseScore('점수: 7/100'), null);
  assert.equal(parseScore('점수: -2/10'), null);
  assert.equal(parseScore('점수: 99/10'), 10);
});

test('parseScore: 20만 자 입력도 바로 끝난다 (ReDoS 방지)', () => {
  const bad = [' '.repeat(200_000), '\n'.repeat(200_000), `점수${' *'.repeat(100_000)}`, '점수: '.repeat(40_000), `점수:${' '.repeat(200_000)}7`];
  const t = performance.now();
  for (const b of bad) parseScore(b);
  assert.ok(performance.now() - t < 500, `${Math.round(performance.now() - t)}ms`);
});

test('parseAxes: 번호 목록, 표 행, "N/10점"·"N점/10"을 읽는다', () => {
  const numbered = LABELS.map((l, i) => `${i + 1}. ${l}: 5/10 — 근거`).join('\n');
  assert.deepEqual(parseAxes(numbered), Object.fromEntries(AXIS_KEYS.map((k) => [k, 5])));
  const paren = LABELS.map((l, i) => `${i + 1}) **${l}**: 6/10점`).join('\n');
  assert.deepEqual(parseAxes(paren), Object.fromEntries(AXIS_KEYS.map((k) => [k, 6])));
  const table = `잘했어요\n\n| 항목 | 점수 | 근거 |\n|---|---|---|\n${LABELS.map((l) => `| ${l} | 4점/10 | 근거 |`).join('\n')}`;
  assert.deepEqual(parseAxes(table), Object.fromEntries(AXIS_KEYS.map((k) => [k, 4])));
  assert.equal(parseAxes('| **선/형태** | **8/10** | 굵게 |').line, 8);
  assert.equal(parseAxes('| 그림체 재현도 | 선/형태 | 8/10 |').line, 8); // 그룹 제목 칸
  assert.deepEqual(parseAxes('| 아무 칸 | 선/형태 | 8/10 |'), {});
  assert.deepEqual(parseAxes('선/형태: 5/100'), {});
});

test('parseAxes: 이름은 정확히 맞아야 한다 ("비율 감각"·"명암·색 이해"가 "비율"·"명암"이 아니다)', () => {
  for (const t of ['비율 감각: 5/10', '| 비율 감각 | 5/10 |', '3. 비율 감각: 5/10']) {
    const a = parseAxes(t);
    assert.ok(!('ratio' in a), t);
    assert.equal(a.sense, 5, t);
  }
  const a = parseAxes('| 명암·색 이해 | 4/10 |\n1. 명암·색 이해: 4/10');
  assert.deepEqual(a, { tone: 4 });
});

test('parseAxes: 열 줄 뒤에 팁 여섯 줄이 붙어도(형식 충돌) 열 항목을 다 읽고 수준이 나온다', () => {
  const text = `잘했어요\n\n${LABELS.map((l) => `- ${l}: 6/10 — 근거`).join('\n')}\n\n${TIPS}\n- 추가 1\n- 추가 2\n- 추가 3\n- 추가 4`;
  assert.equal(Object.keys(parseAxes(text)).length, 10);
  assert.equal(judgeLevel(parseAxes(text)).level, '응용');
});

test('parseAxes: 20만 자 표·번호 입력도 바로 끝난다 (ReDoS 방지)', () => {
  const bad = ['| '.repeat(100_000), `${'1. '.repeat(60_000)}선/형태: 5/10`, `| 그림체 재현도${' '.repeat(200_000)}`, `선/형태${' |'.repeat(100_000)}`, ' '.repeat(200_000)];
  const t = performance.now();
  for (const b of bad) parseAxes(b);
  assert.ok(performance.now() - t < 500, `${Math.round(performance.now() - t)}ms`);
});

test('형식 충돌: 원칙은 요청의 형식을 우선하고, 진단·시험 요청은 팁을 막고 열 줄을 끝에 둔다', () => {
  assert.ok(COACH_PRINCIPLES.trimEnd().split('\n').at(-1).includes('그 요청의 형식을 따른다'));
  for (const p of [PROMPTS.diagnosis, PROMPTS.exam]) {
    const s = p({ sheet: '', memo: '', from: '기초', to: '숙련', method: 'side' });
    assert.ok(s.includes('기준: 0~3 기초, 4~5 숙련, 6~7 응용, 8~10 완성 수준.'));
    assert.ok(s.includes('팁(그림 실력 팁, Procreate 꿀팁)을 쓰지 마'));
    assert.ok(s.includes('열 줄 뒤에는 아무것도 덧붙이지 마'));
  }
});
