---
name: add-llm-provider
description: 드로잉 코치에 새 AI 플랫폼(LLM 제공자)을 추가하거나 기존 플랫폼의 모델 추천 목록·엔드포인트를 바꿀 때 쓰는 절차. PROVIDERS 등록 → 요청/응답 어댑터 → 연결 테스트 → 목 서버·e2e 테스트까지.
---

# 새 AI 플랫폼 추가하기

모든 플랫폼은 `js/llm.js`의 `callLLM(cfg, { system, text, images })` 하나로 호출된다.
화면 코드는 플랫폼을 모른다. **`js/llm.js`와 테스트만 고치면 된다.**

## 0. 먼저 확인
- 공식 문서에서 확인: 엔드포인트, 인증 헤더, 이미지 입력 형식, 응답에서 텍스트 위치, **브라우저 직접 호출(CORS) 허용 여부**.
  CORS를 막는 플랫폼은 이 앱(서버 없음)에서 못 쓴다. 그럴 땐 추가하지 말고 사용자에게 알린다.
- 추천 모델 ID는 공식 모델 목록 페이지에서 **현재 값**을 복사한다. 추측 금지. 확인한 날짜를 `PROVIDERS` 위 주석에 남긴다.
- OpenAI 호환(`/chat/completions`)이면 새 포맷이 필요 없다 → 2단계를 건너뛴다.

## 1. `PROVIDERS`에 등록 (`js/llm.js`)
```js
myprov: {
  label: '표시 이름',            // 설정 화면 select에 보임
  format: 'openai',             // 'openai' | 'gemini' | 새 포맷 키
  base: 'https://api.example.com/v1',   // 기본 Base URL (끝 슬래시 없이)
  models: ['model-a', 'model-b'],        // 추론 모델 select 목록. 첫 번째가 기본값. 이미지 입력이 되는 모델만
  imageModels: ['image-a', 'image-b'],   // 이미지 생성 모델 select 목록. 첫 번째가 기본값
},
```
- 이 앱은 그림을 보내 피드백을 받으므로 `models`에는 **이미지 입력을 지원하는 모델만** 넣는다 (이미지 못 읽는 모델 경고 기능은 없다).
- 모든 플랫폼은 API 키가 필수다.
- 백업 불러오기는 `PROVIDERS`에 없는 플랫폼의 연결을 빼고 불러오므로 키 이름(`myprov`)은 나중에 바꾸지 않는다.
- 플랫폼을 없앨 때: 저장된 그 플랫폼 연결은 설정 화면에 "이제 지원하지 않는 플랫폼"으로 남고 삭제만 된다.

## 2. (새 포맷일 때만) `BUILD`와 `PARSE` 추가
- `BUILD[format]({ base, cfg, system, text, imgs })` → `{ url, headers, body }`
  - `imgs`는 `[{ mime, data(base64) }]`. **이미지가 없으면 텍스트만 보내는 가장 단순한 형태**로 보낸다 (텍스트 전용 모델 호환).
  - 키는 헤더로만. URL 쿼리스트링에 키를 넣지 않는다 (로그·리퍼러로 샌다).
- `PARSE[format](json)` → 문자열. 옵셔널 체이닝으로 방어하고, 못 찾으면 `''`를 돌려준다 (그러면 "빈 답장" 안내가 뜬다).
- 오류 번역은 `httpError`가 공통 처리한다. 플랫폼이 특이한 코드로 키 오류를 주면(예: Gemini는 400 + "API key not valid") 거기에 조건을 더한다.
- `console.log(cfg)` 같은 디버그 출력은 남기지 않는다. 키가 찍힌다.

