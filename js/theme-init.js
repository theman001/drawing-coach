// 화면 모드: 버튼으로 고른 값(light | dark)이 있으면 첫 그림 전에 html[data-theme]로 건다. 없으면 시스템 설정이 정한 모드로 연다.
// 모듈이 아닌 일반 스크립트로 head에서 바로 돌아야 깜빡임이 없다. 버튼과 저장은 js/app.js.
try {
  const t = localStorage.getItem('drawing-coach-theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
} catch { /* 저장소를 못 읽으면 시스템 설정 */ }
