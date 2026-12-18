import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callLLM, SESSION_TURNS } from '../../js/llm.js';
import { buildSystemPrompt } from '../../js/steps.js';

// 진단·시험 독립 채점, 긴 대화 정리, 문맥 초과 복구 (트랙 C)
const json = (j, status = 200) => new Response(JSON.stringify(j), { status, headers: { 'content-type': 'application/json' } });
const msg = (id, text) => ({ id, status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text }] }] });
const oai = () => ({ provider: 'openai', model: 'gpt-6-luna', apiKey: 'sk-SECRET-123456789' });
const tooLong = () => json({ error: { message: 'Input too long for sk-SECRET-123456789', type: 'invalid_request_error', code: 'context_length_exceeded' } }, 400);
async function withFetch(responses, run) {
  const real = globalThis.fetch;
  const sent = [];
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return responses.shift(); };
  try { return { sent, result: await run() }; } finally { globalThis.fetch = real; }
}
const sess = (extra = {}) => ({ previousId: 'resp_OLD', preamble: '[안내]', history: '<이전기록>', onId: () => {}, ...extra });

test('SESSION_TURNS 초안 값은 15', () => assert.equal(SESSION_TURNS, 15));

test('채점용 시스템 프롬프트: 수준 지침·성장 기록·수준별 초점·Procreate 안내 없이, 목표·그림체·시트·단계 역할은 그대로', () => {
  const p = { goal: '목표G', styleDesc: '그림체D', styleSheet: '시트S', mySheet: '내시트M', level: { start: '기초', current: '숙련', diagnosed: true } };
  const recs = [{ id: 'c', kind: 'copyFeedback', createdAt: 1, meta: { score: 6 }, text: '다음에 고칠 것: 선' }];
  for (const n of [2, 3, 4, 5, 6]) {
    const s = buildSystemPrompt(p, n, { records: recs, scoring: true });
    for (const no of ['## 학습자 수준', '## 이 학습자의 성장 기록', '이 수준에서 이번 단계의 초점', '## 학습자의 도구']) assert.ok(!s.includes(no), `${n}: ${no}`);
    for (const yes of ['목표G', '그림체D', '## 이번 단계:']) assert.ok(s.includes(yes), `${n}: ${yes}`);
    assert.ok(s.includes(n === 6 ? '내시트M' : n === 2 ? '' : '시트S'));
  }
  assert.ok(buildSystemPrompt(p, 4, { records: recs }).includes('## 이 학습자의 성장 기록')); // 채점이 아니면 그대로
});

test('OpenAI: 이어 가던 대화가 길어서 넘치면(context_length_exceeded) 안내문·기록과 함께 새 대화로 한 번 다시 보내고 onReset(code context)', async () => {
  const resets = [];
  const ids = [];
  const { sent, result } = await withFetch([tooLong(), json(msg('resp_NEW', '새 답'))], () =>
    callLLM(oai(), { system: 'SYS', text: '질문' }, { session: sess({ onReset: (e) => resets.push(e.code), onId: (i) => ids.push(i) }) }));
  assert.equal(result, '새 답');
  assert.equal(sent[0].previous_response_id, 'resp_OLD');
  assert.ok(!('previous_response_id' in sent[1]));
  assert.equal(sent[1].input, '[안내]\n\n<이전기록>\n\n질문');
  assert.deepEqual(resets, ['context']);
  assert.deepEqual(ids, ['resp_NEW']);
});

test('새 대화도 넘치면 전용 안내(키는 가림), onReset·id 저장 없음. 첫 턴이 넘쳐도 같은 안내', async () => {
  const check = (e) => e.code === 'context' && e.message.includes('한 번에 읽을 수 있는 양을 넘었어요') && !e.message.includes('sk-SECRET-123456789') && !/모델이 이미지를 지원하는지/.test(e.message);
  const { sent } = await withFetch([tooLong(), tooLong()], () =>
    assert.rejects(callLLM(oai(), { text: 'q' }, { session: sess({ onReset: () => assert.fail('알리면 안 돼요'), onId: () => assert.fail('id 없음') }) }), check));
  assert.equal(sent.length, 2);
  const first = await withFetch([tooLong()], () => assert.rejects(callLLM(oai(), { text: 'q' }, { session: sess({ previousId: '' }) }), check));
  assert.equal(first.sent.length, 1);
});
