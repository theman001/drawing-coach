# 드로잉 코치 (Drawing Coach)

AI 코치와 함께 좋아하는 그림체를 5단계(수집 → 해부 → 연습(수준별 레슨) → 변주 → 자기화)로 익히는 **정적 웹앱**. 저장 단계 번호는 1~6 그대로이고(표시 번호 3·4·5 = 저장 3·5·6, 저장 4 드릴은 숨김) `STEPS[].no`가 화면에 보이는 번호다.
주 사용 환경은 iPad Safari(Procreate에서 내보낸 그림 업로드)와 데스크톱 Chrome. UI 문구는 한국어, 친근하고 유쾌한 톤.

## 기술 제약 (어기지 말 것)
- **빌드 없음.** 바닐라 JS ES 모듈 + HTML + CSS만. 번들러, 트랜스파일러, 프레임워크 금지.
- **외부 CDN·분석 도구·트래커 금지.** 모든 파일은 이 repo 안에서 서빙된다. 글꼴은 `fonts/`에 자체 호스팅한 IBM Plex Sans KR·IBM Plex Mono만 쓴다 (OFL 라이선스 파일 동봉, 서비스 워커 미리 캐시에는 `fonts/fonts.css`만 넣고 woff2는 쓸 때 캐시된다).
- 서버 코드 없음. Cloudflare Pages / GitHub Pages에 repo 루트를 그대로 올리면 동작해야 한다.
- 데이터는 전부 **IndexedDB**(`js/db.js`). localStorage에 큰 데이터를 넣지 않는다. 이미지는 Blob으로 저장.
- `package.json`의 devDependencies는 테스트 도구(Playwright)만. 앱 런타임은 npm 패키지를 쓰지 않는다.
- ES 모듈이라 `file://`로는 안 열린다. 항상 로컬 서버로 확인한다.

## 폴더 구조
```
index.html            앱 셸 (CSP 메타, 내비, 라이트박스 dialog, 토스트 영역)
manifest.webmanifest  PWA 매니페스트 (홈 화면에 추가: 이름, standalone, 아이콘)
sw.js                 서비스 워커: 앱 셸 미리 캐시, 같은 출처 GET만 network-first (다른 출처·POST는 안 건드림)
icons/                PWA·apple-touch 아이콘 PNG (scripts/make-icons.mjs로 생성해 커밋)
css/tokens.css        디자인 토큰 (색·글꼴·간격·모서리, 라이트 + prefers-color-scheme 다크). 컴포넌트는 이 변수만 쓴다
css/style.css         전체 스타일 (헤더, 버튼, 카드, 스테퍼, 코치 노트, 모달 …, 터치 44px, 반응형)
fonts/                IBM Plex 자체 호스팅 (fonts.css + files/*.woff2 + 라이선스, 다시 만드는 법은 fonts/README.md)
js/app.js             해시 라우터: #/settings #/projects #/project/:id/:step #/data
js/icons.js           인라인 stroke SVG 아이콘 icon(name) (이모지 대신. createElementNS로 만든다)
js/theme-init.js      화면 모드(light/dark) 저장값을 첫 그림 전에 html[data-theme]로 거는 일반 스크립트 (버튼은 app.js)
js/ui.js              h() DOM 헬퍼, toast, filePicker(드래그 앤 드롭), uid
js/db.js              IndexedDB: connections / projects / images / records / meta
js/llm.js             PROVIDERS(OpenAI·Gemini·xAI, 플랫폼마다 추론/이미지 생성 모델 목록) + callLLM(cfg, {system, text, images}, {onDelta, session}) + generateImage(cfg, {prompt}) + 오류 번역. Gemini(Interactions)·OpenAI·xAI(Responses) 연결은 코치 호출을 프로젝트마다 서버 대화 하나에 이어 간다(canSession, docs/spec.md 0.6.2)
js/sheets.js          앱이 canvas로 그리는 연습지 5종 (선·형태·격자·명암·구도), PNG Blob
js/steps.js           ★ 단계 정의, 수준별 레슨 22개(LESSONS),  코치 원칙, 시스템/사용자 프롬프트, 점수 파서, 수준(LEVELS)·진단 축(AXES) (한 파일에 모음)
js/chart.js           실력 그래프: 인라인 SVG 레이더 차트 (라이브러리 없음, 색은 .ch-* 클래스의 토큰)
js/markdown.js        AI 응답용 안전 마크다운 렌더러 (innerHTML은 여기서만)
js/images.js          JPEG 변환(긴 변 1568px, 품질 0.9, 흰 배경), object URL 캐시, 라이트박스
js/backup.js          JSON 백업 생성/검증
js/views/*.js         settings, projects, project(6단계 화면), level("내 실력" 카드), data, report(성장 기록 화면 + 졸업 작품집 화면, 둘 다 HTML 한 파일 다운로드)
docs/redesign/       리뉴얼 디자인 시스템 기준 문서·목업·스크린샷 (목업은 참고용: 인라인 스타일·외부 폰트라 그대로 복사 금지)
scripts/serve.mjs     개발·테스트용 정적 서버 (node만 있으면 됨)
scripts/make-icons.mjs 개발용: Playwright Chromium canvas로 아이콘 PNG를 그린다 (도형만, 이모지 금지)
tests/unit/           Node 내장 테스트 (마크다운, 점수 파서, 백업 검증, 시스템 프롬프트)
tests/e2e/            Playwright 스펙 (Chromium 데스크톱 + WebKit iPad)
tests/fake-llm.mjs    OpenAI(xAI 포함)/Gemini 형식을 흉내 내는 가짜 LLM 서버 (CORS 포함, `/xai/…` 경로는 xAI 방식 오류)
_headers              Cloudflare Pages 보안 헤더 (frame-ancestors 등 메타로 못 거는 것)
```

