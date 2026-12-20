import { formatDate } from '../pipeline/date';
import type { Photo } from '../pipeline/photos';
import { type Torso, torsoPoints } from '../pipeline/torso';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function frameNumber(index: number): string {
  return String(index + 1).padStart(3, '0');
}

export function frameDate(p: Photo): string {
  return formatDate(p.date) + (p.dateSource === 'file' ? '＊' : '');
}

/**
 * コマ1枚分の要素。ファイル名は出さない（CLAUDE.md「プライバシー」5）。
 * withPose が true なら、胴の4点を重ねて描き、判定（OK／要確認）を添える。
 */
export function frame(p: Photo, index: number, withPose = false): HTMLLIElement {
  const li = document.createElement('li');
  li.className = 'frame';
  li.dataset.id = String(p.id);
  const no = frameNumber(index);
  const date = frameDate(p);

  const pic = document.createElement('div');
  pic.className = 'frame-pic';
  if (p.thumb) {
    const img = document.createElement('img');
    img.src = p.thumb.url;
    img.alt = `コマ ${no} ${date}`;
    img.decoding = 'async';
    pic.append(img);
    if (withPose && p.pose?.torso) pic.append(torsoOverlay(p.pose.torso, p.thumb, 'slice'));
  } else {
    const ph = document.createElement('div');
    ph.className = 'frame-missing';
    ph.textContent = '表示できません';
    pic.append(ph);
  }
  li.append(pic);

  const cap = document.createElement('div');
  cap.className = 'frame-cap mono';
  const a = document.createElement('span');
  a.textContent = no;
  const b = document.createElement('span');
  b.textContent = date;
  cap.append(a, b);
  li.append(cap);

  if (withPose) {
    const s = document.createElement('div');
    s.className = 'frame-status mono';
    const status = poseLabel(p);
    s.textContent = status.text;
    s.dataset.status = status.kind;
    li.append(s);
  }
  return li;
}

export function poseLabel(p: Photo): { text: string; kind: string } {
  if (p.pose === undefined) return { text: '…', kind: 'pending' };
  if (p.pose === null) return { text: '読めません', kind: 'error' };
  switch (p.pose.status) {
    case 'ok':
      return { text: 'OK', kind: 'ok' };
    case 'review':
      return { text: '要確認', kind: 'review' };
    case 'none':
      return { text: '人なし', kind: 'review' };
  }
}

/**
 * 胴の4点（正規化座標）を SVG で描く。
 * viewBox を画像の大きさにして preserveAspectRatio を img の object-fit と同じにすると、
 * 切り抜き表示（cover）でも点の位置がずれない。
 */
export function torsoOverlay(
  t: Torso,
  size: { width: number; height: number },
  fit: 'slice' | 'meet',
): SVGSVGElement {
  const { width: w, height: h } = size;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'pose-overlay');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', `xMidYMid ${fit}`);
  svg.setAttribute('aria-hidden', 'true');
  const P = (q: { x: number; y: number }) => [q.x * w, q.y * h] as const;

  const line = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const l = document.createElementNS(SVG_NS, 'line');
    const [x1, y1] = P(a);
    const [x2, y2] = P(b);
    l.setAttribute('x1', String(x1));
    l.setAttribute('y1', String(y1));
    l.setAttribute('x2', String(x2));
    l.setAttribute('y2', String(y2));
    svg.append(l);
  };
  line(t.shoulderLeft, t.shoulderRight);
  line(t.hipLeft, t.hipRight);
  // 肩の中点と腰の中点を結ぶ線（胴の軸）
  const mid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  });
  line(mid(t.shoulderLeft, t.shoulderRight), mid(t.hipLeft, t.hipRight));

  for (const q of torsoPoints(t)) {
    const c = document.createElementNS(SVG_NS, 'circle');
    const [cx, cy] = P(q);
    c.setAttribute('cx', String(cx));
    c.setAttribute('cy', String(cy));
    c.setAttribute('r', String(Math.max(w, h) * 0.012));
    if (q.visibility < 0.5) c.setAttribute('class', 'low');
    svg.append(c);
  }
  return svg;
}