## 2-1. (새 포맷일 때만) 스트리밍 추가
화면은 `callLLM(…, { onDelta })`로 항상 스트리밍을 요청한다 (연결 테스트만 비스트리밍).
- 공식 문서에서 스트리밍 요청법(본문 `stream: true`인지, URL이 바뀌는지)과 SSE 이벤트 모양을 확인한다.
- `BUILD[format]`이 받는 `stream` 플래그로 요청을 바꾼다 (예: Gemini는 `:streamGenerateContent?alt=sse`).
- `DELTA[format](json)` → 그 `data:` 한 줄에 실린 **새 텍스트 조각**(누적 아님). 생각(thinking) 파트·메타 이벤트는 `''`.
- SSE 분해는 공통 `parseSSE`가 한다. 그 플랫폼이 SSE가 아닌 형식(NDJSON 등)이면 새 파서를 만들지 말고 먼저 사용자와 상의한다.
- 스트림 안 오류가 `{ error: { … } }` 모양이 아니면 `readSSE`의 오류 감지에 조건을 더하고, 종류→HTTP 상태는 `STREAM_STATUS`에 넣는다.
- 테스트: `tests/fake-llm.mjs`의 `sseEvents(format, text)`에 그 형식을 추가하면 가짜 서버(시간차 조각)와 `mockLLM`(한 번에)이 함께 쓴다.
  `tests/unit/stream.test.mjs`의 플랫폼 반복문과 `tests/e2e/stream.spec.mjs`의 "플랫폼별 스트리밍 요청 형식"에 한 줄씩 추가한다.

## 2-2. (새 포맷일 때만) 이미지 생성 어댑터
`generateImage(cfg, { prompt })`(4·5단계 연습 그림)는 `IMAGE_BUILD[format]`과 `parseImage(format, json)`을 쓴다.
- 공식 문서에서 이미지 생성 엔드포인트, 요청 본문, **응답에서 base64가 있는 위치**를 확인한다. URL로만 주는 플랫폼은 `b64_json` 같은 base64 옵션을 켠다 (URL이면 다른 호스트를 또 불러야 해서 CSP·CORS 문제가 생긴다).
- 브라우저 직접 호출(CORS) 허용을 프리플라이트로 확인한다: `curl -i -X OPTIONS <이미지 URL> -H "Origin: https://x.pages.dev" -H "Access-Control-Request-Method: POST" -H "Access-Control-Request-Headers: authorization,content-type"`.
- 응답 이미지는 `sniffImage`(매직 바이트)가 PNG/JPEG/WebP로 확인한 것만 받는다. 서버가 말하는 MIME은 믿지 않는다.
- 테스트: `tests/unit/image.test.mjs`(파서·요청 형식), `tests/fake-llm.mjs`(이미지 경로), `tests/e2e/practice-image.spec.mjs`의 플랫폼별 케이스에 한 줄씩.
- OpenAI 호환 이미지 경로(`/images/generations`)면 `format: 'openai'`만으로 되고, `xai`처럼 응답 형식 옵션이 필요하면 `IMAGE_BUILD.openai`의 `cfg.provider` 분기를 넓힌다.

## 3. 설정 화면 안내 (선택)
- 플랫폼 특유의 주의사항이 있으면 `js/views/settings.js`에 `h('p', { class: 'hint' }, …)` 힌트 문단을 추가하고 `applyProvider`에서 그 플랫폼일 때만 보이게 한다.
- README의 "플랫폼별 키 발급처" 표에 한 줄 추가 (추론 모델·이미지 생성 모델 칸 모두).

## 4. 테스트
1. `tests/fake-llm.mjs`: 새 포맷이면 경로 분기를 추가해 그 플랫폼 응답 모양을 흉내 낸다 (`cannedReply(prompt)` 재사용).
2. `tests/e2e/helpers.mjs`: `LLM_HOSTS` 정규식에 새 호스트 추가, 새 포맷이면 `shape()`/`promptOf()`/`systemOf()`에 분기 추가.
3. `tests/e2e/providers.spec.mjs`의 `CASES`에 한 줄 추가: 기대 URL, 인증 헤더 검사, 포맷.
   `tests/e2e/settings.spec.mjs`의 플랫폼 select 목록 기대값도 고친다.
4. 새 포맷이면 "이미지 필드 형식" 테스트에 그 플랫폼을 넣어 이미지 필드 모양을 검증한다.
5. `tests/e2e/fake-server.spec.mjs`에 `[provider, baseUrl]`을 추가해 실제 CORS 왕복을 확인한다.
6. 실행:
   ```bash
   npx playwright test tests/e2e/providers.spec.mjs tests/e2e/fake-server.spec.mjs
   npm test
   ```

## 5. 실제 키로 수동 확인 (가능하면)
`npm start` → 설정에서 연결 추가 → "연결 테스트" → 2단계 해부로 이미지 요청까지 한 번. 응답 시간이 표시되고 기록이 남으면 끝.