## 코딩 규칙
- DOM은 `h(tag, props, ...children)`로 만든다. 텍스트는 항상 텍스트 노드로 들어간다.
- 이벤트는 `addEventListener` 또는 `h()`의 `onclick` 같은 props로만 건다. HTML 문자열 속 `on*=` 금지.
- 인라인 `<script>`, 인라인 `style=""` 속성 금지 (CSP가 막는다). 스타일은 클래스로.
- 단계 문구·완료 기준·프롬프트는 `js/steps.js`에서만 고친다 (스킬 `edit-learning-step` 참고).
- 새 AI 플랫폼은 `js/llm.js`의 `PROVIDERS`/`BUILD`/`PARSE`에 추가한다 (스킬 `add-llm-provider` 참고).
- 화면이 데이터를 바꾸면 `ctx.refresh()`로 다시 그린다. 상태 관리 라이브러리를 만들지 않는다.
- 필요 없는 추상화·설정·파일을 만들지 않는다. 짧고 지루한 코드가 좋다.
- 앱 셸 파일을 추가·이름 변경하면 `sw.js`의 캐시 목록(`SHELL`)과 버전(`VERSION`)을 같이 바꾼다.

## 보안 규칙
- **AI 응답은 신뢰할 수 없는 입력.** 원문을 `innerHTML`에 넣지 않는다. `js/markdown.js`의 `md()`만 쓴다.
  이 렌더러는 전부 이스케이프한 뒤 제목·굵게·목록·표·코드·인용·hr만 태그로 되돌린다. **링크와 이미지는 만들지 않는다.**
- **스트리밍 중인 부분 응답도 똑같이 `md()`로만** 그린다 (임시 카드 포함). 실패한 부분 응답은 저장하지 않는다.
- 사용자 입력(프로젝트 이름, 메모, 연결 이름 등)도 전부 텍스트 노드로만 넣는다.
- `innerHTML`/`outerHTML`/`insertAdjacentHTML`/`document.write`는 `js/markdown.js`의 `md()` 한 곳 외에는 쓰지 않는다.
- CSP(`index.html` 메타): `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:;
  connect-src 'self' https: http://localhost:* http://127.0.0.1:*; object-src 'none'; base-uri 'none'; form-action 'none'`. `unsafe-inline`/`unsafe-eval` 추가 금지.
  `connect-src`의 루프백 http는 테스트용 가짜 LLM 서버(`http://127.0.0.1:4174`, 앱과 포트가 달라 `'self'`가 못 덮는다)용이다.
  다른 http 호스트는 막는다 (키가 평문으로 나가지 않게). 설정의 Base URL 검사(`okBaseUrl`)도 같은 기준이다.
