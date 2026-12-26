import {
  ANALYSIS_LONG_SIDE,
  LIVE_ANALYSIS_GAP_MS,
  LIVE_ANALYSIS_HEIGHT,
  OUTPUT_HEIGHT,
  OUTPUT_WIDTH,
  SHOT_JPEG_QUALITY,
  STORE_LONG_SIDE,
  TIMER_CHOICES,
} from '../config';
import type { Vec } from '../pipeline/align';
import { personalHeadRatio } from '../pipeline/autoalign';
import { captureDateFromMillis, formatDate } from '../pipeline/date';
import { withJpegDate } from '../pipeline/exif';
import {
  centerCrop,
  checkGuide,
  DEFAULT_TARGET,
  type GuideBody,
  type GuideCheck,
  guideText,
  LIVE_ASPECT,
  LIVE_TRANSFORM,
  toGuideBody,
} from '../pipeline/guide';
import { canvasToJpeg, decodeScaled, releaseCanvas } from '../pipeline/load';
import type { Photo } from '../pipeline/photos';
import { detectBody, loadPoseLandmarker } from '../pipeline/pose';
import { saveFile } from '../pipeline/save';
import { parseWeight } from '../pipeline/weight';
import { state } from '../state';
import { decodeForPlane, photoTransform, place, thumbPlane } from './frame';
import { openScreen } from './screen';

type Facing = 'environment' | 'user';

/** 次に開いたときも同じ設定で始める（ページを閉じるまで） */
const prefs: { facing: Facing; timer: number; opacity: number } = {
  facing: 'environment',
  timer: 0,
  opacity: 0.4,
};

// ---- 体の線 ----

const svgEl = (name: string, attrs: Record<string, string>) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};
const line = (points: (Vec | null)[], cls: string) =>
  svgEl('polyline', {
    points: points.flatMap((p) => (p ? [`${p.x.toFixed(1)},${p.y.toFixed(1)}`] : [])).join(' '),
    class: cls,
  });
const armPoints = (b: GuideBody, side: 'left' | 'right') => {
  const a = b.arms[side];
  return [a.shoulder, a.elbow, a.wrist];
};
const trunkPoints = (b: GuideBody) => [
  b.arms.left.shoulder,
  b.arms.right.shoulder,
  b.hips.right,
  b.hips.left,
  b.arms.left.shoulder,
];

function drawRef(g: Element, body: GuideBody | null, showTarget: boolean): void {
  if (body) {
    g.replaceChildren(
      line(trunkPoints(body), 'ref'),
      line(armPoints(body, 'left'), 'ref'),
      line(armPoints(body, 'right'), 'ref'),
    );
  } else if (showTarget) {
    // お手本がないときは、頭と腰が来る位置だけを示す
    const { top, hip } = DEFAULT_TARGET;
    g.replaceChildren(
      svgEl('circle', { cx: `${top.x}`, cy: `${top.y}`, r: '95', class: 'ref' }),
      line([{ x: hip.x - 150, y: hip.y }, { x: hip.x + 150, y: hip.y }], 'ref'),
    );
  } else g.replaceChildren();
}

function drawLive(g: Element, body: GuideBody | null, check: GuideCheck | null): void {
  if (!body) {
    g.replaceChildren();
    return;
  }
  const off = (side: string) => (check?.arms.some((a) => a.side === side) ? ' is-off' : '');
  const lines: [(Vec | null)[], string][] = [
    [trunkPoints(body), ''],
    [armPoints(body, 'left'), off('left')],
    [armPoints(body, 'right'), off('right')],
  ];
  g.replaceChildren(
    ...lines.map(([p]) => line(p, 'edge')),
    ...lines.map(([p, cls]) => line(p, `live${cls}`)),
  );
}

function cameraErrorText(e: unknown): string {
  const name = (e as DOMException | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'カメラの使用が許可されていません。ブラウザの設定でカメラを許可してください。';
  }
  if (name === 'NotFoundError') return 'カメラが見つかりませんでした。';
  return 'カメラを使えませんでした。ほかのアプリで使っていないか確認してください。';
}

