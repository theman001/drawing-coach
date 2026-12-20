# 🎨 드로잉 코치

**AI 코치와 함께하는 그림체 학습 정적 웹앱 (iPad + Procreate)**

좋아하는 그림체를 **수집 → 해부 → 연습(수준별 레슨) → 변주 → 자기화** 5단계로 뜯어보고, 따라 그리고, 내 것으로 만드는 연습장이에요.
Procreate에서 내보낸 그림을 iPad Safari로 바로 올리고, 내가 고른 AI(OpenAI GPT·Google Gemini·xAI Grok)에게 피드백을 받아요.
서버도 빌드도 없는 순수 정적 파일이라 Cloudflare Pages나 GitHub Pages에 그대로 올리면 끝이에요. 데이터는 전부 내 브라우저 안(IndexedDB)에만 저장돼요.

| iPad · 2단계 해부 | iPad · 프로젝트 목록 |
|---|---|
| <img src="docs/screenshots/ipad-step2.png" width="420" alt="iPad 2단계 해부 화면"> | <img src="docs/screenshots/ipad-projects.png" width="420" alt="iPad 프로젝트 목록"> |

| 모바일 · 다크 모드 | 모바일 · 5단계 변주 채점 | 데스크톱 · 설정 |
|---|---|---|
| <img src="docs/screenshots/mobile-dark-step2.png" width="220" alt="모바일 다크 모드"> | <img src="docs/screenshots/mobile-step5.png" width="220" alt="모바일 5단계"> | <img src="docs/screenshots/desktop-settings.png" width="360" alt="데스크톱 설정"> |

## 5단계 학습 흐름

| 단계 | 내가 하는 일 | AI 코치가 하는 일 | 완료 기준 |
|---|---|---|---|
| 📥 1. 수집 | 레퍼런스 업로드(여러 장, 끌어다 놓기), 학습 목표·그림체 설명(선택) | 쉬는 시간 ☕ | 레퍼런스 1장 이상 (자동) |
| 🔬 2. 해부 | 분석할 레퍼런스 고르기(최대 8장), 결과 검토, 스타일 시트 편집·저장 | 선/형태·비율·명암·색·질감·구도를 규칙 표로 분해 | 스타일 시트 저장 (자동) |
| ✍️ 3. 연습 | 내 수준의 레슨 고르기(기초 6·숙련 6·응용 6·완성 4), Procreate 설정 확인, 연습 그림(앱이 그린 연습지 또는 AI 그림) 보고 그려 올리기 | 체크 항목별 ○△× + 고칠 점 + 팁 + "다음에 고칠 것", 약점 미니 과제 | 레슨을 직접 완료 표시 (권장: 그 수준 레슨 완료) |
| 🎭 4. 변주 | 새 대상 입력 → 적용 규칙 → 결과 업로드 | 핵심 규칙 3개 + 흔한 실수 2개 / "점수: N/10" 채점 (평균·7점 이상 개수 표시) | 직접 완료 표시 (권장 7점 이상 3장) |
| 🌱 5. 자기화 | 2단계 시트를 불러와 내 스타일 시트 v1 작성, 새 그림 2~4장 | 내 시트 기준 일관성 체크 (흔들리는 항목 / 잘 지킨 항목 / 다음에 의식할 규칙) | 직접 완료 표시 |

코치는 **대신 그려 주지 않고**, 한 번에 **1~2개만** 짚고, 칭찬은 한 문장, 자신 없는 해부학 지적엔 "(확인 필요)"를 붙여요.
단계는 자유롭게 오갈 수 있고, 프로젝트를 열면 아직 안 끝난 첫 단계로 데려가요.

