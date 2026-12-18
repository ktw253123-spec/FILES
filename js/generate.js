// 문제 정의(spec) 생성. 한 문제에서 한 축만 바꾸고, 두 쪽 모두 괜찮은 범위 안에서 고른다.
// spec.a는 항상 축의 lo 방향, spec.b는 hi 방향이다. 화면의 좌우는 spec.left가 정한다.
import { rng, hashSeed, round } from './rng.js';
import { axesOf } from './axes.js';

// 실제로 쓰이는 보정 스타일. 문제의 바탕이 되고, 여기서 한 축만 움직인다.
export const LOOKS = {
  natural: {},
  warmFilm: { temperature: 0.3, fade: 0.05, saturation: -0.12, contrast: -0.05, grain: 0.025 },
  coolClean: { temperature: -0.25, contrast: 0.08, saturation: -0.05 },
  softMatte: { fade: 0.08, contrast: -0.15, saturation: -0.2, exposure: 0.15 },
  vivid: { contrast: 0.15, saturation: 0.12 },
  moody: { exposure: -0.2, contrast: 0.12, saturation: -0.15, vignette: 0.2 },
  cinematic: { split: 0.08, contrast: 0.1, saturation: -0.08 },
};

// 연속값 축: 중심값 c를 정하고 c±d로 두 장을 만든다.
const TONE_SPREAD = {
  temperature: { min: -0.75, max: 0.75, d: [0.22, 0.32] },
  contrast: { min: -0.25, max: 0.35, d: [0.09, 0.14] },
  saturation: { min: -0.45, max: 0.3, d: [0.12, 0.17] },
  exposure: { min: -0.4, max: 0.4, d: [0.13, 0.18] },
};
// 있음/없음 축: 두 값을 직접 정한다.
const TONE_PAIR = {
  fade: { lo: [0, 0.015], hi: [0.07, 0.11] },
  split: { lo: [0, 0.02], hi: [0.1, 0.15] },
  grain: { lo: [0, 0.006], hi: [0.04, 0.06] },
  vignette: { lo: [0, 0.05], hi: [0.28, 0.38] },
};

function genTone(r, axis) {
  const lookName = r.pick(Object.keys(LOOKS));
  const base = { ...LOOKS[lookName] };
  const a = { ...base };
  const b = { ...base };
  if (TONE_SPREAD[axis]) {
    const s = TONE_SPREAD[axis];
    const d = r.range(...s.d);
    const cur = base[axis] ?? 0;
    const c = Math.min(s.max - d, Math.max(s.min + d, cur + r.range(-0.05, 0.05)));
    a[axis] = round(c - d);
    b[axis] = round(c + d);
  } else {
    const s = TONE_PAIR[axis];
    a[axis] = round(r.range(...s.lo));
    b[axis] = round(r.range(...s.hi));
  }
  return { look: lookName, a: { tone: a }, b: { tone: b } };
}

// ── 크롭 ── 좌표는 원본 대비 비율(0~1)
function maxRect(imgRatio, outRatio, zoom = 1) {
  let w, h;
  if (outRatio < imgRatio) { h = 1; w = outRatio / imgRatio; } else { w = 1; h = imgRatio / outRatio; }
  return { w: w / zoom, h: h / zoom };
}
const centered = (s) => ({ x: (1 - s.w) / 2, y: (1 - s.h) / 2, w: s.w, h: s.h });
const RATIOS = { '4:5': 4 / 5, '1:1': 1, '3:2': 3 / 2, '16:9': 16 / 9, '2:3': 2 / 3 };
const roundRect = (q) => ({ x: round(q.x, 4), y: round(q.y, 4), w: round(q.w, 4), h: round(q.h, 4) });