/**
 * お手本の写真と腕の線を重ねて、体の位置を合わせながら撮る画面。
 * 映像はこの端末の中で描画と姿勢推定に使うだけで、保存も送信もしない（保存するのは撮った1枚だけ）。
 * refs はお手本にできる写真（先頭が最初に使うもの）。onShot は「この写真を使う」で、入れた体重（kg）と一緒に呼ぶ。
 *
 * 画面に見えているとおりに写る：内側カメラは鏡のように左右を反転して表示し、反転したまま保存する。
 * 鏡に映った体を外側カメラで撮った写真と、左右がそろう。
 */
export function openCamera(
  refs: Photo[],
  onShot: (file: File, weight: number | undefined) => void,
): void {
  let closed = false;
  let stream: MediaStream | null = null;
  /** カメラを開き直した回数。古い getUserMedia の結果を捨てるために使う */
  let session = 0;
  let mirror = false;
  let mode: 'live' | 'review' = 'live';
  let countdown: number | undefined;
  let detectorReady = false;
  let detectorFailed = false;
  let cameraError = false;
  let shot: File | null = null;
  let ref: Photo | null = refs[0] ?? null;
  let refCanvas: HTMLCanvasElement | null = null;
  const refBodies = new Map<number, GuideBody | null>();
  const ratio = personalHeadRatio(state.photos);
  const work = document.createElement('canvas');

  const dialog = openScreen(
    '撮る',
    `
    <div class="camera-stage" data-stage>
      <video playsinline muted autoplay></video>
      <canvas class="shot" hidden></canvas>
      <div data-ref-photo></div>
      <svg class="pose" viewBox="0 0 ${OUTPUT_WIDTH} ${OUTPUT_HEIGHT}" aria-hidden="true">
        <g data-ref-pose></g><g data-live-pose></g>
      </svg>
      <div class="count" data-count aria-live="assertive"></div>
    </div>
    <div class="screen-body camera-body">
      <p class="camera-status" data-status role="status"></p>
      <div class="camera-ref" data-ref-row>
        <label class="slider"><span class="sub" data-ref-date></span>
          <input type="range" min="0" max="0.8" step="0.05" aria-label="お手本の濃さ" data-opacity /></label>
        <button class="link" type="button" data-ref-next>切り替え</button>
      </div>
      <div data-review hidden>
        <label class="slider"><span>体重</span>
          <input class="text-input" type="text" inputmode="decimal" autocomplete="off" maxlength="8"
            placeholder="入れなくてもかまいません" data-weight /><span>kg</span></label>
        <p role="alert" data-weight-error hidden>体重は 20〜300 の数字で入れてください（例：62.5）</p>
        <p class="sub">Safariは保存した写真を消すことがあります。残しておきたい写真は、写真アプリにも保存してください。</p>
        <button class="link" type="button" data-save>写真アプリにも保存</button>
      </div>
      <button class="link" type="button" data-retry hidden>もう一度試す</button>
    </div>
    <div class="dock">
      <div class="buttons" data-live-buttons>
        <button class="btn btn-sub" type="button" data-timer></button>
        <button class="btn btn-main" type="button" data-shoot>撮る</button>
        <button class="btn btn-sub" type="button" data-flip></button>
      </div>
      <div class="buttons" data-review-buttons hidden>
        <button class="btn btn-sub" type="button" data-again>撮り直す</button>
        <button class="btn btn-main" type="button" data-use>この写真を使う</button>
      </div>
    </div>
  `,
    () => {
      closed = true;
      stopCountdown();
      stopCamera();
      document.removeEventListener('visibilitychange', onVisibility);
      releaseCanvas(work);
      releaseCanvas(shotCanvas);
      if (refCanvas) releaseCanvas(refCanvas);
    },
  );
  const $ = <T extends Element>(sel: string) => dialog.querySelector<T>(sel)!;
  const stage = $<HTMLElement>('[data-stage]');
  const video = $<HTMLVideoElement>('video');
  const shotCanvas = $<HTMLCanvasElement>('canvas.shot');
  const refBox = $<HTMLElement>('[data-ref-photo]');
  const refPose = $('[data-ref-pose]');
  const livePose = $('[data-live-pose]');
  const count = $<HTMLElement>('[data-count]');
  const status = $<HTMLElement>('[data-status]');
  const retry = $<HTMLButtonElement>('[data-retry]');
  const opacity = $<HTMLInputElement>('[data-opacity]');
  const timerBtn = $<HTMLButtonElement>('[data-timer]');
  const shootBtn = $<HTMLButtonElement>('[data-shoot]');
  const flipBtn = $<HTMLButtonElement>('[data-flip]');

  const say = (text: string) => {
    if (status.textContent !== text) status.textContent = text;
  };
  const hasFrame = () => stream !== null && video.readyState >= 2 && video.videoWidth > 0;

  /** 今の映像を、画面に見えている範囲（3:4）と向きで canvas に描く。 */
  const grab = (canvas: HTMLCanvasElement, maxHeight: number): boolean => {
    const crop = centerCrop(video.videoWidth, video.videoHeight, LIVE_ASPECT);
    const h = Math.min(maxHeight, Math.round(crop.height));
    const w = Math.round(h * LIVE_ASPECT);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.setTransform(mirror ? -1 : 1, 0, 0, 1, mirror ? w : 0, 0);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(video, crop.x, crop.y, crop.width, crop.height, 0, 0, w, h);
    return true;
  };

  const render = () => {
    const live = mode === 'live';
    const counting = countdown !== undefined;
    shotCanvas.hidden = live;
    video.hidden = !live;
    refBox.hidden = !live;
    refPose.parentElement!.toggleAttribute('hidden', !live);
    $<HTMLElement>('[data-ref-row]').hidden = !live || !ref;
    $<HTMLElement>('[data-ref-next]').hidden = refs.length < 2;
    $<HTMLElement>('[data-review]').hidden = live;
    $<HTMLElement>('[data-live-buttons]').hidden = !live;
    $<HTMLElement>('[data-review-buttons]').hidden = live;
    status.hidden = !live;
    retry.hidden = !live || !cameraError;
    timerBtn.textContent = prefs.timer ? `タイマー${prefs.timer}秒` : 'タイマーなし';
    flipBtn.textContent = prefs.facing === 'user' ? '外側カメラ' : '内側カメラ';
    shootBtn.textContent = counting ? 'やめる' : '撮る';
    shootBtn.disabled = !stream;
    timerBtn.disabled = flipBtn.disabled = counting;
  };

  // ---- カメラ ----

  function stopCamera(): void {
    session++;
    for (const t of stream?.getTracks() ?? []) t.stop();
    stream = null;
    video.srcObject = null;
  }

  // 実機確認済み（iPhone、2026-12-23）：縦向きの映像（幅 < 高さ）が来る
  // 実機確認済み（iPhone、2026-12-24）：3:4 で写る範囲は狭すぎない
  const startCamera = async () => {
    stopCamera();
    const mine = session;
    cameraError = false;
    drawLive(livePose, null, null);
    say('カメラを準備しています');
    render();
    let opened: MediaStream | null = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('getUserMedia が使えません');
      opened = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: prefs.facing },
          width: { ideal: 1920 },
          height: { ideal: 1440 },
        },
      });
      if (closed || mine !== session) {
        for (const t of opened.getTracks()) t.stop();
        return;
      }
      stream = opened;
      const track = opened.getVideoTracks()[0]!;
      mirror = (track.getSettings().facingMode ?? prefs.facing) === 'user';
      video.classList.toggle('is-mirror', mirror);
      track.addEventListener('ended', () => {
        if (mine === session) fail(new Error('カメラが止まりました'));
      });
      video.srcObject = opened;
      await video.play();
      if (mine === session) say(idleText());
    } catch (e) {
      if (closed || mine !== session) return;
      fail(e);
    }
    render();
  };
  const fail = (e: unknown) => {
    console.error(e);
    stopCountdown();
    stopCamera();
    cameraError = true;
    drawLive(livePose, null, null);
    say(cameraErrorText(e));
    render();
  };

  // 別のアプリに切り替えたらカメラを止め、戻ったら開き直す
  function onVisibility(): void {
    if (document.hidden) {
      stopCountdown();
      stopCamera();
      render();
    } else if (mode === 'live') void startCamera();
  }
  document.addEventListener('visibilitychange', onVisibility);

  // ---- お手本 ----

  const target = () => {
    if (!ref) return DEFAULT_TARGET;
    const body = refBodies.get(ref.id);
    if (body) return body;
    // 肩や腰がはっきり見えなくても、自動で合わせた写真なら体は基準の位置にある
    return ref.align?.source === 'auto' ? DEFAULT_TARGET : null;
  };
  const idleText = () => (ref ? 'お手本に体を重ねてください' : '線に頭と腰を合わせてください');

  const analyzeRef = async (p: Photo) => {
    if (refBodies.has(p.id)) return;
    const canvas = await decodeScaled(p.file, ANALYSIS_LONG_SIDE);
    if (!canvas) return;
    try {
      const found = await detectBody(canvas);
      refBodies.set(
        p.id,
        toGuideBody(found, canvas.width / canvas.height, photoTransform(p), ratio),
      );
    } catch (e) {
      console.error(e);
      refBodies.set(p.id, null);
    } finally {
      releaseCanvas(canvas);
    }
    if (!closed && ref === p) drawRef(refPose, refBodies.get(p.id) ?? null, false);
  };

  const showRef = async () => {
    const p = ref;
    drawRef(refPose, p ? (refBodies.get(p.id) ?? null) : null, !p);
    if (!p) return;
    $('[data-ref-date]').textContent = `お手本 ${formatDate(p.date)}`;
    const plane = thumbPlane(p);
    refBox.replaceChildren(plane);
    if (detectorReady) void analyzeRef(p);
    const canvas = await decodeForPlane(p, stage.clientWidth);
    if (!canvas) return;
    if (closed || ref !== p) {
      releaseCanvas(canvas);
      return;
    }
    if (refCanvas) releaseCanvas(refCanvas);
    refCanvas = canvas;
    place(canvas, photoTransform(p), canvas.width / canvas.height);
    plane.replaceChildren(canvas);
  };

  const applyOpacity = () => {
    refBox.style.opacity = String(prefs.opacity);
  };
  opacity.value = String(prefs.opacity);
  opacity.addEventListener('input', () => {
    prefs.opacity = Number(opacity.value);
    applyOpacity();
  });
  $('[data-ref-next]').addEventListener('click', () => {
    ref = refs[(refs.indexOf(ref!) + 1) % refs.length]!;
    void showRef();
  });

  // ---- 映像の姿勢推定 ----

  /** 一瞬だけの揺れで文字が変わらないように、2回続いたら出す */
  let pendingText = '';
  const sayStable = (text: string) => {
    if (text === pendingText) say(text);
    pendingText = text;
  };

  const analyzeFrame = async () => {
    if (mode !== 'live' || !hasFrame() || !grab(work, LIVE_ANALYSIS_HEIGHT)) return;
    const mine = session;
    const found = await detectBody(work);
    // 待っている間に撮影した・カメラを切り替えたときは捨てる
    if (closed || mode !== 'live' || mine !== session) return;
    const body = toGuideBody(found, LIVE_ASPECT, LIVE_TRANSFORM, ratio);
    const goal = target();
    const refArms = (ref && refBodies.get(ref.id)?.arms) || null;
    const check = body && goal ? checkGuide(body, goal, refArms) : null;
    drawLive(livePose, body, check);
    if (check) sayStable(guideText(check));
    else if (body) sayStable(idleText());
    else if (found.pose.torso) sayStable('頭から腰までが入るように離れてください');
    else sayStable('体が見つかりません');
  };

  const runDetector = async () => {
    try {
      await loadPoseLandmarker((s) => {
        if (closed || mode !== 'live' || !stream) return;
        say(
          s.phase === 'download' && s.total > 0
            ? `腕の線の準備中 ${Math.floor((s.loaded / s.total) * 100)}%`
            : '腕の線の準備中',
        );
      });
      detectorReady = true;
    } catch (e) {
      console.error(e);
      detectorFailed = true;
      if (!closed && mode === 'live' && stream) {
        say(ref ? '腕の線は出せません。お手本に重ねて撮れます' : '体の線は出せませんが、撮影はできます');
      }
      return;
    }
    if (ref) await analyzeRef(ref);
    let errors = 0;
    while (!closed) {
      const started = performance.now();
      try {
        await analyzeFrame();
        errors = 0;
      } catch (e) {
        console.error(e);
        if (++errors >= 5) {
          detectorFailed = true;
          drawLive(livePose, null, null);
          return;
        }
      }
      // 推定にかかった時間と同じだけは空けて、映像とボタンの反応を止めない
      const wait = Math.max(LIVE_ANALYSIS_GAP_MS, performance.now() - started);
      await new Promise((r) => setTimeout(r, wait));
    }
  };

  // ---- 撮影 ----

  function stopCountdown(): void {
    window.clearInterval(countdown);
    countdown = undefined;
    count.textContent = '';
  }

  const shoot = async () => {
    if (!hasFrame() || !grab(shotCanvas, STORE_LONG_SIDE)) return;
    const now = Date.now();
    mode = 'review';
    shot = null;
    say('');
    const useBtn = $<HTMLButtonElement>('[data-use]');
    const saveBtn = $<HTMLButtonElement>('[data-save]');
    useBtn.disabled = saveBtn.disabled = true;
    render();
    const blob = await canvasToJpeg(shotCanvas, SHOT_JPEG_QUALITY);
    if (closed) return;
    if (!blob) {
      backToLive();
      say('写真を作れませんでした。もう一度撮ってください');
      return;
    }
    const date = captureDateFromMillis(now);
    const bytes = withJpegDate(new Uint8Array(await blob.arrayBuffer()), date);
    const name = `progress-lapse-${formatDate(date).replaceAll('.', '')}.jpg`;
    shot = new File([bytes as BlobPart], name, { type: 'image/jpeg', lastModified: now });
    useBtn.disabled = saveBtn.disabled = false;
  };

  const backToLive = () => {
    mode = 'live';
    shot = null;
    pendingText = '';
    drawLive(livePose, null, null);
    // 確認している間に別のアプリへ切り替えていたら、カメラは止まっている
    if (stream) {
      say(detectorFailed ? '' : idleText());
      void video.play().catch(() => {});
    } else void startCamera();
    render();
  };

  shootBtn.addEventListener('click', () => {
    if (countdown !== undefined) {
      stopCountdown();
      render();
      return;
    }
    if (!prefs.timer) {
      void shoot();
      return;
    }
    let left = prefs.timer;
    count.textContent = String(left);
    countdown = window.setInterval(() => {
      left--;
      if (left > 0) {
        count.textContent = String(left);
        return;
      }
      stopCountdown();
      render();
      void shoot();
    }, 1000);
    render();
  });
  timerBtn.addEventListener('click', () => {
    const i = TIMER_CHOICES.findIndex((t) => t === prefs.timer);
    prefs.timer = TIMER_CHOICES[(i + 1) % TIMER_CHOICES.length]!;
    render();
  });
  flipBtn.addEventListener('click', () => {
    prefs.facing = prefs.facing === 'user' ? 'environment' : 'user';
    void startCamera();
  });
  retry.addEventListener('click', () => void startCamera());
  $('[data-again]').addEventListener('click', backToLive);
  $('[data-save]').addEventListener('click', () => {
    if (shot) void saveFile(shot);
  });
  const weightInput = $<HTMLInputElement>('[data-weight]');
  const weightError = $<HTMLElement>('[data-weight-error]');
  weightInput.addEventListener('input', () => (weightError.hidden = true));
  $('[data-use]').addEventListener('click', () => {
    const file = shot;
    if (!file) return;
    const weight = parseWeight(weightInput.value);
    if (weight === null) {
      weightError.hidden = false;
      weightInput.focus();
      return;
    }
    dialog.close();
    onShot(file, weight);
  });

  applyOpacity();
  render();
  void showRef();
  void startCamera();
  void runDetector();
}
