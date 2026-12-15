<!-- 아래 섹션을 프로젝트 루트 CLAUDE.md에 합친다. 기존 내용은 지우지 않는다. -->

## 디자인 시스템 (리뉴얼 "블루 펜슬 작업대")

- 기준 문서: `docs/redesign/DESIGN_SPEC.md`, 시각 기준: `docs/redesign/screenshots/`, 값: `css/tokens.css`
- UI를 만들거나 고칠 때는 `drawing-coach-ui` 스킬을 먼저 읽는다.
- 색·크기·간격·모서리는 **토큰 변수만** 쓴다. HEX 값을 컴포넌트에 직접 쓰지 않는다.
- 포인트 색은 파랑(`--c-accent`) 하나. 형광펜 노랑(`--c-marker`)은 "다음에 고칠 것"과 "다음에 의식할 규칙"에만 쓴다.
- 이모지를 아이콘으로 쓰지 않는다. 인라인 stroke SVG만 쓴다.
- 글꼴은 자체 호스팅한 IBM Plex Sans KR / IBM Plex Mono만 쓴다. 외부 폰트 CDN 금지(CSP).
- 화면당 파란 주 버튼은 하나. 터치 대상 최소 44px, 주 버튼 48px.
- 단계 화면은 "작업 영역 | 코치 노트" 2단 + `flex-wrap`. sticky와 `100vh` 금지.
- 한국어 줄바꿈은 `word-break: keep-all`.
- UI 변경 후에는 1280 / 820 / 390 폭 스크린샷으로 확인한다.
