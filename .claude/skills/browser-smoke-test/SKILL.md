---
name: browser-smoke-test
description: 드로잉 코치를 실제 브라우저(Playwright Chromium, `--browser webkit`이면 Safari 엔진)와 가짜 LLM 서버로 끝까지 돌려 보고, iPad·모바일·데스크톱(라이트/다크) 스크린샷으로 레이아웃을 확인하는 절차. UI나 CSS를 바꾼 뒤, 또는 커밋·배포 전에 쓴다.
---

# 브라우저 스모크 테스트

## 한 줄 실행
```bash
npm run smoke          # = node .claude/skills/browser-smoke-test/smoke.mjs
```
옵션: `--out <폴더>` (기본 `screenshots/`, git 무시됨), `--headed` (브라우저 창 보이기),
`--browser webkit` (Safari 엔진 + 터치·모바일 뷰포트 에뮬레이션, 파일 이름 앞에 `webkit-`. 먼저 `npx playwright install webkit`).
WebKit 스크린샷은 같은 이름의 Chromium 스크린샷과 나란히 비교한다 (글자 잘림, 가로 넘침, 스테퍼, 표, 다크 모드, `:has()` 체크 표시).

## 스크립트가 하는 일 (`smoke.mjs`)
1. 정적 서버(`scripts/serve.mjs`, 4183)와 **가짜 LLM 서버**(`tests/fake-llm.mjs`, 4184)를 띄운다.
   가짜 서버는 OpenAI·Anthropic·Gemini 응답 형식을 흉내 내고 CORS 프리플라이트에 실제로 응답한다.
2. 흐름: 첫 접속 → 설정+환영 카드 → 로컬 LLM 연결 등록(가짜 서버) → 연결 테스트 →
   프로젝트 생성 → 레퍼런스 4장 업로드 → 2단계 해부 → 스타일 시트로 사용 → 3단계 모작 피드백 →
   5단계 적용 규칙·채점 → 토스트가 저절로 사라지는지 확인.
3. 화면 6개(settings, projects, step1, step2, step5, data)를 뷰포트별로 전체 페이지 캡처:
   - `ipad-1024x1366`, `ipad-820x1180`, `mobile-390x844`, `desktop-1440x900` (라이트)
   - `ipad-1024x1366`, `mobile-390x844` (다크)
4. 각 화면에서 **가로 넘침**(`scrollWidth > innerWidth`)을 검사한다.
5. 콘솔 에러·페이지 에러·가로 넘침·실패한 단계가 하나라도 있으면 목록을 찍고 **종료 코드 1**.

## 결과 확인 (사람 또는 Claude)
스크립트 통과만으로 끝내지 말고 스크린샷을 직접 연다. 특히:
- `mobile-390x844-*-step2.png`: 스테퍼 글자가 잘리지 않는지, 표가 가로 스크롤 안에 들어가는지
- `ipad-820x1180-*-projects.png`: 카드 표지가 16:10으로 잘려 보이는지
- `ipad-1024x1366-dark-*.png`: 다크 모드 대비(배지, 상태 문구, 입력창)
- 토스트가 화면을 가리지 않는지 (최대 3개, 3.5초 뒤 사라짐)

Claude는 `Read` 도구로 PNG를 열어 볼 수 있다.

## README 스크린샷 갱신
```bash
npm run smoke
cp screenshots/ipad-1024x1366-light-step2.png docs/screenshots/ipad-step2.png
cp screenshots/ipad-820x1180-light-projects.png docs/screenshots/ipad-projects.png
cp screenshots/mobile-390x844-dark-step2.png docs/screenshots/mobile-dark-step2.png
cp screenshots/mobile-390x844-light-step5.png docs/screenshots/mobile-step5.png
cp screenshots/desktop-1440x900-light-settings.png docs/screenshots/desktop-settings.png
```

## 실패했을 때
- 포트 충돌(4183/4184): 다른 프로세스를 확인하거나 `SMOKE_PORT=4283 npm run smoke`처럼 바꾼다 (가짜 LLM은 +1).
- `browserType.launch: Executable doesn't exist`: `npx playwright install chromium` (WebKit이면 `webkit`).
- WebKit에서 `Refused to apply a stylesheet …` 콘솔 오류는 `page.screenshot`이 넣는 스타일을 CSP가 막는 것이라 스크린샷 중에만 무시한다. 그 밖에 나오면 앱 문제다.
- 특정 단계 실패: `--headed`로 다시 돌려 화면을 보거나, 같은 흐름의 e2e(`npx playwright test tests/e2e/flow.spec.mjs --trace on`)로 트레이스를 남긴다.
- 프롬프트 문구를 바꾼 뒤 엉뚱한 답이 오면 `tests/fake-llm.mjs`의 `cannedReply` 정규식을 맞춘다.
