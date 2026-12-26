/**
 * README の画面イメージに使う「ジムの鏡の前で撮った写真」を、図形だけで描く（SVG）。
 * 実在の人物の写真は使わない（CLAUDE.md「プライバシー」4）。
 *
 * 座標は人型の寸法（顔の中心が原点、頭の高さがおよそ 100）。t は体の変化の進み具合（0〜1）。
 */

const mix = (a, b, t) => a + (b - a) * t;
const n = (v) => v.toFixed(1);

/** 太さの変わる腕・脚。[x, y, 半分の太さ] を順につなぐ。 */
function limb(points, fill) {
  let out = '';
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, ay, ar] = points[i];
    const [bx, by, br] = points[i + 1];
    const len = Math.hypot(bx - ax, by - ay);
    const nx = -(by - ay) / len;
    const ny = (bx - ax) / len;
    out +=
      `<path d="M${n(ax + nx * ar)} ${n(ay + ny * ar)}L${n(bx + nx * br)} ${n(by + ny * br)}` +
      `L${n(bx - nx * br)} ${n(by - ny * br)}L${n(ax - nx * ar)} ${n(ay - ny * ar)}Z"/>`;
  }
  for (const [x, y, r] of points) out += `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}"/>`;
  return `<g fill="${fill}">${out}</g>`;
}

function person(t) {
  const shoulder = mix(74, 86, t);
  const chest = mix(70, 77, t);
  const waist = mix(76, 54, t);
  const hip = mix(72, 62, t);
  const upper = mix(18, 22, t);
  const fore = mix(14, 16, t);
  const thigh = mix(37, 34, t);
  const jaw = mix(33, 28, t);

  const legs = [-1, 1]
    .map((s) =>
      limb([[s * 34, 345, thigh], [s * 39, 505, 24], [s * 40, 575, 25], [s * 41, 680, 14]], 'url(#skin)') +
      `<path d="M${s * 22} 676h${s * 40}q${s * 10} 26 ${s * 4} 30h${s * -48}z" fill="#30343a"/>`)
    .join('');
  const shorts =
    `<path d="M${n(-hip)} 292Q${n(-hip - 8)} 380 ${n(-hip - 12)} 452L-8 456L0 385L8 456L${n(hip + 12)} 452` +
    `Q${n(hip + 8)} 380 ${n(hip)} 292Z" fill="#2c3440"/>` +
    `<path d="M0 312V385M${n(-hip + 8)} 330L${n(-hip + 2)} 448M${n(hip - 8)} 330L${n(hip - 2)} 448" stroke="#1d242e" stroke-width="2" fill="none"/>`;
  const skinTorso =
    `<path d="M-23 40L-24 66Q-34 82 ${n(-shoulder)} 92L${n(-chest)} 170L${n(chest)} 170L${n(shoulder)} 92` +
    `Q34 82 24 66L23 40Z" fill="url(#skin)"/>` +
    '<path d="M-23 42Q0 76 23 42L23 58Q0 84 -23 58Z" fill="#b97f5f" opacity=".55"/>' +
    '<path d="M-52 97Q-28 94 -8 104M52 97Q28 94 8 104" stroke="#b97f5f" stroke-width="2.5" fill="none" opacity=".7"/>';
  const top =
    `<path d="M-42 82Q-34 140 0 142Q34 140 42 82L58 87Q56 130 ${n(chest)} 152` +
    `Q${n(chest)} 200 ${n(waist)} 246Q${n(waist + 1)} 272 ${n(hip + 2)} 306H${n(-hip - 2)}` +
    `Q${n(-waist - 1)} 272 ${n(-waist)} 246Q${n(-chest)} 200 ${n(-chest)} 152Q-56 130 -58 87Z" fill="url(#shirt)"/>` +
    `<path d="M${n(-chest + 14)} 178Q-32 194 -5 180M${n(chest - 14)} 178Q32 194 5 180" stroke="#4b7d72" stroke-width="3" fill="none" opacity="${n(mix(0.4, 0.9, t))}"/>` +
    `<path d="M${n(-waist + 12)} 262Q0 ${n(mix(292, 268, t))} ${n(waist - 12)} 262" stroke="#4b7d72" stroke-width="2.5" fill="none" opacity="${n(mix(0.8, 0.2, t))}"/>`;
  // 画面の左の腕は下ろし、右の腕でスマホを構える
  const down =
    limb([[-shoulder + 6, 108, upper + 2], [-shoulder - 24, 205, upper - 2], [-shoulder - 25, 225, fore + 2], [-shoulder - 27, 305, 9]], 'url(#skin)') +
    `<ellipse cx="${n(-shoulder - 26)}" cy="326" rx="13" ry="22" fill="#d59f7c"/>`;
  const held =
    limb([[shoulder - 6, 108, upper + 2], [shoulder + 32, 200, upper - 2], [shoulder + 32, 212, fore + 2], [shoulder + 14, 122, 9]], 'url(#skin)') +
    `<rect x="${n(shoulder - 8)}" y="48" width="38" height="76" rx="6" fill="#1b1e22"/>` +
    `<circle cx="${n(shoulder + 2)}" cy="59" r="4.5" fill="#4a5058"/><circle cx="${n(shoulder + 2)}" cy="71" r="4.5" fill="#4a5058"/>` +
    `<path d="M${n(shoulder - 10)} 92h26M${n(shoulder - 10)} 103h26M${n(shoulder - 9)} 114h24" stroke="#d59f7c" stroke-width="10" stroke-linecap="round"/>`;
  const head =
    '<ellipse cx="-38" cy="2" rx="7" ry="12" fill="#cf9875"/><ellipse cx="38" cy="2" rx="7" ry="12" fill="#cf9875"/>' +
    `<path d="M-37 -14Q-38 22 ${-jaw} 32Q-14 55 0 55Q14 55 ${jaw} 32Q38 22 37 -14Q34 -46 0 -48Q-34 -46 -37 -14Z" fill="url(#face)"/>` +
    '<path d="M-39 -4Q-46 -58 -4 -62Q46 -62 39 -4Q36 -22 28 -30Q0 -24 -22 -34Q-34 -26 -39 -4Z" fill="#2a2320"/>' +
    '<path d="M-25 -13Q-16 -18 -8 -13M8 -13Q16 -18 25 -13" stroke="#2a2320" stroke-width="3.6" fill="none" stroke-linecap="round"/>' +
    '<ellipse cx="-16" cy="-3" rx="7" ry="3.6" fill="#fff"/><ellipse cx="16" cy="-3" rx="7" ry="3.6" fill="#fff"/>' +
    '<circle cx="-16" cy="-3" r="3.5" fill="#2b1d16"/><circle cx="16" cy="-3" r="3.5" fill="#2b1d16"/>' +
    '<path d="M-1 0Q-7 17 -6 19Q0 24 6 19" stroke="#b1775a" stroke-width="2.6" fill="none" stroke-linecap="round"/>' +
    '<path d="M-12 34Q0 39 12 34" stroke="#a05a4c" stroke-width="3.6" fill="none" stroke-linecap="round"/>';
  return legs + shorts + skinTorso + down + top + held + head;
}