function genCrop(r, axis, photo) {
  const imgRatio = photo.w / photo.h;
  const tone = { ...LOOKS[r.pick(['natural', 'natural', 'warmFilm', 'coolClean', 'softMatte'])] };
  let a, b, ra, rb;
  if (axis === 'aspect') {
    const pairs = imgRatio >= 1
      ? [['4:5', '3:2'], ['1:1', '16:9'], ['4:5', '1:1'], ['3:2', '16:9']]
      : [['2:3', '1:1'], ['4:5', '1:1'], ['2:3', '4:5'], ['4:5', '3:2']];
    [ra, rb] = r.pick(pairs);
    a = centered(maxRect(imgRatio, RATIOS[ra], 1.04));
    b = centered(maxRect(imgRatio, RATIOS[rb], 1.04));
  } else {
    ra = rb = r.pick(imgRatio >= 1 ? ['4:5', '1:1', '3:2'] : ['4:5', '2:3', '1:1']);
    const out = RATIOS[ra];
    if (axis === 'tightness') {
      a = centered(maxRect(imgRatio, out, r.range(1.0, 1.08)));
      b = centered(maxRect(imgRatio, out, r.range(1.38, 1.55)));
    } else if (axis === 'horizontal') {
      const s = maxRect(imgRatio, out, r.range(1.35, 1.5));
      a = centered(s);
      const side = r.chance(0.5) ? 0.08 : 0.92;
      b = { ...centered(s), x: (1 - s.w) * side };
    } else {
      const s = maxRect(imgRatio, out, r.range(1.35, 1.5));
      a = { ...centered(s), y: (1 - s.h) * 0.06 };
      b = { ...centered(s), y: (1 - s.h) * 0.94 };
    }
  }
  return {
    a: { tone, crop: roundRect(a), ratio: ra },
    b: { tone, crop: roundRect(b), ratio: rb },
  };
}

// ── 타이포 ──
export const TYPE_TEMPLATES = ['wedding', 'exhibition', 'cafe', 'book'];
export const PALETTES = {
  terracotta: { name: '크림 & 테라코타', bg: [0.965, 0.018, 85], ink: [0.3, 0.025, 55], main: [0.62, 0.11, 45], sub: [0.84, 0.04, 80] },
  sage: { name: '세이지 그린', bg: [0.955, 0.012, 120], ink: [0.3, 0.02, 150], main: [0.6, 0.06, 150], sub: [0.86, 0.03, 110] },
  navyButter: { name: '네이비 & 버터', bg: [0.97, 0.012, 95], ink: [0.27, 0.05, 262], main: [0.4, 0.08, 262], sub: [0.89, 0.08, 95] },
  dustyRose: { name: '더스티 로즈', bg: [0.965, 0.012, 40], ink: [0.3, 0.02, 20], main: [0.66, 0.07, 15], sub: [0.85, 0.03, 60] },
  charcoalCamel: { name: '차콜 & 카멜', bg: [0.955, 0.006, 80], ink: [0.24, 0.006, 80], main: [0.64, 0.09, 65], sub: [0.42, 0.012, 80] },
  lavender: { name: '라벤더 그레이', bg: [0.965, 0.01, 290], ink: [0.29, 0.02, 280], main: [0.62, 0.07, 295], sub: [0.82, 0.025, 260] },
  oliveIvory: { name: '올리브 & 아이보리', bg: [0.965, 0.02, 95], ink: [0.28, 0.03, 120], main: [0.55, 0.07, 115], sub: [0.8, 0.05, 75] },
};

const TYPE_BASE = () => ({
  font: 'serif', weight: 400, tracking: 0.04, leading: 1.65, align: 'center', margin: 0.1, scale: 2.6,
});

function genType(r, axis) {
  const template = r.pick(TYPE_TEMPLATES);
  const palette = r.pick(Object.keys(PALETTES));
  const base = TYPE_BASE();
  base.font = r.pick(['serif', 'sans']);
  base.align = template === 'wedding' ? 'center' : r.pick(['center', 'left']);
  base.weight = base.font === 'serif' ? r.pick([400, 600]) : r.pick([400, 500]);
  base.tracking = round(r.range(0.0, 0.08));
  base.leading = round(r.range(1.55, 1.75), 2);
  base.margin = round(r.range(0.09, 0.12));
  base.scale = round(r.range(2.3, 2.9), 2);
  const a = { ...base };
  const b = { ...base };
  switch (axis) {
    case 'tracking': a.tracking = round(r.range(-0.03, 0)); b.tracking = round(r.range(0.14, 0.22)); break;
    case 'leading': a.leading = round(r.range(1.3, 1.4), 2); b.leading = round(r.range(1.9, 2.05), 2); break;
    case 'typeface': a.font = 'serif'; b.font = 'sans'; a.weight = b.weight = 500; break;
    case 'align': a.align = 'center'; b.align = 'left'; break;
    case 'margin': a.margin = round(r.range(0.055, 0.07)); b.margin = round(r.range(0.14, 0.17)); break;
    case 'scale': a.scale = round(r.range(1.7, 1.95), 2); b.scale = round(r.range(3.3, 3.8), 2); break;
    case 'weight': a.weight = 300; b.weight = 700; break;
  }
  return { template, palette, a: { type: a }, b: { type: b } };
}

