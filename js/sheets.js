// 앱이 직접 그리는 연습지(SVG 대신 canvas로 그려 PNG Blob으로 내보낸다). AI 이미지가 아니라 난이도(D0)가 늘 같다.
// 색은 디자인 토큰이 아니라 인쇄물처럼 고정한 회색 계열이다 (이미지는 흰 바탕 JPEG로 저장된다). 도형과 짧은 글자만 쓴다.
const W = 1200;
const H = 1600;
const GUIDE = '#C3C8D2'; // 따라 그을 연한 밑그림
const LINE = '#8A91A0'; // 틀·눈금
const INK = '#4A5060'; // 라벨

export const SHEETS = { lines: '선 연습지', shapes: '형태 가이드', grid: '격자 가이드', value: '명암 스케일', layout: '구도 가이드' };

const path = (c, fn) => { c.beginPath(); fn(c); c.stroke(); };
const label = (c, text, x, y) => { c.fillStyle = INK; c.font = '28px "IBM Plex Sans KR", sans-serif'; c.fillText(text, x, y); };
const dashed = (c, on = true) => c.setLineDash(on ? [14, 10] : []);

function lines(c) {
  c.strokeStyle = GUIDE; c.lineWidth = 3; dashed(c);
  label(c, '① 평행선: 위에서 아래로 한 번에 쭉 그어요', 60, 80);
  for (let i = 0; i < 8; i++) path(c, () => { c.moveTo(80 + i * 140, 110); c.lineTo(80 + i * 140, 400); });
  label(c, '② 격자: 가로 먼저, 세로 다음에', 60, 470);
  for (let i = 0; i <= 6; i++) { path(c, () => { c.moveTo(80, 500 + i * 50); c.lineTo(380, 500 + i * 50); }); path(c, () => { c.moveTo(80 + i * 50, 500); c.lineTo(80 + i * 50, 800); }); }
  label(c, '③ 물결선: 끊지 말고 이어서', 460, 470);
  for (let r = 0; r < 4; r++) path(c, () => { for (let x = 0; x <= 660; x += 6) { const y = 540 + r * 80 + Math.sin(x / 40) * 24; x ? c.lineTo(480 + x, y) : c.moveTo(480, y); } });
  label(c, '④ 원: 팔로 크게 돌려서 한 번에', 60, 900);
  for (let i = 0; i < 4; i++) path(c, () => c.arc(190 + i * 280, 1080, 110, 0, Math.PI * 2));
  for (let i = 0; i < 4; i++) path(c, () => c.arc(190 + i * 280, 1360, 70, 0, Math.PI * 2));
}

function shapes(c) {
  c.strokeStyle = GUIDE; c.lineWidth = 3; dashed(c);
  label(c, '① 원·사각·삼각: 먼저 따라 그리고, 옆에 직접 한 번 더', 60, 80);
  path(c, () => c.arc(240, 280, 130, 0, Math.PI * 2));
  path(c, () => c.rect(470, 150, 260, 260));
  path(c, () => { c.moveTo(960, 150); c.lineTo(1090, 410); c.lineTo(830, 410); c.closePath(); });
  label(c, '② 상자·원통·구: 같은 방향의 모서리는 평행하게', 60, 560);
  path(c, () => { c.rect(100, 700, 220, 220); c.moveTo(100, 700); c.lineTo(170, 640); c.lineTo(390, 640); c.lineTo(320, 700); c.moveTo(390, 640); c.lineTo(390, 860); c.lineTo(320, 920); });
  path(c, () => { c.ellipse(640, 700, 110, 40, 0, 0, Math.PI * 2); c.moveTo(530, 700); c.lineTo(530, 920); c.moveTo(750, 700); c.lineTo(750, 920); c.moveTo(750, 920); c.ellipse(640, 920, 110, 40, 0, 0, Math.PI); });
  path(c, () => { c.arc(960, 820, 130, 0, Math.PI * 2); c.moveTo(830, 820); c.ellipse(960, 820, 130, 40, 0, 0, Math.PI); });
  label(c, '③ 빈 칸: 위 형태를 보지 않고 그려 봐요', 60, 1080);
  c.strokeStyle = LINE; dashed(c, false); c.lineWidth = 2;
  for (let i = 0; i < 3; i++) path(c, () => c.rect(80 + i * 370, 1120, 330, 380));
}

