---
name: edit-learning-step
description: 드로잉 코치 6단계(수집·해부·모작·드릴·변주·자기화)의 안내문, 완료 기준, 권장 수치, 코치 원칙, AI 프롬프트를 고칠 때 쓰는 절차와 주의점. js/steps.js 수정 전에 읽는다.
---

# 학습 단계 수정하기

단계 정의와 프롬프트는 전부 **`js/steps.js` 한 파일**에 있다. 화면(`js/views/project.js`)은 여기 값을 읽기만 한다.

## 어디를 고치나
| 바꾸고 싶은 것 | 위치 |
|---|---|
| 모든 단계 공통 코치 원칙 | `COACH_PRINCIPLES` |
| 단계 제목·한 줄 설명·목표·할 일·완료 기준 문구 | `STEPS[n]`의 `title` `short` `goal` `todo` `criteria` (권장 수치 막대는 `meter`) |
| 단계에서 AI가 맡는 역할(시스템 프롬프트에 들어감) | `STEPS[n].role` |
| 완료 표시 옆 권장 수치 문구 | `STEPS[n].recommend(stats)` (`stats`: `copyCount`, `drillAssignCount`, `drillCheckCount`, `highScores`) |
| 어떤 기준 시트를 시스템 프롬프트에 넣을지 | `STEPS[n].sheet` (`'styleSheet'` 또는 `'mySheet'`) |
| AI에게 보내는 사용자 메시지 | `PROMPTS.<kind>` |
| 4단계 드릴이 참고하는 "피드백" 종류 | `FEEDBACK_KINDS` |
| 기록 카드의 배지 이름 | `KIND_LABEL` |
| 5단계 점수 파싱 | `parseScore` |

## 주의점 (깨지기 쉬운 계약)
1. **`PROMPTS.varyScore`의 마지막 줄 형식("점수: N/10")과 `parseScore` 정규식은 한 쌍이다.** 하나를 바꾸면 다른 하나도 바꾸고 `tests/unit/pure.test.mjs`의 parseScore 테스트를 갱신한다.
2. **`PROMPTS.copyFeedback`의 "다음에 고칠 것:" 줄**은 4단계 드릴이 반복 약점을 찾는 재료다. 빼지 않는다.
3. **`PROMPTS.ownCheck`의 세 제목**(흔들리는 항목 / 잘 지킨 항목 / 다음에 의식할 규칙)은 e2e(`flow.spec.mjs`)가 검사한다.
4. `kind` 키 이름(`dissect`, `copyFeedback`, …)은 IndexedDB 기록과 백업 파일에 저장된다. **이름을 바꾸면 기존 사용자 기록과 연결이 끊긴다.** 문구만 바꾸고 키는 그대로 둔다.
5. `STEPS[n].key`는 `js/views/project.js`의 `WORK[key]` 작업 영역과 짝이다. 키를 바꾸면 거기도 바꾼다.
6. 1·2단계는 `auto: true`로 데이터에서 완료가 계산된다(레퍼런스 ≥ 1, 스타일 시트 저장). 자동 판정 규칙 자체는 `project.js`의 `auto` 객체에 있다.
7. 코치 원칙의 "링크·이미지·HTML 금지"는 지우지 않는다. 렌더러가 어차피 막지만, 모델이 표/목록으로 답하도록 유도하는 역할을 한다.
8. 프롬프트에 사용자 입력(메모, 그릴 대상)을 끼울 때는 `memoLine()`처럼 비어 있으면 줄 자체를 빼서 빈 "메모:" 줄이 생기지 않게 한다.
9. **수준(`LEVELS`)**: 이름 4개(기초·숙련·응용·완성)는 승인된 값이라 바꾸기 전에 상의한다. `LEVELS[].issues`(지적 개수)·`rules`·`step`(copy/drill/vary/own 초점)과 `levelBrief`가 3~6단계 시스템 프롬프트와 코치 노트에 들어간다. `PROMPTS.copyFeedback`·`varyScore`는 `level`을 받아 지적 개수를 바꾼다. 피드백은 강점 → 약점 진단(원인: 규칙 미적용/스킬 부족) → 처방 순서를 지킨다.
10. **피드백 프롬프트의 팁 둘**(`TIPS_ASK`, `TIP_LABELS`: 그림 실력 팁 + Procreate 꿀팁)은 모작 피드백·일치도 채점·과제 결과 확인·일관성 체크에 들어간다. 팁은 점수 줄·"다음에 고칠 것" 줄보다 앞에 둔다. 일관성 체크의 팁 제목은 `project.js`의 `TONES`(/팁/ → 파랑)와 짝이라 바꾸면 색 상자가 풀린다. 진단·졸업 시험 채점은 열 항목 줄이 끝이라 팁을 넣지 않는다.
11. **성장 요약**(`growthBrief`)은 3~6단계 시스템 프롬프트에 records를 줄 때만 들어간다(2단계 제외). AI 글("다음에 고칠 것")만 소독해서 넣고 숫자는 `axes`에서 다시 계산한다. 항목을 더하면 줄 수를 늘리기보다 기존 줄에 합쳐 짧게 유지한다(요청마다 나가는 글이다).
12. 시스템 프롬프트 조립은 `buildSystemPrompt(project, n)`. 3~5단계 = 스타일 시트, 6단계 = 내 시트. 바꾸면 단위 테스트 "system prompt carries the right reference sheet"를 갱신한다.

## 톤
- UI 문구: 한국어 해요체, 친근하고 유쾌하게. 이모지는 쓰지 않는다 (아이콘은 `js/icons.js`).
- 프롬프트: 반말 지시형("~해 줘")으로 짧고 구체적으로. 출력 형식(표 머리, 제목, 마지막 줄)을 명시한다.

## 확인
```bash
npm run test:unit                              # parseScore, 시스템 프롬프트
npx playwright test tests/e2e/flow.spec.mjs    # 1~6단계 전체 흐름
npm run smoke                                  # 화면에서 문구가 넘치지 않는지 (iPad/모바일 스크린샷)
```
가짜 LLM(`tests/fake-llm.mjs`의 `cannedReply`)은 프롬프트의 특정 문구(예: "분해해 줘", "모작이야", "채점해 줘")로 답을 고른다.
프롬프트 문구를 바꿨는데 e2e가 엉뚱한 답을 받는다면 `cannedReply`의 정규식도 맞춰 준다.
