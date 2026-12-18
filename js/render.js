// spec의 한쪽(a 또는 b)을 화면 요소로 그린다.
import { applyTone, cssFilterFor } from './tone.js';
import { photoUrl, loadImage } from './photos.js';
import { PALETTES } from './generate.js';

const el = (tag, cls, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const oklch = ([l, c, h]) => `oklch(${l} ${c} ${h})`;

// ── 사진 (톤/크롭) ──
const renderCache = new Map();

async function renderPhoto(spec, key, longEdge) {
  const v = spec[key];
  const ph = spec.photo;
  const crop = v.crop || { x: 0, y: 0, w: 1, h: 1 };
  const img = await loadImage(photoUrl(ph, 1400));
  const sx = crop.x * img.naturalWidth;
  const sy = crop.y * img.naturalHeight;
  const sw = crop.w * img.naturalWidth;
  const sh = crop.h * img.naturalHeight;
  const k = Math.min(1, longEdge / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * k));
  const h = Math.max(1, Math.round(sh * k));
  const canvas = el('canvas', 'variant-media');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  try {
    const data = ctx.getImageData(0, 0, w, h);
    applyTone(data, v.tone || {}, spec.seed || 1);
    ctx.putImageData(data, 0, 0);
    return canvas;
  } catch {
    // 이미지 서버가 CORS를 허용하지 않으면 캔버스를 읽을 수 없다 → CSS 근사치로 대신 보여 준다
    return renderPhotoCss(img, crop, v.tone || {}, w, h);
  }
}

function renderPhotoCss(img, crop, tone, w, h) {
  const box = el('div', 'variant-media css-photo');
  box.style.aspectRatio = `${w} / ${h}`;
  const im = el('img');
  im.src = img.src;
  im.alt = '';
  im.style.width = `${100 / crop.w}%`;
  im.style.left = `${(-crop.x / crop.w) * 100}%`;
  im.style.top = `${(-crop.y / crop.h) * 100}%`;
  im.style.filter = cssFilterFor(tone);
  box.append(im);
  if (tone.vignette) {
    const vg = el('div', 'css-vignette');
    vg.style.opacity = String(Math.min(1, tone.vignette * 2.2));
    box.append(vg);
  }
  return box;
}

// ── 타이포 카드 ──
const TYPE_COPY = {
  wedding: {
    eyebrow: 'WE ARE GETTING MARRIED',
    title: '지후 그리고 하린',
    body: '따스한 봄날, 저희 두 사람이<br>새로운 시작을 약속합니다.',
    meta: '2027. 4. 24. 토요일 오후 1시<br>성수 라온홀 3층',
    layout: 'center',
  },
  exhibition: {
    eyebrow: 'PHOTOGRAPHY EXHIBITION',
    title: '빛의 온도',
    body: '계절이 바뀌는 순간의 빛을 모은<br>열두 장의 사진',
    meta: '2027. 3. 2 — 4. 27<br>갤러리 한켠, 서울 종로구',
    layout: 'top',
  },
  cafe: {
    eyebrow: 'SLOW COFFEE & BAKE',
    title: '느린 아침',
    body: '핸드드립 커피와<br>매일 아침 굽는 구움과자',
    meta: '매일 10:00 — 20:00 · 월요일 휴무',
    layout: 'bottom',
  },
  book: {
    eyebrow: 'ESSAY',
    title: '계절을 걷는 사람',
    body: '사소한 산책에서 발견한<br>작은 기쁨들에 대하여',
    meta: '한여름 지음',
    layout: 'split',
  },
};

const FONT = {
  serif: "'Noto Serif KR', 'Nanum Myeongjo', serif",
  sans: "'Noto Sans KR', 'Apple SD Gothic Neo', sans-serif",
};

function renderType(spec, key) {
  const t = spec[key].type;
  const copy = TYPE_COPY[spec.template];
  const p = PALETTES[spec.palette] || Object.values(PALETTES)[0];
  const wrap = el('div', 'variant-media type-wrap');
  const card = el('div', `type-card layout-${copy.layout}`);
  card.style.setProperty('--bg', oklch(p.bg));
  card.style.setProperty('--ink', oklch(p.ink));
  card.style.setProperty('--accent', oklch(p.main));
  card.style.setProperty('--pad', `${t.margin * 100}cqw`);
  card.style.setProperty('--body', '3.5cqw');
  card.style.setProperty('--title', `${(3.5 * t.scale).toFixed(2)}cqw`);
  card.style.textAlign = t.align;
  card.innerHTML = `
    <div class="tc-head">
      <div class="tc-eyebrow">${esc(copy.eyebrow)}</div>
      <div class="tc-rule"></div>
    </div>
    <div class="tc-main">
      <h3 class="tc-title" style="font-family:${FONT[t.font]};font-weight:${t.weight};letter-spacing:${t.tracking}em">${esc(copy.title)}</h3>
      <p class="tc-body" style="line-height:${t.leading}">${copy.body}</p>
    </div>
    <div class="tc-meta" style="line-height:${t.leading}">${copy.meta}</div>`;
  wrap.append(card);
  return wrap;
}

// ── 배색 (SVG 일러스트) ──
function shade([l, c, h], dl) { return [Math.min(0.98, Math.max(0.1, l + dl)), c, h]; }