function grid(c) {
  c.strokeStyle = LINE; c.lineWidth = 2; dashed(c);
  label(c, '3×3 격자', 60, 80);
  for (let i = 0; i <= 3; i++) { path(c, () => { c.moveTo(80, 120 + i * 180); c.lineTo(620, 120 + i * 180); }); path(c, () => { c.moveTo(80 + i * 180, 120); c.lineTo(80 + i * 180, 660); }); }
  label(c, '4×4 격자', 660, 80);
  for (let i = 0; i <= 4; i++) { path(c, () => { c.moveTo(660, 120 + i * 120); c.lineTo(1140, 120 + i * 120); }); path(c, () => { c.moveTo(660 + i * 120, 120); c.lineTo(660 + i * 120, 600); }); }
  label(c, '그림 위에 겹쳐 두고 칸마다 위치와 길이를 비교해요', 60, 760);
  c.strokeStyle = GUIDE; dashed(c, false); c.lineWidth = 3;
  path(c, () => { c.rect(80, 820, 1040, 700); c.moveTo(600, 820); c.lineTo(600, 1520); c.moveTo(80, 1170); c.lineTo(1120, 1170); });
}

function value(c) {
  c.lineWidth = 3; dashed(c, false);
  label(c, '① 5단계 막대: 가장 밝은 곳(1)부터 가장 어두운 곳(5)까지', 60, 80);
  for (let i = 0; i < 5; i++) {
    const g = 240 - i * 48;
    c.fillStyle = `rgb(${g},${g},${g})`; c.fillRect(80 + i * 200, 120, 180, 160);
    c.strokeStyle = LINE; c.strokeRect(80 + i * 200, 120, 180, 160);
    label(c, String(i + 1), 160 + i * 200, 330);
    c.strokeStyle = GUIDE; dashed(c); c.strokeRect(80 + i * 200, 360, 180, 160); dashed(c, false);
  }
  label(c, '아래 빈 칸에 직접 칠해서 같은 5단계를 만들어 봐요', 60, 580);
  label(c, '② 구: 빛이 위 왼쪽에서 온다고 정하고 5단계로 칠해요', 60, 700);
  c.strokeStyle = GUIDE; dashed(c);
  path(c, () => c.arc(340, 1050, 260, 0, Math.PI * 2));
  c.fillStyle = INK; c.beginPath(); c.arc(130, 800, 14, 0, Math.PI * 2); c.fill();
  label(c, '← 빛', 160, 810);
  path(c, () => c.ellipse(860, 1230, 180, 40, 0, 0, Math.PI * 2));
  path(c, () => c.arc(860, 1050, 160, 0, Math.PI * 2));
}

function layout(c) {
  c.lineWidth = 3;
  label(c, '3분할 격자 위에 주인공의 자리를 정해 보세요. 교차점에 두면 안정감이 생겨요.', 60, 80);
  for (let i = 0; i < 3; i++) {
    const x = 80, y = 130 + i * 480, w = 1040, h = 420;
    c.strokeStyle = LINE; dashed(c, false); c.strokeRect(x, y, w, h);
    c.strokeStyle = GUIDE; dashed(c);
    for (let k = 1; k < 3; k++) { path(c, () => { c.moveTo(x + (w * k) / 3, y); c.lineTo(x + (w * k) / 3, y + h); }); path(c, () => { c.moveTo(x, y + (h * k) / 3); c.lineTo(x + w, y + (h * k) / 3); }); }
    c.fillStyle = LINE;
    for (const a of [1, 2]) for (const b of [1, 2]) { c.beginPath(); c.arc(x + (w * a) / 3, y + (h * b) / 3, 9, 0, Math.PI * 2); c.fill(); }
    label(c, `썸네일 ${i + 1}`, x + 16, y + 40);
  }
}

const DRAW = { lines, shapes, grid, value, layout };

/** 연습지 하나를 PNG Blob으로 그린다 (흰 바탕, 1200×1600). 모르는 이름이면 오류. */
export function drawSheet(name) {
  if (!Object.hasOwn(DRAW, name)) return Promise.reject(new Error('알 수 없는 연습지예요.'));
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const c = canvas.getContext('2d');
  c.fillStyle = '#FFFFFF'; c.fillRect(0, 0, W, H);
  c.lineCap = 'round'; c.lineJoin = 'round';
  DRAW[name](c);
  return new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('연습지를 그리지 못했어요.'))), 'image/png'));
}
