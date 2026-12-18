// 사진 보정 파이프라인. 두 사람이 같은 결과를 보도록 결정적으로 동작한다(그레인도 시드 기반).
import { rng } from './rng.js';

export const NEUTRAL = {
  exposure: 0,    // 스톱 단위, -0.5 ~ 0.5
  contrast: 0,    // -0.3 ~ 0.4
  saturation: 0,  // -0.5 ~ 0.35
  temperature: 0, // -1 ~ 1 (차가움 ~ 따뜻함)
  tint: 0,        // -1 ~ 1 (초록 ~ 마젠타)
  fade: 0,        // 0 ~ 0.15 (블랙 띄우기)
  split: 0,       // 0 ~ 0.2 (그림자 청록 / 하이라이트 주황)
  grain: 0,       // 0 ~ 0.07
  vignette: 0,    // 0 ~ 0.45
};

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

function channelLut(p, gain) {
  const lut = new Uint8ClampedArray(256);
  // 밝기: 감마로 중간톤만 움직여 화이트·블랙은 지킨다
  const gamma = 2 ** (-p.exposure * 1.3);
  const c = p.contrast;
  for (let i = 0; i < 256; i++) {
    let v = clamp01((i / 255) * gain);
    v = v ** gamma;
    // 대비: 양수면 S커브, 음수면 중간 회색 쪽으로
    if (c >= 0) {
      const s = v * v * (3 - 2 * v);
      v = v + (s - v) * c * 1.6;
    } else {
      v = 0.5 + (v - 0.5) * (1 + c);
    }
    // 페이드: 블랙을 띄우고 화이트를 살짝 낮춘다
    v = p.fade + v * (1 - p.fade - p.fade * 0.25);
    lut[i] = Math.round(clamp01(v) * 255);
  }
  return lut;
}

export function applyTone(imageData, params, seed = 1) {
  const p = { ...NEUTRAL, ...params };
  const { data, width, height } = imageData;
  const t = p.temperature;
  const tn = p.tint;
  const lr = channelLut(p, 1 + 0.07 * t + 0.02 * tn);
  const lg = channelLut(p, 1 + 0.01 * t - 0.045 * tn);
  const lb = channelLut(p, 1 - 0.08 * t + 0.02 * tn);
  const sat = 1 + p.saturation;
  const split = p.split;
  const grain = p.grain * 255;
  const vig = p.vignette;
  const cx = width / 2;
  const cy = height / 2;
  const maxD2 = cx * cx + cy * cy;
  const r = rng(seed);
  // 그레인은 픽셀 하나씩이 아니라 2px 덩어리로 만들어 필름 느낌을 낸다
  const gw = Math.ceil(width / 2);
  const noise = grain > 0 ? new Float32Array(gw * Math.ceil(height / 2)) : null;
  if (noise) for (let i = 0; i < noise.length; i++) noise[i] = (r.next() + r.next() + r.next() - 1.5) / 1.5;

  for (let y = 0; y < height; y++) {
    const dy = y - cy;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      let R = lr[data[i]];
      let G = lg[data[i + 1]];
      let B = lb[data[i + 2]];
      const L = 0.2126 * R + 0.7152 * G + 0.0722 * B;
      if (sat !== 1) {
        R = L + (R - L) * sat;
        G = L + (G - L) * sat;
        B = L + (B - L) * sat;
      }
      if (split) {
        const l = L / 255;
        const sh = (1 - l) * (1 - l) * split * 255;
        const hi = l * l * split * 255;
        R += -0.55 * sh + 0.6 * hi;
        G += 0.15 * sh + 0.15 * hi;
        B += 0.45 * sh - 0.55 * hi;
      }
      if (vig) {
        const dx = x - cx;
        const d = (dx * dx + dy * dy) / maxD2;
        const k = 1 - vig * d * d * 1.4;
        R *= k; G *= k; B *= k;
      }
      if (noise) {
        const n = noise[(y >> 1) * gw + (x >> 1)] * grain;
        R += n; G += n; B += n;
      }
      data[i] = R; data[i + 1] = G; data[i + 2] = B;
    }
  }
  return imageData;
}

// 캔버스를 쓸 수 없을 때(외부 이미지 CORS 문제 등)를 위한 CSS 근사치
export function cssFilterFor(params) {
  const p = { ...NEUTRAL, ...params };
  const parts = [
    `brightness(${(2 ** p.exposure * (1 + p.fade * 0.6)).toFixed(3)})`,
    `contrast(${(1 + p.contrast - p.fade * 1.6).toFixed(3)})`,
    `saturate(${(1 + p.saturation).toFixed(3)})`,
  ];
  if (p.temperature > 0) parts.push(`sepia(${(p.temperature * 0.22).toFixed(3)})`);
  if (p.temperature < 0) parts.push(`hue-rotate(${(p.temperature * 10).toFixed(1)}deg)`);
  return parts.join(' ');
}