// ── 배색 ── 색은 OKLCH [L, C, H]
const PALETTE_TEMPLATES = ['poster', 'outfit', 'room'];
const clampL = (v) => Math.min(0.98, Math.max(0.12, v));

function genPalette(r, axis) {
  const template = r.pick(PALETTE_TEMPLATES);
  const pname = r.pick(Object.keys(PALETTES));
  const base = JSON.parse(JSON.stringify(PALETTES[pname]));
  delete base.name;
  const a = JSON.parse(JSON.stringify(base));
  const b = JSON.parse(JSON.stringify(base));
  switch (axis) {
    case 'accentHue': {
      // 따뜻함의 중심(주황, 약 55°) 쪽으로 옮기면 따뜻한 쪽, 반대로 옮기면 차가운 쪽
      const hue = base.main[2];
      const toWarm = ((55 - hue + 540) % 360) - 180 >= 0 ? 1 : -1;
      const d = r.range(25, 32);
      const c = Math.max(base.main[1], 0.07);
      a.main = [base.main[0], c, (hue - toWarm * d + 360) % 360];
      b.main = [base.main[0], c, (hue + toWarm * d + 360) % 360];
      break;
    }
    case 'harmony': {
      const h = base.sub[2];
      a.main = [base.main[0], Math.max(base.main[1], 0.07), h];
      b.main = [base.main[0], Math.max(base.main[1], 0.08), (h + 180) % 360];
      break;
    }
    case 'valueContrast': {
      a.bg = [0.92, base.bg[1], base.bg[2]];
      a.ink = [0.5, base.ink[1], base.ink[2]];
      a.main = [clampL(0.72), base.main[1] * 0.85, base.main[2]];
      a.sub = [0.85, base.sub[1], base.sub[2]];
      b.bg = [0.985, base.bg[1], base.bg[2]];
      b.ink = [0.18, base.ink[1], base.ink[2]];
      b.main = [clampL(base.main[0] - 0.1), base.main[1], base.main[2]];
      b.sub = [clampL(base.sub[0] - 0.05), base.sub[1], base.sub[2]];
      break;
    }
    case 'chroma': {
      for (const k of ['main', 'sub']) {
        const [l, c0, hh] = base[k];
        const cap = l > 0.8 ? 0.075 : 0.13;
        a[k] = [l, round(c0 * 0.5), hh];
        b[k] = [l, round(Math.min(cap, Math.max(0.06, c0 * 1.35))), hh];
      }
      a.bg = [base.bg[0], round(base.bg[1] * 0.6), base.bg[2]];
      break;
    }
  }
  const fix = (p) => { for (const k of Object.keys(p)) p[k] = p[k].map((v, i) => round(v, i === 2 ? 0 : 3)); return p; };
  return { template, paletteName: PALETTES[pname].name, a: { colors: fix(a) }, b: { colors: fix(b) } };
}

const KIND_WEIGHTS = [['tone', 35], ['crop', 18], ['type', 25], ['palette', 22]];

// photoPool: [{src:'picsum', id, w, h} | {src:'upload', path, w, h}]
// recent: 최근 문제들의 axis 목록 (같은 축이 연달아 나오지 않게)
export function generateSpec({ coupleSeed, no, photoPool, uploads, recent = [] }) {
  const r = rng(hashSeed(coupleSeed, no, 'q'));
  const usable = (photoPool?.length || 0) + (uploads?.length || 0) > 0;
  const weights = KIND_WEIGHTS.filter(([k]) => usable || (k !== 'tone' && k !== 'crop'));
  const kind = r.weighted(weights);
  const candidates = axesOf(kind).filter((x) => !recent.slice(-3).includes(x));
  const axis = r.pick(candidates.length ? candidates : axesOf(kind));
  const spec = { v: 1, kind, axis, left: r.chance(0.5) ? 'a' : 'b', seed: hashSeed(coupleSeed, no, 'grain') };

  if (kind === 'tone' || kind === 'crop') {
    const useUpload = uploads?.length && (r.chance(0.5) || !photoPool?.length);
    const ph = useUpload ? r.pick(uploads) : r.pick(photoPool);
    spec.photo = ph.src === 'upload' || useUpload
      ? { src: 'upload', path: ph.path, w: ph.w, h: ph.h }
      : { src: 'picsum', id: String(ph.id), w: ph.w, h: ph.h };
    Object.assign(spec, kind === 'tone' ? genTone(r, axis) : genCrop(r, axis, spec.photo));
  } else if (kind === 'type') {
    Object.assign(spec, genType(r, axis));
  } else {
    Object.assign(spec, genPalette(r, axis));
  }
  return spec;
}
