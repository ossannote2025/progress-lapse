import { OUTPUT_HEIGHT, OUTPUT_WIDTH, TARGET_HIP_MID, TARGET_SHOULDER_MID } from '../config';
import { applySimilarity, type Similarity, type Vec } from '../pipeline/align';
import { formatDate } from '../pipeline/date';
import { type Photo, photoAspect, photoStatus } from '../pipeline/photos';
import { type Torso, torsoPoints } from '../pipeline/torso';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** plain：写真だけ / pose：元の写真＋4点 / aligned：位置合わせ後＋基準線 */
export type FrameMode = 'plain' | 'pose' | 'aligned';

export function frameNumber(index: number): string {
  return String(index + 1).padStart(3, '0');
}

export function frameDate(p: Photo): string {
  return formatDate(p.date) + (p.dateSource === 'file' ? '＊' : '');
}

/**
 * コマ1枚分の要素。ファイル名は出さない（CLAUDE.md「プライバシー」5）。
 */
export function frame(p: Photo, index: number, mode: FrameMode = 'plain'): HTMLLIElement {
  const li = document.createElement('li');
  li.className = 'frame';
  li.dataset.id = String(p.id);
  const no = frameNumber(index);
  const date = frameDate(p);

  const pic = document.createElement('div');
  pic.className = mode === 'aligned' ? 'frame-pic is-output' : 'frame-pic';
  const src = mode === 'aligned' ? p.preview : p.thumb?.url;
  if (src) {
    const img = document.createElement('img');
    img.src = src;
    img.alt = `コマ ${no} ${date}`;
    img.decoding = 'async';
    pic.append(img);
    if (mode === 'pose' && p.pose?.torso && p.thumb) {
      pic.append(torsoOverlay(p.pose.torso, p.thumb, 'slice'));
    }
    if (mode === 'aligned' && p.align) {
      pic.append(alignedOverlay(p, p.align.transform));
    }
  } else {
    const ph = document.createElement('div');
    ph.className = 'frame-missing';
    ph.textContent = p.thumb && mode === 'aligned' ? '…' : '表示できません';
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

  if (mode !== 'plain') {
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
  switch (photoStatus(p)) {
    case 'pending':
      return { text: '…', kind: 'pending' };
    case 'error':
      return { text: '読めません', kind: 'error' };
    case 'none':
      return { text: '人なし', kind: 'review' };
    case 'review':
      return { text: '要確認', kind: 'review' };
    case 'ok':
      return { text: 'OK', kind: 'ok' };
  }
}

function svgRoot(w: number, h: number, fit: 'slice' | 'meet'): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'pose-overlay');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.setAttribute('preserveAspectRatio', `xMidYMid ${fit}`);
  svg.setAttribute('aria-hidden', 'true');
  return svg;
}

function addLine(svg: SVGSVGElement, a: Vec, b: Vec, cls?: string): void {
  const l = document.createElementNS(SVG_NS, 'line');
  l.setAttribute('x1', String(a.x));
  l.setAttribute('y1', String(a.y));
  l.setAttribute('x2', String(b.x));
  l.setAttribute('y2', String(b.y));
  if (cls) l.setAttribute('class', cls);
  svg.append(l);
}

function addDot(svg: SVGSVGElement, p: Vec, r: number, low: boolean): void {
  const c = document.createElementNS(SVG_NS, 'circle');
  c.setAttribute('cx', String(p.x));
  c.setAttribute('cy', String(p.y));
  c.setAttribute('r', String(r));
  if (low) c.setAttribute('class', 'low');
  svg.append(c);
}

const mid = (a: Vec, b: Vec): Vec => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** 胴の4点と線を描く。pt は正規化座標 → SVG の座標への変換。 */
function drawTorso(svg: SVGSVGElement, t: Torso, pt: (q: Vec) => Vec, r: number): void {
  addLine(svg, pt(t.shoulderLeft), pt(t.shoulderRight));
  addLine(svg, pt(t.hipLeft), pt(t.hipRight));
  addLine(svg, pt(mid(t.shoulderLeft, t.shoulderRight)), pt(mid(t.hipLeft, t.hipRight)));
  for (const q of torsoPoints(t)) addDot(svg, pt(q), r, q.visibility < 0.5);
}

/**
 * 元の写真の上に胴の4点（正規化座標）を描く。
 * viewBox を画像の大きさにして preserveAspectRatio を img の object-fit と同じにすると、
 * 切り抜き表示（cover）でも点の位置がずれない。
 */
export function torsoOverlay(
  t: Torso,
  size: { width: number; height: number },
  fit: 'slice' | 'meet',
): SVGSVGElement {
  const { width: w, height: h } = size;
  const svg = svgRoot(w, h, fit);
  drawTorso(svg, t, (q) => ({ x: q.x * w, y: q.y * h }), Math.max(w, h) * 0.012);
  return svg;
}

/** 位置合わせ後の画像の上に、基準線（肩・腰の目標位置）と変換後の4点を描く。 */
export function alignedOverlay(p: Photo, t: Similarity): SVGSVGElement {
  const svg = svgRoot(OUTPUT_WIDTH, OUTPUT_HEIGHT, 'meet');
  addLine(svg, { x: 0, y: TARGET_SHOULDER_MID.y }, { x: OUTPUT_WIDTH, y: TARGET_SHOULDER_MID.y }, 'guide');
  addLine(svg, { x: 0, y: TARGET_HIP_MID.y }, { x: OUTPUT_WIDTH, y: TARGET_HIP_MID.y }, 'guide');
  addLine(svg, { x: TARGET_SHOULDER_MID.x, y: 0 }, { x: TARGET_SHOULDER_MID.x, y: OUTPUT_HEIGHT }, 'guide');
  const aspect = photoAspect(p);
  const torso = p.pose?.torso;
  if (torso && aspect) {
    drawTorso(svg, torso, (q) => applySimilarity(t, { x: q.x * aspect, y: q.y }), 14);
  }
  return svg;
}
