// Draws the extension icon (icons/icon-<size>.png) from shapes, with no image tools or font files:
// a green tile, white scanner brackets in the corners and the kanji 読 ("read") in white.
// Deterministic; rerun after changing the shapes: node tools/icons.mjs (from extension/).
//
// The 読 outline is the glyph from Noto Sans JP Black (© 2014-2021 Adobe, SIL Open Font License 1.1,
// https://github.com/notofonts/noto-cjk), extracted with fontTools as an SVG path in font units
// (1000 per em, y up).
import {mkdir, writeFile} from "node:fs/promises";
import {crc32, deflateSync} from "node:zlib";

const GREEN = [21, 128, 61], WHITE = [255, 255, 255];

const YOMU = "M691 330V69C691 -49 712 -90 812 -90C830 -90 851 -90 870 -90C948 -90 981 -48 992 107C957 116 899 138 874 160"
  + "C872 51 868 35 855 35C851 35 841 35 837 35C826 35 825 38 825 70V330ZM71 546V438H355V546ZM77 826V718H352V826Z"
  + "M71 408V300H355V408ZM25 689V576H386V689ZM67 267V-80H184V-42H358V2C384 -27 412 -70 424 -99C614 -17 639 124 645 331"
  + "H513V369H826V279H960V481H385V279H509C502 156 480 77 358 26V267ZM596 856V789H401V672H596V631H434V515H921V631H740"
  + "V672H951V789H740V856ZM184 155H240V70H184Z";

/** Shapes in a 128 x 128 design space, bottom to top. */
const roundedRect = (x0, y0, x1, y1, r) => (x, y) => {
  const dx = Math.max(x0 + r - x, 0, x - (x1 - r)), dy = Math.max(y0 + r - y, 0, y - (y1 - r));
  return x >= x0 && x <= x1 && y >= y0 && y <= y1 && dx * dx + dy * dy <= r * r;
};
/** Lines of `width` with round ends and joins (the union of capsules around each segment). */
const strokes = (segments, width) => (x, y) => segments.some(([ax, ay, bx, by]) => {
  const vx = bx - ax, vy = by - ay;
  const t = Math.min(Math.max(((x - ax) * vx + (y - ay) * vy) / (vx * vx + vy * vy), 0), 1);
  return (x - ax - t * vx) ** 2 + (y - ay - t * vy) ** 2 <= (width / 2) ** 2;
});
/** Corner brackets inset `inset` from the tile edge, each arm `arm` long. */
function brackets(inset, arm) {
  const a = inset, b = 128 - inset, segments = [];
  for (const [cx, cy, sx, sy] of [[a, a, 1, 1], [b, a, -1, 1], [b, b, -1, -1], [a, b, 1, -1]])
    segments.push([cx, cy, cx + sx * arm, cy], [cx, cy, cx, cy + sy * arm]);
  return segments;
}
/** An SVG path (M, L, H, V, C, Z) as polygons; cubic curves flattened into `steps` lines. */
function polygons(d, steps = 12) {
  const tokens = d.match(/[MLHVCZ]|-?\d*\.?\d+/g), out = [];
  let i = 0, x = 0, y = 0, polygon = null;
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    const command = tokens[i++];
    if (command === "M") {polygon = [[x = num(), y = num()]]; out.push(polygon);}
    else if (command === "L") polygon.push([x = num(), y = num()]);
    else if (command === "H") polygon.push([x = num(), y]);
    else if (command === "V") polygon.push([x, y = num()]);
    else if (command === "C") {
      const [x1, y1, x2, y2, x3, y3] = [num(), num(), num(), num(), num(), num()];
      for (let k = 1; k <= steps; k++) {
        const t = k / steps, u = 1 - t;
        polygon.push([u ** 3 * x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t ** 3 * x3,
          u ** 3 * y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t ** 3 * y3]);
      }
      x = x3; y = y3;
    } else if (command !== "Z") throw new Error(`Unsupported path command ${command}`);
  }
  return out;
}
/** A glyph outline (font units, y up) scaled by `size` / 1000 and centred on (cx, cy); nonzero fill. */
function glyph(d, size, cx, cy) {
  const font = polygons(d), all = font.flat();
  const [minX, maxX] = [Math.min(...all.map(p => p[0])), Math.max(...all.map(p => p[0]))];
  const [minY, maxY] = [Math.min(...all.map(p => p[1])), Math.max(...all.map(p => p[1]))];
  const s = size / 1000, mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
  const edges = font.flatMap(polygon => polygon.map((p, k) => {
    const q = polygon[(k + 1) % polygon.length];
    return [cx + (p[0] - mx) * s, cy - (p[1] - my) * s, cx + (q[0] - mx) * s, cy - (q[1] - my) * s];
  }));
  const box = [cx - (maxX - minX) * s / 2, cy - (maxY - minY) * s / 2, cx + (maxX - minX) * s / 2, cy + (maxY - minY) * s / 2];
  return (x, y) => {
    if (x < box[0] || x > box[2] || y < box[1] || y > box[3]) return false;
    let winding = 0;
    for (const [ax, ay, bx, by] of edges) {
      const side = (bx - ax) * (y - ay) - (x - ax) * (by - ay);
      if (ay <= y && by > y && side > 0) winding++;
      else if (by <= y && ay > y && side < 0) winding--;
    }
    return winding !== 0;
  };
}
const layers = [
  [GREEN, roundedRect(0, 0, 128, 128, 24)],
  [WHITE, strokes(brackets(14, 24), 8)],
  [WHITE, glyph(YOMU, 70, 64, 64)],
];

/** `pad` pixels of transparent margin on each side (the store wants 96 px of art in the 128 px icon). */
function png(size, pad = 0) {
  const samples = 8, rows = [];
  for (let py = 0; py < size; py++) {
    const row = [0];  // PNG filter type 0 per row
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < samples; sy++) for (let sx = 0; sx < samples; sx++) {
        const art = size - 2 * pad;
        const x = (px - pad + (sx + .5) / samples) * 128 / art, y = (py - pad + (sy + .5) / samples) * 128 / art;
        let color = null;
        for (const [fill, inside] of layers) if (inside(x, y)) color = fill;
        if (color) {r += color[0]; g += color[1]; b += color[2]; a++;}
      }
      // Average over covered samples (no dark fringe), alpha from coverage.
      row.push(...(a ? [r / a, g / a, b / a].map(Math.round) : [0, 0, 0]), Math.round(255 * a / samples ** 2));
    }
    rows.push(...row);
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), 8 + data.length);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header.set([8, 6, 0, 0, 0], 8);  // 8-bit RGBA
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.from(rows), {level: 9})), chunk("IEND", Buffer.alloc(0))]);
}

await mkdir("icons", {recursive: true});
for (const size of [16, 32, 48]) await writeFile(`icons/icon-${size}.png`, png(size));
await writeFile("icons/icon-128.png", png(128, 16));
console.log("Wrote icons/icon-{16,32,48,128}.png");
