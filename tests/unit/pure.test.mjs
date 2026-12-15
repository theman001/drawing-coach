// Pure-logic checks that run in plain Node: node --test "tests/unit/*.test.mjs"
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBackup } from '../../js/backup.js';
import { renderMarkdown } from '../../js/markdown.js';
import { buildSystemPrompt, parseScore } from '../../js/steps.js';

test('markdown: everything is escaped, only whitelisted tags come back', () => {
  const html = renderMarkdown('<script>alert(1)</script>\n<img src=x onerror=alert(1)>\n[a](javascript:alert(1)) "q" \'s\'');
  assert.ok(!/<script|<img|<a\b|onerror=/.test(html.replace(/&lt;[^]*?&gt;/g, '')));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('&quot;q&quot; &#39;s&#39;'));
});

test('markdown: headings, bold, lists, table, code, quote', () => {
  const html = renderMarkdown('# 제목\n**굵게** `a<b`\n\n- 하나\n  - 둘\n1. 첫째\n\n| a | b |\n|---|:-:|\n| 1 | **2** |\n\n> 인용\n\n```\n<x>\n```');
  assert.ok(html.includes('<h3>제목</h3>'));
  assert.ok(html.includes('<strong>굵게</strong> <code>a&lt;b</code>'));
  assert.ok(html.includes('<ul><li>하나<ul><li>둘</li></ul></li></ul>'));
  assert.ok(html.includes('<ol><li>첫째</li></ol>'));
  assert.ok(html.includes('<th>a</th><th>b</th>') && html.includes('<td><strong>2</strong></td>'));
  assert.ok(html.includes('<blockquote><p>인용</p></blockquote>'));
  assert.ok(html.includes('<pre><code>&lt;x&gt;</code></pre>'));
});

test('markdown: a lone table-ish line or stray NUL never hangs or breaks', () => {
  assert.equal(renderMarkdown('a | b'), '<p>a | b</p>');
  assert.equal(renderMarkdown('\u00000\u0000 x'), '<p>0 x</p>');
});

test('parseScore takes the last "점수: N/10", clamps, else null', () => {
  assert.equal(parseScore('좋아요\n점수: 8/10'), 8);
  assert.equal(parseScore('**점수: 7 / 10**'), 7);
  assert.equal(parseScore('점수：6.5/10'), 6.5);
  assert.equal(parseScore('점수: 3/10 … 다시 보니 점수: 9/10'), 9);
  assert.equal(parseScore('점수: 12/10'), 10);
  assert.equal(parseScore('잘했어요'), null);
});

test('system prompt carries the right reference sheet per step', () => {
  const p = { goal: 'G', styleDesc: 'D', styleSheet: 'STYLE', mySheet: 'MINE' };
  const s2 = buildSystemPrompt(p, 2);
  const s4 = buildSystemPrompt(p, 4);
  const s6 = buildSystemPrompt(p, 6);
  assert.ok(s2.includes('대신 그려 주지 않는다') && s2.includes('G') && s2.includes('D'));
  assert.ok(!s2.includes('STYLE'));
  assert.ok(s4.includes('STYLE') && !s4.includes('MINE'));
  assert.ok(s6.includes('MINE') && !s6.includes('STYLE'));
});

test('parseBackup validates and whitelists', () => {
  const ok = parseBackup(JSON.stringify({
    app: 'drawing-coach', version: 1, connections: [
      { id: 'c1', provider: 'openai', name: 'n', model: 'm', imageModel: 'im', apiKey: '', baseUrl: 'https://x', evil: 1 },
      // platforms this app doesn't have → left out
      { id: 'c2', provider: 'anthropic' }, { id: 'c3', provider: 'toString' }, { id: 'c4', provider: ['openai'] },
    ],
    projects: [{ id: 'p1', name: 'P', done: { 1: true, 2: 'yes' }, __proto__x: 1, connectionId: 'c1' }, { id: 'p2', connectionId: 'c2' }],
    images: [{ id: 'i1', projectId: 'p1', step: 1, kind: 'ref', dataUrl: 'data:image/png;base64,iVBORw0KGgo=' }],
    records: [
      { id: 'r1', projectId: 'p1', step: 5, kind: 'varyScore', text: 't', prompt: 'P'.repeat(300_000), imageIds: ['i1', 5], meta: { score: 8, x: 'drop' } },
      { id: 'r2', projectId: 'p1', step: 2, kind: 'dissect', text: 't', prompt: { evil: 1 } },
    ],
    meta: [{ key: 'defaultConnectionId', value: 'c1' }, { key: 'other', value: 'x' }],
  }));
  assert.equal(ok.connections[0].evil, undefined);
  assert.equal(ok.connections[0].imageModel, 'im');
  assert.deepEqual(ok.connections.map((c) => c.id), ['c1']);
  assert.equal(ok.dropped, 3);
  assert.deepEqual(ok.projects.map((p) => p.connectionId), ['c1', null]); // pointed at a left-out connection
  const gone = parseBackup(JSON.stringify({ app: 'drawing-coach', version: 1, connections: [{ id: 'c2', provider: 'anthropic' }], projects: [], images: [], records: [], meta: [{ key: 'defaultConnectionId', value: 'c2' }] }));
  assert.deepEqual(gone.meta, []);
  assert.deepEqual(ok.projects[0].done, { 1: true, 2: false, 3: false, 4: false, 5: false, 6: false });
  assert.equal(ok.images[0].blob.type, 'image/png');
  assert.deepEqual(ok.records[0].imageIds, ['i1']);
  assert.deepEqual(ok.records[0].meta, { score: 8 });
  assert.equal(ok.records[0].prompt.length, 200_000); // string, capped
  assert.equal(ok.records[1].prompt, ''); // non-string → empty (no "다시 받기")
  assert.deepEqual(ok.meta, [{ key: 'defaultConnectionId', value: 'c1' }]);

  const bad = (patch) => () => parseBackup(JSON.stringify({ app: 'drawing-coach', version: 1, connections: [], projects: [{ id: 'p1' }], images: [], records: [], ...patch }));
  assert.throws(bad({ images: [{ id: 'i1', projectId: 'p1', step: 1, dataUrl: 'https://evil/x.png' }] }), /data:image/);
  assert.throws(bad({ images: [{ id: 'i1', projectId: 'nope', step: 1, dataUrl: 'data:image/png;base64,AA==' }] }), /없는 프로젝트/);
  assert.throws(bad({ projects: [{ id: '../x' }] }), /id/);
  assert.throws(() => parseBackup('{'), /JSON/);
});