## 주요 기능
- **AI 연결 여러 개**: 플랫폼·이름·추론 모델·이미지 생성 모델·API 키·Base URL. 플랫폼을 고르면 그 플랫폼의 모델 목록이 열려요. 언제든 수정/삭제, 기본 연결 지정, 프로젝트마다 다른 연결 선택.
- **수준 진단·졸업 시험은 "어떻게 그렸나요?"(옆에 띄워 보고 / 트레이싱 / 보지 않고)를 고르고, 트레이싱이면 점수를 후하게 주지 않고 기록에 "트레이싱" 태그만 붙어요(합격은 그대로). **Procreate 기준 안내**: 피드백마다 **그림 실력 팁**(기본기 연습)과 **Procreate 꿀팁**(앱 기능)을 하나씩 따로 줘요. 코치는 학습자가 iPad + Procreate로 그린다고 알고, 기법을 설명할 때 Procreate에서 해 볼 방법을 곁들여요. 확실하지 않은 메뉴 위치는 지어내지 않아요.
- **수준별 레슨**: 3단계는 수준(기초·숙련·응용·완성)마다 레슨이 있어요. 레슨마다 목표·체크 항목·Procreate 설정(브러시·크기·불투명도·안정화, 출발점이에요)이 나오고, 선 긋기·기본 형태는 앱이 그린 연습지로(요금 없음), 나머지는 난이도를 단계로 맞춘 AI 연습 그림으로 연습해요. 건너뛰어도 되고 완료는 내가 눌러요. 졸업 시험은 그 수준의 종합 레슨을 마치고 점수가 기준에 닿으면 볼 수 있어요. (설계: docs/lesson-curriculum.md)
- **화면 모드**: 처음엔 기기의 시스템 설정을 따르고, 헤더 버튼으로 라이트 ↔ 다크를 바꿔요(고른 모드는 기억해요).
- **성장 기록**: 5단계에서 레퍼런스부터 내 레슨·변주·일관성 체크까지 그림과 코치 피드백을 한 문서로 보고, HTML 파일 하나로 내려받아요(그림이 안에 들어 있어 인터넷 없이 열려요). 그림 크기는 원본·균형(기본)·작게 중에서 골라요. 레퍼런스·AI 생성·내 그림은 영역이 나뉘어요. 수준을 잰 프로젝트는 "수준 흐름"(승급 이력, 처음 vs 지금 레이더, 종합 점수 추이)도 담겨요. 졸업 시험에 합격하면 **졸업 작품집**(합격작 + AI 원본 + 축별 점수 + 실력 상승 요약)도 따로 내려받을 수 있어요.
- **프로젝트당 대화 하나** (Gemini·OpenAI·xAI): 코치와의 대화를 그 플랫폼 서버가 기억해서 이전 피드백을 이어 봐요(대화와 보낸 그림이 Google은 유료 키 55일·무료 키 1일, OpenAI·xAI는 30일 저장되고 이 앱에서는 못 지워요). Procreate 안내는 첫 대화에 한 번만 보내요. 대화가 끊겨도 흐름이 이어지도록, 3단계부터는 매 요청에 **성장 요약**(시작·현재 수준, 승급, 진단·시험 점수 추이와 항목별 변화, 모작·변주 점수, 최근 "다음에 고칠 것")을 글로 같이 보내요(그림은 안 보내요). 보관 기간이 지났거나 모델·연결이 바뀌어 대화를 못 이으면, 이 기기에 저장된 최근 기록을 글로 요약해 새 대화에 같이 보내요("새 대화로 시작"은 처음부터).
- **연습 그림 만들기** (4단계·5단계): 약점이나 그릴 대상을 정하면 코치가 이미지 지시문을 쓰고, 연결의 **이미지 생성 모델**이 스타일 시트의 그림체로 따라 그릴 재료를 한 장 만들어요. 누를 때만 만들고(이미지 요금이 따로 들 수 있어요), "AI 생성"으로 표시돼요. 레퍼런스에는 섞이지 않아요.
- **연결 테스트**: 짧은 요청을 보내 성공 여부와 응답 시간 표시.
- **실시간 답장(스트리밍)**: 코치가 쓰는 중인 답장이 "✍️ 코치가 쓰는 중…" 카드에 바로바로 보여요. 3분 동안 아무 소식이 없을 때만 멈춰요.
- **AI 기록 정리**: 기록마다 🗑️ 삭제(그 기록에만 쓴 내 그림도 함께 정리, 레퍼런스는 그대로)와 🔁 다시 받기(같은 질문·같은 그림, 최신 스타일 시트로 새 기록).
- **친절한 오류 안내**: 키 오류(401/403), 모델명(404), 한도(429), 네트워크·CORS 실패, 3분 타임아웃. 실패하면 방금 올린 이미지는 저장하지 않아요.
- **이미지 처리**: 긴 변 1568px 이하 + JPEG(품질 0.9)로 줄여 저장, 투명 배경은 흰색으로. 썸네일을 누르면 크게 보기.
- **데이터 화면**: 저장 공간 사용량, 영구 저장 요청, JSON 백업 내보내기/불러오기, 2단계 확인 초기화 3종(전체 / API 연결만 / 프로젝트만).
- iPad 터치 친화 UI(44px 버튼, 16px 입력), 반응형, 다크 모드.

## 로컬에서 실행하기
ES 모듈을 쓰기 때문에 `index.html`을 더블클릭(`file://`)하면 **열리지 않아요.** 아무 정적 서버로 repo 폴더를 띄워 주세요.

```bash
# 셋 중 아무거나
npx serve .                  # → http://localhost:3000
python3 -m http.server 8000  # → http://localhost:8000  (Windows: python -m http.server 8000)
npm start                    # → http://127.0.0.1:4173  (Node만 있으면 됨, 의존성 설치 불필요)
```