- 백업의 Base URL은 플랫폼 공식 주소와 출처가 같을 때만 살리고, 아니면 공식 주소로 되돌린다 (남이 준 백업이 키를 엉뚱한 서버로 보내게 하지 못하게).
- `<meta name="referrer" content="no-referrer">` + 모든 fetch에 `referrerPolicy: 'no-referrer'`, `credentials: 'omit'`.
- **API 키를 `console.*`, 에러 메시지, 토스트, 백업(기본값)에 남기지 않는다.** 서버가 돌려준 오류 문구에서도 키는 `***`로 가린다(`redact`).
- 키는 IndexedDB에 평문 저장된다는 사실을 설정 화면에서 알린다 (공용 PC 금지, 사용량 한도 건 전용 키 권장).
- 백업 불러오기는 신뢰 경계다. `parseBackup`이 필드를 화이트리스트로 골라내고, 이미지는 `data:image/(png|jpeg|webp|gif);base64`만 받는다 (SVG 금지).
- 보안에 닿는 변경 후에는 `security-reviewer` 에이전트로 점검한다.

## 테스트
```bash
npm install                     # Playwright 설치 (처음 한 번)
npx playwright install chromium webkit # 브라우저 (처음 한 번)
npm test                        # 단위(node --test) + e2e(Playwright: chromium + webkit-ipad)
npm run test:unit               # 빠른 순수 로직 테스트
npx playwright test tests/e2e/flow.spec.mjs   # 특정 스펙만
npm run smoke                   # 전체 흐름 + iPad/모바일/데스크톱 스크린샷 → screenshots/
npm start                       # http://127.0.0.1:4173 로 앱 실행
```
- e2e는 `page.route`로 LLM 엔드포인트를 가로채 요청 형식(URL, 헤더, 이미지 필드)을 검증하고,
  `fake-server.spec.mjs`는 `tests/fake-llm.mjs`(4174 포트)로 실제 CORS 왕복을 검증한다.
- 대화상자(confirm/prompt)는 클릭 **전에** `page.once('dialog', …)`로 처리한다. `waitForEvent('dialog')` 후 늦게 dismiss하면 간헐적으로 멈춘다.
- 포트: e2e는 `APP_PORT`(기본 4173)·`FAKE_LLM_PORT`(4174), 스모크는 `SMOKE_PORT`(4183, 가짜 LLM은 +1). 여러 체크아웃을 동시에 돌릴 땐 서로 다르게 준다.
- 서비스 워커는 e2e에서 기본 차단(`serviceWorkers: 'block'`, WebKit에선 SW가 제어하는 페이지에 page.route 목이 안 걸림). SW는 `pwa.spec.mjs`만 켜서 검증한다.
- 토스트는 여러 개가 동시에 뜰 수 있으니 `page.locator('.toast', { hasText })`로 찾는다.
- WebKit(`webkit-ipad` 프로젝트, iPad Pro 11)은 Playwright 기본 컨텍스트가 Safari 비공개 탭처럼 IndexedDB에 Blob을 못 넣어서,
  `helpers.mjs`의 `test`가 영구 프로필로 바꿔 준다. 스펙은 `test`/`expect`를 `./helpers.mjs`에서 가져온다. 실제 iPad 확인은 `docs/ipad-checklist.md`.
  이 픽스처는 컨텍스트 옵션을 직접 넘기므로, `use`에 컨텍스트 옵션(예: `serviceWorkers`)을 추가하면 `launchPersistentContext` 인자에도 추가한다.