function paletteSvg(template, col) {
  const C = (k) => oklch(col[k]);
  const S = (k, dl) => oklch(shade(col[k], dl));
  if (template === 'poster') {
    return `<svg viewBox="0 0 400 500" xmlns="http://www.w3.org/2000/svg">
      <rect width="400" height="500" fill="${C('bg')}"/>
      <circle cx="285" cy="150" r="78" fill="${C('sub')}"/>
      <path d="M90 430 V250 a110 110 0 0 1 220 0 V430 Z" fill="${C('main')}"/>
      <rect x="90" y="430" width="220" height="6" fill="${C('ink')}"/>
      <text x="40" y="70" font-family="Noto Serif KR, serif" font-size="30" fill="${C('ink')}">Spring</text>
      <text x="40" y="100" font-family="Noto Sans KR, sans-serif" font-size="11" letter-spacing="3" fill="${C('ink')}">COLLECTION 2027</text>
      <text x="40" y="472" font-family="Noto Sans KR, sans-serif" font-size="10" letter-spacing="2" fill="${C('ink')}">SEOUL · 03.21</text>
    </svg>`;
  }
  if (template === 'outfit') {
    return `<svg viewBox="0 0 400 500" xmlns="http://www.w3.org/2000/svg">
      <rect width="400" height="500" fill="${C('bg')}"/>
      <path d="M150 60 l-55 25 l-35 70 l38 18 l22 -38 v120 h120 v-120 l22 38 l38 -18 l-35 -70 l-55 -25 q-30 22 -60 0 Z" fill="${C('main')}"/>
      <path d="M150 60 q30 22 60 0" fill="none" stroke="${S('main', -0.08)}" stroke-width="3"/>
      <path d="M130 270 h100 l8 190 h-42 l-16 -140 l-16 140 h-42 Z" fill="${C('sub')}"/>
      <ellipse cx="300" cy="420" rx="30" ry="14" fill="${C('ink')}"/>
      <ellipse cx="320" cy="450" rx="30" ry="14" fill="${C('ink')}"/>
      <rect x="270" y="250" width="80" height="70" rx="10" fill="${S('main', -0.12)}"/>
      <path d="M285 250 q25 -45 50 0" fill="none" stroke="${S('main', -0.12)}" stroke-width="6"/>
    </svg>`;
  }
  // room
  return `<svg viewBox="0 0 400 500" xmlns="http://www.w3.org/2000/svg">
    <rect width="400" height="500" fill="${C('bg')}"/>
    <rect y="370" width="400" height="130" fill="${S('sub', 0.04)}"/>
    <rect x="70" y="120" width="110" height="140" fill="${C('ink')}"/>
    <rect x="80" y="130" width="90" height="120" fill="${C('sub')}"/>
    <circle cx="125" cy="180" r="26" fill="${C('main')}"/>
    <ellipse cx="200" cy="440" rx="150" ry="28" fill="${S('sub', -0.12)}"/>
    <rect x="70" y="300" width="260" height="90" rx="22" fill="${C('main')}"/>
    <rect x="85" y="275" width="230" height="45" rx="18" fill="${S('main', 0.05)}"/>
    <rect x="105" y="268" width="55" height="42" rx="10" fill="${C('sub')}"/>
    <rect x="240" y="268" width="55" height="42" rx="10" fill="${C('ink')}"/>
    <rect x="80" y="388" width="10" height="22" fill="${C('ink')}"/>
    <rect x="310" y="388" width="10" height="22" fill="${C('ink')}"/>
    <line x1="345" y1="140" x2="345" y2="380" stroke="${C('ink')}" stroke-width="4"/>
    <path d="M320 140 h50 l-12 -40 h-26 Z" fill="${S('sub', 0.08)}"/>
  </svg>`;
}

function renderPalette(spec, key) {
  const box = el('div', 'variant-media palette-art');
  box.innerHTML = paletteSvg(spec.template, spec[key].colors);
  return box;
}

export async function renderVariant(spec, key, { longEdge = 1100 } = {}) {
  const cacheKey = `${JSON.stringify(spec)}|${key}|${longEdge}`;
  if (spec.kind === 'tone' || spec.kind === 'crop') {
    if (renderCache.has(cacheKey)) {
      const src = renderCache.get(cacheKey);
      if (src instanceof HTMLCanvasElement) {
        const c = el('canvas', 'variant-media');
        c.width = src.width; c.height = src.height;
        c.getContext('2d').drawImage(src, 0, 0);
        return c;
      }
      return src.cloneNode(true);
    }
    const node = await renderPhoto(spec, key, longEdge);
    renderCache.set(cacheKey, node);
    if (renderCache.size > 40) renderCache.delete(renderCache.keys().next().value);
    return node instanceof HTMLCanvasElement ? renderVariant(spec, key, { longEdge }) : node.cloneNode(true);
  }
  if (spec.kind === 'type') return renderType(spec, key);
  return renderPalette(spec, key);
}

// 화면에 보이는 값 설명 (결과 화면용)
export function variantDetail(spec, key) {
  const v = spec[key];
  const ax = spec.axis;
  if (spec.kind === 'tone') {
    const x = v.tone[ax] ?? 0;
    const sign = x > 0 ? '+' : '';
    return `${sign}${Math.round(x * 100)}`;
  }
  if (spec.kind === 'crop') {
    if (ax === 'aspect') return v.ratio;
    if (ax === 'tightness') return key === 'a' ? '기본' : `${(spec.a.crop.w / v.crop.w).toFixed(2)}배 확대`;
    return v.ratio;
  }
  if (spec.kind === 'type') {
    const t = v.type;
    switch (ax) {
      case 'tracking': return `${t.tracking > 0 ? '+' : ''}${Math.round(t.tracking * 1000)}`;
      case 'leading': return `${t.leading}배`;
      case 'typeface': return t.font === 'serif' ? '명조' : '고딕';
      case 'align': return t.align === 'center' ? '가운데' : '왼쪽';
      case 'margin': return `${Math.round(t.margin * 100)}%`;
      case 'scale': return `${t.scale}배`;
      case 'weight': return t.weight === 300 ? 'Light' : 'Bold';
    }
  }
  return '';
}