## 배포하기
빌드 단계가 없어요. repo 루트를 그대로 올리면 돼요. (이 repo는 배포까지 해 두지 않았어요. 아래는 안내예요.)

**Cloudflare Pages (추천)**
1. Cloudflare 대시보드 → Workers & Pages → Create → Pages → *Connect to Git* → 이 repo 선택
2. Framework preset: **None**
3. Build command: **비워 두기**
4. Build output directory: **`/`** (루트)
5. Save and Deploy → `https://<프로젝트명>.pages.dev`

루트의 `_headers` 파일이 클릭재킹 방지(`frame-ancestors 'none'`), `nosniff` 같은 보안 헤더를 붙여 줘요.
Git 연결 없이 올리려면 `npx wrangler pages deploy . --project-name drawing-coach`도 돼요 (`node_modules`, `tests`도 올라가니 Git 연결 방식을 추천해요).

**GitHub Pages**: repo Settings → Pages → Source: *Deploy from a branch* → `main` / `/ (root)`.
(GitHub Pages는 `_headers`를 무시하지만, CSP는 `index.html` 메타 태그에 있어서 그대로 적용돼요.)

## 플랫폼별 API 키 발급처와 추천 모델
자체 이미지 생성 모델이 있는 세 플랫폼만 받아요. 모델 목록은 각 플랫폼 공식 모델 문서에서 **2026-12-15**에 확인한 값이고, 설정 화면에서 플랫폼을 고르면 그 플랫폼의 **추론 모델**(그림을 보고 분석·피드백)과 **이미지 생성 모델**을 각각 목록에서 골라요. 추론 모델은 모두 이미지 입력을 지원해요.

