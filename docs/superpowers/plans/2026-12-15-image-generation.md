# 이미지 생성 연결 구현 계획

> 실행: 이 세션에서 직접 구현(executing-plans). 단계마다 체크박스로 진행을 표시한다.

**목표:** 4·5단계에서 버튼 한 번으로 스타일 시트에 맞춘 연습 그림 1장을 만든다 (추론 모델이 지시문 → 이미지 모델이 그림).
**구조:** `js/llm.js`에 `generateImage`(플랫폼별 이미지 어댑터), `js/steps.js`에 프롬프트, `js/views/project.js`의 `runAI`에 `draw` 옵션. 저장은 기존 `images`/`records` 그대로.
**스택:** 바닐라 JS ES 모듈, Node 내장 테스트, Playwright.
**설계:** `docs/superpowers/specs/2026-12-15-image-generation-design.md`

## 전역 제약
- 빌드·CDN·inline script/style 없음, `innerHTML`은 `md()`만. CSP 변경 없음.
- 키는 헤더로만, 오류는 `redact`. 모든 fetch `referrerPolicy: 'no-referrer'`, `credentials: 'omit'`.
- 문구·프롬프트는 `js/steps.js`에만. 커밋 전 `npm test` 통과. Conventional Commits + `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## 리뷰 포인트 (설계가 암시하지만 테스트가 놓치기 쉬운 것)
- 응답이 SVG·텍스트·빈 문자열인 경우 → 저장 안 함 (Task 1 단위 테스트)
- 이미지 모델이 비어 있는 옛 연결 → 호출 없이 안내 (Task 3 e2e)
- 이미지 호출 실패 시 기록·이미지가 남지 않음 (Task 3 e2e)
- 생성 그림이 1단계 레퍼런스/2단계 분석 선택지에 안 나옴 (Task 3 e2e)
- 백업 왕복 후에도 연습 그림이 살아남음 (Task 4)

### Task 1: `generateImage` 와 이미지 검증 — `js/llm.js`
**Interfaces — Produces:**
- `export async function generateImage(cfg, { prompt }, { timeoutMs } = {}) → Promise<Blob>` (cfg는 `callLLM`과 같고 `cfg.imageModel` 사용)
- `export function sniffImage(bytes: Uint8Array) → 'image/png'|'image/jpeg'|'image/webp'|null`
- `export function parseImage(format: 'openai'|'gemini', json) → string` (base64, 없으면 `''`)
- [ ] 단위 테스트 `tests/unit/image.test.mjs`: `parseImage` openai `data[0].b64_json`, gemini `inlineData`/`inline_data` 둘 다, 이미지 없음 → `''`; `sniffImage` PNG/JPEG/WebP 통과, `<svg` 텍스트·빈 입력 → `null`
- [ ] 실패 확인 → 구현: 요청은 설계 §4-3 표대로(OpenAI `{model,prompt,n:1,size:'1024x1024'}`, xAI는 `response_format:'b64_json'` 추가, Gemini `generationConfig.responseModalities`). `callLLM`의 fetch·타임아웃·`httpError`를 재사용하도록 공통 부분을 함수로 뽑는다(복제 금지). 이미지 모델 빈 값 → `LLMError(…, 'config')`; 응답 이미지 없음 → `'empty'`; base64 30MB 초과·`sniffImage`가 null → `LLMError`. 404 문구는 이미지 모델명.
- [ ] 단위 테스트 통과 → 커밋

### Task 2: 프롬프트 — `js/steps.js`
**Interfaces — Produces:** `IMAGE_BRIEF_RULES`(string), `buildImageBriefPrompt(project, n) → string`, `PROMPTS.practiceImage4({ feedback, assignment, focus })`, `PROMPTS.practiceImage5({ subject, rules })`, `KIND_LABEL.practiceImage = '연습 그림'`
- [ ] 단위 테스트(`tests/unit/pure.test.mjs`에 추가): 시스템 프롬프트에 스타일 시트·목표가 들어가고 `COACH_PRINCIPLES`의 "그림을 생성하거나"는 안 들어간다; 사용자 메시지에 집중 약점/대상/적용 규칙이 들어간다
- [ ] 구현 → 통과 → 커밋

### Task 3: 화면·저장 — `js/views/project.js`, `css/style.css`, 테스트 인프라
**Consumes:** Task 1·2. **Produces:** 4단계 "③ 연습 그림 만들기", 5단계 `🖼 소재 그림 만들기`, `runAI({ draw: true, … })`, 기록 카드의 `AI 생성` 배지·`다시 만들기`.
- [ ] `tests/fake-llm.mjs`: 이미지 경로 3종(OpenAI/xAI `/images/generations`, Gemini `:generateContent`의 이미지 모델) → 작은 PNG 반환. `tests/e2e/helpers.mjs`의 `mockLLM`도 이미지 URL 처리
- [ ] e2e `tests/e2e/practice-image.spec.mjs` (실패 확인 먼저): 4단계 버튼 → 호출 2번(채팅 → 이미지, 이미지 본문의 `model`이 연결의 이미지 모델) → `.record[data-kind=practiceImage]`에 `AI 생성` 배지와 `img`; 5단계 대상 비어 있으면 호출 없음; 삭제 시 `images`에서도 사라짐; 이미지 호출 500 → 기록 0개·이미지 0개·키 미노출; `imageModel` 빈 연결 → 호출 없음+안내; 1단계 레퍼런스 목록·2단계 선택지에 `gen` 이미지 없음
- [ ] `runAI`에 `draw` 옵션: 1) 지시문 `callLLM`(시스템 = `buildImageBriefPrompt`) 2) `generateImage` 3) `toJpeg` 후 `put('images', kind:'gen')` → `put('records', kind:'practiceImage', …)`. 기록 저장 실패 시 이미지 삭제. 상태 문구 2단계(구상 → 그림).
- [ ] 4·5단계 UI, `recordCard`(배지·안내·지시문 `<details>`+`md()`·`다시 만들기`는 `r.prompt`로 `retry`가 `draw`로 재실행), CSS 클래스(인라인 style 금지)
- [ ] `tests/e2e/providers.spec.mjs`: 플랫폼 3곳의 이미지 요청 형식(URL, 인증 헤더, 본문). `fake-server.spec.mjs`: 실제 CORS 왕복
- [ ] 전체 e2e 통과 → 커밋

### Task 4: 백업·스모크·문서·점검
- [ ] 단위: `practiceImage` 기록 + `gen` 이미지가 `parseBackup` 왕복에서 유지됨
- [ ] `smoke.mjs`: 4단계 연습 그림 만들기 추가, 스크린샷 확인
- [ ] 문서: README(기능·이미지 호출 안내), `docs/spec.md`(4·5단계·데이터 모델·`generateImage`), `add-llm-provider` 스킬(이미지 어댑터), `CLAUDE.md` 폴더 설명
- [ ] `npm test`, `npm run smoke`, `security-reviewer` 점검 → 지적 수정 → 커밋 (push는 승인 후)
