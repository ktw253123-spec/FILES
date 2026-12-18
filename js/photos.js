// 사진 소스: 무료 사진(picsum.photos, Unsplash 사진을 자유 라이선스로 제공) + 커플이 올린 사진
import { hashSeed, rng } from './rng.js';

let poolCache = null;

export async function loadPicsumPool(seed) {
  if (poolCache) return poolCache;
  const r = rng(hashSeed(seed, Date.now() >> 22));
  const pages = [r.int(1, 9), r.int(1, 9)];
  const lists = await Promise.all(pages.map((p) =>
    fetch(`https://picsum.photos/v2/list?page=${p}&limit=100`)
      .then((res) => (res.ok ? res.json() : []))
      .catch(() => [])));
  const seen = new Set();
  poolCache = lists.flat()
    .filter((x) => x && x.width && x.height && !seen.has(x.id) && seen.add(x.id))
    // 너무 길쭉한 파노라마는 문제로 쓰기 어렵다
    .filter((x) => x.width / x.height < 2.2 && x.height / x.width < 2.2)
    .map((x) => ({ src: 'picsum', id: String(x.id), w: x.width, h: x.height }));
  return poolCache;
}

let uploadUrlFn = (path) => path;
export function setUploadUrlResolver(fn) { uploadUrlFn = fn; }

export function photoUrl(photo, longEdge = 1400) {
  if (photo.src === 'upload') return uploadUrlFn(photo.path);
  const k = Math.min(1, longEdge / Math.max(photo.w, photo.h));
  const w = Math.round(photo.w * k);
  const h = Math.round(photo.h * k);
  return `https://picsum.photos/id/${photo.id}/${w}/${h}`;
}

const imageCache = new Map();
export function loadImage(url) {
  if (!imageCache.has(url)) {
    imageCache.set(url, new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => { imageCache.delete(url); reject(new Error('image_load_failed')); };
      img.src = url;
    }));
  }
  return imageCache.get(url);
}

// 올리기 전에 긴 변 1600px JPEG로 줄인다 (용량 절약, EXIF 회전 반영)
export async function prepareUpload(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  const src = bmp || await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
  const sw = src.width;
  const sh = src.height;
  const k = Math.min(1, 1600 / Math.max(sw, sh));
  const w = Math.round(sw * k);
  const h = Math.round(sh * k);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(src, 0, 0, w, h);
  const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.86));
  return { blob, w, h };
}