| 플랫폼 | 키 발급 | 추론 모델 (첫 번째가 기본값) | 이미지 생성 모델 (첫 번째가 기본값) | 메모 |
|---|---|---|---|---|
| OpenAI (GPT) | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) | `gpt-6.3-astra`, `gpt-6.2-sol`, `gpt-6.1-terra`, `gpt-6-luna`, `gpt-5.6-luna` | `gpt-image-2.6-sunburst`, `gpt-image-2.6-flare`, `gpt-image-2.5-sunburst`, `gpt-image-2.5-flare` | Base `https://api.openai.com/v1` |
| Google (Gemini) | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | `gemini-4-carbon`, `gemini-4-neon`, `gemini-4-hydrogen`, `gemini-3.8-flash`, `gemini-3.6-flash` | `gemini-nano-banana-3`, `gemini-3-pro-image` (Nano Banana Pro), `gemini-nano-banana-2.1`, `gemini-3.1-flash-image`, `gemini-3.1-flash-lite-image` | 키는 URL이 아니라 `x-goog-api-key` 헤더로 보내요 |
| xAI (Grok) | [console.x.ai](https://console.x.ai) | `grok-4.7`, `grok-4.6`, `grok-4.5`, `grok-4.3`, `grok-4.20-0309-reasoning` | `grok-imagine-image-2.0`, `grok-imagine-image` | Base `https://api.x.ai/v1` (코치 대화는 `/responses`) |

> 💡 플랫폼 콘솔에서 **사용량 한도(예산)를 걸어 둔 이 앱 전용 키**를 새로 만들어 쓰는 걸 강력 추천해요.

## 홈 화면에 추가 / 오프라인
- **iPad/iPhone Safari**: 공유 버튼 → **홈 화면에 추가**. 주소창 없이 앱처럼 열리고, Safari가 저장소를 더 잘 지켜 줘요. 데스크톱 Chrome/Edge는 주소창의 설치 아이콘.
- **홈 화면 앱은 Safari 탭과 저장 공간이 따로예요(iOS).** Safari에서 쓰던 데이터는 백업 → 홈 화면 앱에서 불러오기로 옮겨 주세요.
- 한 번 열어 둔 뒤에는 **인터넷이 끊겨도 앱 화면이 열려요** (서비스 워커 `sw.js`가 앱 파일을 캐시). AI 코칭은 인터넷이 필요해요.
- 온라인이면 늘 최신 파일을 받아요. 새 버전을 배포하면 다음에 앱을 열거나 새로고침할 때 반영돼요.
- 서비스 워커는 https와 `localhost`에서만 동작해요. `http://<LAN IP>`로 열면 오프라인 기능만 빠지고 나머지는 그대로예요.

## 데이터 보관과 백업 (꼭 읽어 주세요)
- 모든 데이터(프로젝트, 이미지, AI 기록, **API 키**)는 **이 브라우저의 IndexedDB에만** 있어요. 서버에는 아무것도 저장되지 않아요.
- 그래서 **브라우저 데이터 삭제, 시크릿 창, 다른 기기·다른 브라우저, 다른 주소(origin)**에서는 데이터가 보이지 않거나 사라져요.
- **iPad/iPhone Safari**는 홈 화면에 추가하지 않은 사이트의 저장소를 오래(약 7일) 안 쓰면 지울 수 있어요. 공유 버튼 → **홈 화면에 추가**해서 쓰고, 데이터 화면에서 **영구 저장 요청**을 눌러 주세요.
- **데이터 화면 → 백업 파일 내려받기**로 주기적으로 백업해요. 이미지가 data URL로 들어가서 파일이 커질 수 있어요(이미지 1장당 수백 KB).
- 백업에는 **API 키가 기본으로 빠져요.** "API 키도 포함하기"를 체크하면 들어가지만, 그 파일은 비밀번호처럼 관리해 주세요. 키 없이 불러온 연결은 설정에서 키를 다시 넣으면 돼요.
- 백업 불러오기는 지금 데이터를 **통째로 바꿔요** (합치지 않아요). 불러오기 전에 내용 요약을 보여 주고 한 번 더 물어봐요.
- API 키는 IndexedDB에 **암호화 없이** 저장돼요. 공용 PC에서는 쓰지 마세요.

## 보안 설계 요약
- AI 응답은 신뢰할 수 없는 입력으로 취급해요. 전부 이스케이프한 뒤 제목·굵게·목록·표·코드·인용만 태그로 되돌리는 **자체 마크다운 렌더러**를 쓰고, 링크와 이미지는 만들지 않아요.
- 사용자 입력도 전부 텍스트 노드로만 들어가요.
- CSP 메타 태그: `script-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `img-src 'self' blob: data:`, `connect-src`는 https와 이 기기의 http(`localhost`·`127.0.0.1`, 테스트용)만. 백업에 든 Base URL은 플랫폼 공식 주소가 아니면 공식 주소로 되돌려요. 인라인 스크립트·이벤트 핸들러 속성 없음.
- 외부 CDN·폰트·분석 도구·트래커 없음. `referrer`는 `no-referrer`.
- API 키는 콘솔·오류 메시지에 찍지 않고, 서버가 돌려준 오류 문구에 키가 섞여 있으면 `***`로 가려요.

## 개발

```bash
npm install                      # 테스트 도구(Playwright)만 설치돼요. 앱은 빌드 없이 동작해요.
npx playwright install chromium webkit
npm test                         # 단위 테스트(node --test) + e2e(Playwright: 데스크톱 Chromium + WebKit iPad Pro 11)
npm run smoke                    # 전체 흐름 + iPad/모바일/데스크톱 스크린샷 → screenshots/
npm run smoke -- --browser webkit  # 같은 흐름을 Safari 엔진(WebKit)으로 → screenshots/webkit-*.png
```

WebKit은 Safari 엔진이지만 실제 iPad는 아니에요. 사진·파일 앱 업로드, Split View, 메모리, 홈 화면은 [실제 iPad 점검표](docs/ipad-checklist.md)(10~15분)로 확인해요.

e2e 테스트가 검증하는 것:
1. 첫 접속 → 설정 이동 → 연결 등록·수정·기본 지정·삭제
2. 플랫폼별 요청 형식 (URL, 인증 헤더, 이미지 필드, 텍스트 전용일 때 문자열 content)
3. 프로젝트 생성 → 1~5단계 전체 → 기록 표시 → 목록 진행률
4. 401/404/429/네트워크 실패/3분 타임아웃 안내 + 업로드 롤백
5. XSS: AI 응답 속 `<img onerror>`, `<script>`, `javascript:` 링크가 실행되지 않음
6. 백업 내보내기 → 초기화 → 불러오기 왕복, 잘못된 백업 거절
7. 가짜 LLM 서버(`tests/fake-llm.mjs`)와 실제 CORS 왕복

```
index.html          앱 셸 (CSP)
css/style.css       스타일 (라이트/다크)
js/app.js           해시 라우터
js/steps.js         ★ 5단계 정의·레슨 22개, 수준·진단 항목, 프롬프트 (여기만 고치면 단계 문구가 바뀌어요)
js/chart.js         실력 그래프 (인라인 SVG 레이더 차트)
js/llm.js           AI 플랫폼 어댑터 callLLM()
js/markdown.js      안전한 마크다운 렌더러
js/db.js            IndexedDB
js/images.js        이미지 변환·라이트박스
js/backup.js        백업 생성·검증
js/views/           화면 (설정, 프로젝트 목록, 프로젝트, 데이터)
tests/              단위·e2e 테스트, 가짜 LLM 서버
```

이 repo에는 [Claude Code](https://claude.com/claude-code) 작업 환경도 들어 있어요: `CLAUDE.md`(규칙), `.claude/skills/`(플랫폼 추가·단계 수정·스모크 테스트 절차), `.claude/agents/security-reviewer.md`(보안 점검).

## 라이선스
[MIT](LICENSE)