/** 鏡に映ったジム。カメラをずらしても端が見えないように、広めに描く。 */
function room() {
  const dumbbells = (y) =>
    Array.from({ length: 13 }, (_, i) => {
      const x = -760 + i * 122;
      return (
        `<rect x="${x + 20}" y="${y - 25}" width="46" height="8" fill="#8b9296"/>` +
        `<rect x="${x}" y="${y - 40}" width="26" height="38" rx="5" fill="#3b4247"/>` +
        `<rect x="${x + 60}" y="${y - 40}" width="26" height="38" rx="5" fill="#3b4247"/>`
      );
    }).join('');
  return (
    '<rect x="-1500" y="-1500" width="3000" height="2060" fill="#cfd5d3"/>' +
    '<rect x="-1500" y="-420" width="3000" height="12" fill="#b9c1be"/>' +
    '<path d="M-430 -1500V560M430 -1500V560" stroke="#b4bdba" stroke-width="7"/>' +
    '<rect x="-1500" y="545" width="3000" height="1500" fill="#6d7573"/>' +
    '<path d="M-1500 545H1500" stroke="#565e5c" stroke-width="8"/>' +
    '<path d="M-1500 640H1500M-1500 790H1500M-120 545L-300 1500M120 545L300 1500M-360 545L-900 1500M360 545L900 1500" stroke="#626a68" stroke-width="4"/>' +
    `<rect x="-800" y="298" width="1600" height="12" fill="#59615f"/><rect x="-800" y="428" width="1600" height="12" fill="#59615f"/>${dumbbells(298)}${dumbbells(428)}` +
    '<ellipse cx="0" cy="706" rx="120" ry="16" fill="#3c4341" opacity=".45"/>'
  );
}

/**
 * 1枚分の SVG。camera はカメラのずれ：
 * scale（近さ。1 で頭の高さが約 220px）、deg（傾き）、x・y（顔の位置。画像の幅・高さに対する割合）
 */
export function figureSvg(t, camera, width = 1200, height = 1600) {
  const { scale, deg, x, y } = camera;
  const s = (scale * 2.2 * width) / 1200;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    '<defs>' +
    '<linearGradient id="skin"><stop offset="0" stop-color="#cc9571"/><stop offset=".45" stop-color="#e6b592"/><stop offset="1" stop-color="#c98f6b"/></linearGradient>' +
    '<linearGradient id="face"><stop offset="0" stop-color="#d9a47f"/><stop offset=".5" stop-color="#edc09d"/><stop offset="1" stop-color="#d39c77"/></linearGradient>' +
    '<linearGradient id="shirt"><stop offset="0" stop-color="#5c9185"/><stop offset=".5" stop-color="#7db3a6"/><stop offset="1" stop-color="#588c80"/></linearGradient>' +
    '</defs>' +
    `<g transform="translate(${n(x * width)} ${n(y * height)}) rotate(${deg}) scale(${s.toFixed(3)})">${room()}${person(t)}</g></svg>`
  );
}
