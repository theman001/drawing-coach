// 수준·점수 무결성: 합격선 = 다음 수준 구간 시작, 트레이싱 할인, 같은 그림은 한 번만 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AXES, courseScore, ELIGIBLE, examState, examVerdict, GRAD, judgeLevel, levelIndex, LEVEL_NAMES, perDrawing, scoreOf, TRACE_PENALTY, traceNote } from '../../js/steps.js';

const axes = (a, b) => ({ ...Object.fromEntries(Object.keys(AXES.repro.items).map((k) => [k, a])), ...Object.fromEntries(Object.keys(AXES.basic.items).map((k) => [k, b])) });

test('합격선은 다음 수준 구간의 시작 점수, 응시 기준은 따로', () => {
  for (const [from, line] of Object.entries(GRAD)) assert.equal(LEVEL_NAMES[levelIndex(line)], LEVEL_NAMES[LEVEL_NAMES.indexOf(from) + 1], from);
  assert.deepEqual(ELIGIBLE, { 기초: 6, 숙련: 7, 응용: 8 });
  assert.equal(TRACE_PENALTY, 2);
  const v = examVerdict(axes(4, 4), '기초'); // 열 항목 모두 4 → 숙련 시작점이니 합격
  assert.deepEqual([v.overall, v.line, v.pass], [4, 4, true]);
  assert.equal(judgeLevel(axes(4, 4)).level, '숙련');
  assert.equal(examVerdict(axes(6, 6), '숙련').pass, true);
  assert.equal(examVerdict(axes(8, 8), '응용').pass, true);
  assert.equal(examVerdict(axes(7.9, 7.9), '응용').pass, false);
});

test('트레이싱: 재현도 평균에서 2를 빼고(0 밑으로는 안 감) 종합·수준·합격을 계산한다', () => {
  const t = judgeLevel(axes(9, 5), 'trace');
  assert.deepEqual(t, { repro: 7, basic: 5, overall: 6.2, level: '응용' }); // 그냥이면 재현도 9, 종합 7.4
  assert.deepEqual(judgeLevel(axes(9, 5), 'side'), { repro: 9, basic: 5, overall: 7.4, level: '응용' });
  assert.equal(judgeLevel(axes(1, 5), 'trace').repro, 0);
  const ex = examVerdict(axes(9, 5), '응용', 'trace'); // 종합 6.2 < 8
  assert.deepEqual([ex.repro, ex.overall, ex.pass], [7, 6.2, false]);
  assert.equal(examVerdict(axes(9, 5), '숙련', 'trace').pass, true); // 6.2 ≥ 6, 두 축 모두 4 이상
  assert.equal(examVerdict(axes(5, 8), '기초', 'trace').reason, ''); // 재현도 3이어도 합격선-2(2) 이상
  assert.match(examVerdict(axes(3, 8), '기초', 'trace').reason, /재현도는 합격선 4점보다 2점 넘게/); // 재현도 1
  assert.equal(traceNote('trace'), '트레이싱이라 재현도 −2');
  assert.equal(traceNote('side'), '');
});

const copy = (id, score, at, imageIds, meta = {}) => ({ id, kind: 'copyFeedback', createdAt: at, imageIds, meta: { score, ...meta } });

test('코스 점수: 같은 그림을 세 번 채점해도 한 장, 가장 최근 채점만 쓴다', () => {
  const same = [copy('a', 9, 1, ['o', 'm']), copy('b', 6, 2, ['o', 'm']), copy('c', 8, 3, ['o', 'm'])];
  assert.deepEqual(courseScore(same), { n: 1, avg: 8 });
  const mixed = [...same, copy('d', 7, 4, ['o', 'm2']), { id: 'v', kind: 'varyScore', createdAt: 5, imageIds: ['m3'], meta: { score: 6 } }];
  assert.deepEqual(courseScore(mixed), { n: 3, avg: 7 });
  assert.deepEqual(courseScore([copy('x', 5, 1, ['o', 'm']), copy('y', undefined, 2, ['o', 'm'])]), { n: 1, avg: 5 }); // 마지막 다시 받기가 점수를 못 읽었으면 그 전 점수
  assert.equal(perDrawing([copy('p', 5, 1, []), copy('q', 5, 2, [])]).length, 2); // 그림이 없는 기록끼리는 묶지 않는다
  const lv = { level: { start: '기초', current: '기초', at: 0, history: [] } };
  assert.equal(examState(lv, same).eligible, false); // 한 그림 세 번으로는 응시 자격이 안 된다
});

test('코스 점수: 트레이싱한 모작은 점수에서 2를 뺀다', () => {
  const r = copy('t', 7, 1, ['o', 'm'], { method: 'trace' });
  assert.equal(scoreOf(r), 5);
  assert.equal(scoreOf(copy('t0', 1, 1, [], { method: 'trace' })), 0);
  assert.equal(scoreOf(copy('s', 7, 1, [], { method: 'side' })), 7);
  assert.deepEqual(courseScore([r, copy('u', 8, 2, ['o', 'm2']), copy('w', 8, 3, ['o', 'm3'])]), { n: 3, avg: 7 });
});
