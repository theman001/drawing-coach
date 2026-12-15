// Dev-only: draws the PWA icons on a canvas in the installed Playwright Chromium and saves PNGs.
//   node scripts/make-icons.mjs   → icons/*.png (commit the results; the app never runs this)
// Shapes only, no emoji/text: headless Linux often has no emoji font.
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const OUT = new URL('../icons/', import.meta.url);
const ICONS = [
  // [file, size, kind] any = rounded square, apple/maskable = full bleed (iOS/Android apply their own mask)
  ['icon-192.png', 192, 'any'],
  ['icon-512.png', 512, 'any'],
  ['icon-maskable-512.png', 512, 'maskable'],
  ['apple-touch-icon.png', 180, 'apple'],
];

/** Runs in the browser. 100×100 design units, scaled to `size`. */
function draw({ size, kind }) {
  const c = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const x = c.getContext('2d');
  const BG = '#e0603a', INK = '#2a2522';
  x.scale(size / 100, size / 100);

  x.fillStyle = BG;
  x.beginPath();
  if (kind === 'any') x.roundRect(0, 0, 100, 100, 22);
  else x.rect(0, 0, 100, 100);
  x.fill();

  // maskable: keep everything inside the 80% safe circle
  if (kind === 'maskable') { x.translate(50, 50); x.scale(0.78, 0.78); x.translate(-50, -50); }
  x.lineJoin = 'round';
  x.lineCap = 'round';

  // palette: cream blob, thumb hole and side notch punched in background colour
  x.save();
  x.translate(48, 46);
  x.rotate(-0.25);
  x.fillStyle = '#fbf7f2';
  x.strokeStyle = INK;
  x.lineWidth = 2.6;
  const blob = new Path2D();
  blob.ellipse(0, 0, 34, 27, 0, 0, Math.PI * 2);
  x.fill(blob); x.stroke(blob);
  const notch = new Path2D();
  notch.arc(-31, 15, 10, 0, Math.PI * 2);
  x.fillStyle = BG;
  x.fill(notch);
  x.save(); x.clip(blob); x.stroke(notch); x.restore(); // notch edge only inside the blob
  x.beginPath(); x.arc(-12, 12, 5.5, 0, Math.PI * 2); x.fill(); x.stroke();
  for (const [px, py, col] of [[-16, -9, '#c23b3b'], [-2, -15, '#f3c060'], [14, -13, '#3f8fd8'], [24, -2, '#2f8a57']]) {
    x.fillStyle = col;
    x.beginPath(); x.arc(px, py, 5.6, 0, Math.PI * 2); x.fill(); x.stroke();
  }
  x.restore();

  // pencil: tip at origin pointing along -x, eraser end at +x
  x.save();
  x.translate(51, 58);
  x.rotate(Math.PI / 4);
  x.strokeStyle = INK;
  x.lineWidth = 2.4;
  const W = 5.5;
  const part = (fill, pts) => {
    x.fillStyle = fill;
    x.beginPath();
    pts.forEach(([px, py], i) => (i ? x.lineTo(px, py) : x.moveTo(px, py)));
    x.closePath(); x.fill(); x.stroke();
  };
  part('#f6d3a8', [[0, 0], [11, -W], [11, W]]); // sharpened wood
  part(INK, [[0, 0], [4, -W * 4 / 11], [4, W * 4 / 11]]); // graphite
  part('#ffcf4d', [[11, -W], [30, -W], [30, W], [11, W]]); // body
  part('#b9b0a7', [[30, -W], [35, -W], [35, W], [30, W]]); // ferrule
  x.fillStyle = '#f29b9b'; // eraser
  x.beginPath(); x.roundRect(35, -W, 6, W * 2, [0, 3, 3, 0]); x.fill(); x.stroke();
  x.beginPath(); x.moveTo(11, 0); x.lineTo(30, 0); x.lineWidth = 1.4; x.stroke(); // body stripe
  x.restore();

  return c.toDataURL('image/png');
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await mkdir(OUT, { recursive: true });
  for (const [file, size, kind] of ICONS) {
    const url = await page.evaluate(draw, { size, kind });
    await writeFile(new URL(file, OUT), Buffer.from(url.split(',')[1], 'base64'));
    console.log(`icons/${file} (${size}×${size}, ${kind})`);
  }
} finally {
  await browser.close();
}