- 스트리밍 중간 상태(부분 응답, 임시 카드)를 관찰하는 테스트는 가짜 서버의 `/slow/` 경로(Base URL `…/slow/v1`)를 쓴다. 기본 속도로는 WebKit에서 첫 화면 갱신 전에 답장이 끝날 수 있다.

## 커밋 규칙
- Conventional Commits: `feat:`, `fix:`, `test:`, `docs:`, `chore:`, `refactor:`, `style:`. 제목은 영어 또는 한국어, 50자 안팎.
- 본문은 한국어 허용. "무엇을"보다 "왜"를 쓴다.
- 커밋 전에 `npm test`가 통과해야 한다.

## 디자인 시스템 (리뉴얼 "블루 펜슬 작업대")
- 기준 문서: `docs/redesign/DESIGN_SPEC.md`, 시각 기준: `docs/redesign/screenshots/`, 값: `css/tokens.css`. 목업은 기능을 하나하나 대조해 만든 것이 아니라 테마·UI/UX 기준이다 (실제 기능이 우선).
- UI를 만들거나 고칠 때는 `drawing-coach-ui` 스킬을 먼저 읽는다.
- 색·크기·간격·모서리는 **토큰 변수만** 쓴다. HEX 값을 컴포넌트에 직접 쓰지 않는다 (이미지 위 반투명 검정 제외).
- 포인트 색은 파랑(`--c-accent`) 하나. 형광펜 노랑(`--c-marker`)은 "다음에 고칠 것"과 "다음에 의식할 규칙"에만 쓴다.
- 이모지를 아이콘이나 문구 장식으로 쓰지 않는다. `js/icons.js`의 인라인 stroke SVG만 쓴다 (`\p{Extended_Pictographic}`로 `js/`를 검사).
- 화면당 파란 주 버튼은 하나가 원칙. 터치 대상 최소 44px, 주 버튼 48px.
- 단계 화면은 "작업 영역 | 위젯(AI 상태 + 코치 노트 + 내 실력)" 2단 + `flex-wrap`. 위젯(`.step-aside`)만 넓은 화면(961px~)에서 `position: sticky`로 스크롤을 따라오고(화면보다 길면 안에서 스크롤, 높이는 `100dvh`), 좁은 화면에선 아래로 내려가며 AI 상태(`.ai-widget`)만 일하는 동안 맨 위에 붙는다. 그 밖의 sticky와 `100vh`는 금지.
- 한국어 줄바꿈은 `word-break: keep-all`.
- UI 변경 후에는 1280 / 820 / 390 폭 스크린샷(라이트·다크)으로 확인한다 (`npm run smoke`).
- 새 데이터 필드 없이 화면에서 계산하는 것: "다음에 고칠 것"은 코치 답장의 `다음에 고칠 것: …` 줄을 정규식으로 읽는다(화면은 `nextFix`, 프롬프트로 다시 보낼 때는 끝 세 줄만 좁게 읽는 `lastFixOf`), "재도전할 과제"는 과제 결과 확인 답장 끝 줄(`parseRetry`), "회차 N"은 `level.history` 길이 + 1(`roundLabel`), `#N` 번호는 만든 순서.
- 늘어난 저장 필드: 아래 넷에 더해 레슨 개편으로 `project.lessons`(레슨 id → status·tries·at·plan{subject,rule,task,brush}), 레슨 기록 `kind: 'lesson'`의 `meta.lessonId·attempt·checks`, 연습지 기록의 `meta.sheet`가 있다(모두 `parseBackup`이 화이트리스트로 받는다. plan 글은 `cleanText`로 다시 거른다). 기존 넷: `meta.lastBackupAt`(백업 경고용), 모작 피드백 기록의 `meta.method`(그린 방식, 트레이싱 할인에 쓴다), `project.session.turns`(대화 정리용, 세션은 백업에 넣지 않는다), 졸업 시험·시험 그림 기록의 `meta.part`(`'vary'`면 2부 변주, 없으면 1부 따라 그리기).
