/**
 * Rebuild favicons, PWA icons, the transparent mark, and social images
 * from assets/brand/source. Paths in the source SVGs are copied, not redrawn.
 *
 * resvg loads Mulish[wght].ttf but keeps the default ExtraLight master and
 * ignores font-weight, so wordmark and tagline outlines are instantiated
 * with fontkit (wght 1000 and 700) and rasterized as paths. System fonts
 * are never consulted.
 *
 * Usage: node scripts/build-icons.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openSync } from "fontkit";
import sharp from "sharp";
import pngToIco from "png-to-ico";
import { Resvg } from "@resvg/resvg-js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceDir = path.join(root, "assets/brand/source");
const fontPath = path.join(root, "scripts/fonts/Mulish[wght].ttf");

const NAVY = "#010517";
const BLUE = "#01B0FF";
const CREAM = "#FFF9EF";
const SLATE = "#475569";

const OG = {
  width: 1200,
  height: 630,
  icon: 200,
  wordSize: 112,
  tagSize: 32,
  domainSize: 22,
  gapIcon: 44,
  gapBelow: 40,
  gapLines: 16,
  minMargin: 120,
};

const read = (name) => fs.readFileSync(path.join(sourceDir, name), "utf8");

function extractPaths(svg) {
  const paths = svg.match(/<path\b[^>]*\/>/g);
  if (!paths || paths.length !== 3) {
    throw new Error(`Expected 3 mark paths, found ${paths ? paths.length : 0}`);
  }
  return paths;
}

function transparentMark(markSvg) {
  const stripped = markSvg.replace(/\r?\n\s*<rect\b[^>]*fill="#FFF9EF"[^>]*\/>/, "");
  if (stripped === markSvg || stripped.includes("#FFF9EF")) {
    throw new Error("Could not remove the cream background rect from icon-mark.svg");
  }
  return stripped.replace(
    "ZakatDay flat Cupped hands and coin on cream",
    "ZakatDay flat Cupped hands and coin"
  );
}

function fullBleedSvg(markSvg) {
  const paths = extractPaths(markSvg).join("\n  ");
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${NAVY}"/>
  <g transform="translate(256 256) scale(0.8) translate(-256 -256)">
  ${paths}
  </g>
</svg>
`;
}

function innerSvg(svg) {
  return svg.replace(/^[\s\S]*?<svg\b[^>]*>/, "").replace(/<\/svg>\s*$/, "");
}

async function raster(svg, width, height = width) {
  return sharp(Buffer.from(svg)).resize(width, height, { fit: "fill" }).png().toBuffer();
}

async function rasterOpaque(svg, size) {
  return sharp(Buffer.from(svg))
    .resize(size, size, { fit: "fill" })
    .flatten({ background: NAVY })
    .png()
    .toBuffer();
}

function advanceOf(font, text) {
  let width = 0;
  for (const ch of text) width += font.glyphForCodePoint(ch.codePointAt(0)).advanceWidth;
  return width;
}

function loadFaces() {
  const variable = openSync(fontPath);
  const axis = variable.variationAxes && variable.variationAxes.wght;
  if (!axis || axis.max < 1000 || axis.min > 700) {
    throw new Error("Mulish variable font is missing a wght axis that covers 700 and 1000");
  }
  const regular = variable.getVariation({ wght: 400 });
  const bold = variable.getVariation({ wght: 700 });
  const black = variable.getVariation({ wght: 1000 });
  const regularH = advanceOf(regular, "H");
  const boldH = advanceOf(bold, "H");
  const blackH = advanceOf(black, "H");
  if (!(blackH > boldH && boldH > regularH)) {
    throw new Error(
      `Mulish weight axis did not instantiate (H advances ${regularH}, ${boldH}, ${blackH})`
    );
  }
  return { bold, black };
}

/* Outlines for one line. letter-spacing is added between characters only. */
function outlineRuns(font, runs, size, trackingEm) {
  const scale = size / font.unitsPerEm;
  const tracking = trackingEm * size;
  const chars = [];
  for (const run of runs) {
    for (const ch of run.text) chars.push({ ch, fill: run.fill });
  }

  let x = 0;
  const paths = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  chars.forEach((item, index) => {
    const glyph = font.glyphForCodePoint(item.ch.codePointAt(0));
    const box = glyph.path.bbox;
    if (box && box.maxX > box.minX && box.maxY > box.minY) {
      minX = Math.min(minX, x + box.minX * scale);
      maxX = Math.max(maxX, x + box.maxX * scale);
      minY = Math.min(minY, -box.maxY * scale);
      maxY = Math.max(maxY, -box.minY * scale);
    }
    const d = glyph.path.toSVG();
    if (d) {
      paths.push(
        `<path d="${d}" transform="translate(${x} 0) scale(${scale} ${-scale})" fill="${item.fill}"/>`
      );
    }
    x += glyph.advanceWidth * scale;
    if (index < chars.length - 1) x += tracking;
  });

  if (!Number.isFinite(minX)) throw new Error("Text outline produced no ink");
  return { paths: paths.join("\n"), minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

function place(run, left, top) {
  const tx = left - run.minX;
  const ty = top - run.minY;
  return `<g transform="translate(${tx.toFixed(3)} ${ty.toFixed(3)})">\n${run.paths}\n</g>`;
}

function socialSvg(tileSvg, faces) {
  const word = outlineRuns(
    faces.black,
    [
      { text: "Zakat", fill: BLUE },
      { text: "Day", fill: NAVY },
    ],
    OG.wordSize,
    -0.02
  );
  const tagline = outlineRuns(
    faces.bold,
    [{ text: "Free, private Zakat calculator", fill: SLATE }],
    OG.tagSize,
    0
  );
  const domain = outlineRuns(faces.bold, [{ text: "zakatday.cc", fill: BLUE }], OG.domainSize, 0);

  const lockupW = OG.icon + OG.gapIcon + word.width;
  const lockupH = Math.max(OG.icon, word.height);
  const blockW = Math.max(lockupW, tagline.width, domain.width);
  const blockH = lockupH + OG.gapBelow + tagline.height + OG.gapLines + domain.height;
  const marginX = (OG.width - blockW) / 2;
  const marginY = (OG.height - blockH) / 2;

  if (marginX < OG.minMargin || marginY < OG.minMargin) {
    throw new Error(
      `Social image margins are ${marginX.toFixed(1)} x ${marginY.toFixed(1)}, need ≥ ${OG.minMargin}`
    );
  }

  const lockupLeft = (OG.width - lockupW) / 2;
  const lockupTop = marginY;
  const iconX = lockupLeft;
  const iconY = lockupTop + (lockupH - OG.icon) / 2;
  const wordX = iconX + OG.icon + OG.gapIcon;
  const wordY = lockupTop + (lockupH - word.height) / 2;
  const tagY = lockupTop + lockupH + OG.gapBelow;
  const domainY = tagY + tagline.height + OG.gapLines;

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${OG.width}" height="${OG.height}" viewBox="0 0 ${OG.width} ${OG.height}">
  <rect width="${OG.width}" height="${OG.height}" fill="${CREAM}"/>
  <svg x="${iconX.toFixed(3)}" y="${iconY.toFixed(3)}" width="${OG.icon}" height="${OG.icon}" viewBox="0 0 512 512">
    ${innerSvg(tileSvg)}
  </svg>
  ${place(word, wordX, wordY)}
  ${place(tagline, (OG.width - tagline.width) / 2, tagY)}
  ${place(domain, (OG.width - domain.width) / 2, domainY)}
</svg>
`;

  return { svg, marginX, marginY, blockW, blockH };
}

function renderSocial(svg) {
  const resvg = new Resvg(svg, {
    font: { loadSystemFonts: false },
    fitTo: { mode: "width", value: OG.width },
    shapeRendering: 2,
  });
  const rendered = resvg.render();
  if (rendered.width !== OG.width || rendered.height !== OG.height) {
    throw new Error(`Social image rendered at ${rendered.width}x${rendered.height}`);
  }
  return rendered.asPng();
}

async function assertSquare(png, size, { transparentCorner }) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== size || info.height !== size) {
    throw new Error(`Expected ${size}x${size}, got ${info.width}x${info.height}`);
  }
  const pixel = (x, y) => {
    const i = (y * info.width + x) * 4;
    return [data[i], data[i + 1], data[i + 2], data[i + 3]];
  };
  const corner = pixel(0, 0);
  if (transparentCorner && corner[3] !== 0) {
    throw new Error(`${size}px corner is opaque (alpha ${corner[3]})`);
  }
  if (!transparentCorner) {
    const navy = corner[0] === 1 && corner[1] === 5 && corner[2] === 23 && corner[3] === 255;
    if (!navy) throw new Error(`${size}px corner is ${corner.join(",")}, expected opaque navy`);
  }
  return pixel;
}

function assertIco(buf) {
  if (buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) {
    throw new Error("favicon.ico header is not an icon");
  }
  const count = buf.readUInt16LE(4);
  const sizes = [];
  for (let i = 0; i < count; i++) sizes.push(buf.readUInt8(6 + i * 16));
  if (sizes.join(",") !== "16,32,48") {
    throw new Error(`favicon.ico sizes are ${sizes.join(",")}, expected 16,32,48`);
  }
}

const write = (rel, data) => {
  const dest = path.join(root, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, data);
  console.log(`wrote ${rel}`);
};

const tile = read("icon-tile.svg");
const mark = read("icon-mark.svg");
const icon16 = read("icon-16.svg");
const logo = transparentMark(mark);
const bleed = fullBleedSvg(mark);
const faces = loadFaces();
const social = socialSvg(tile, faces);

const png16 = await raster(icon16, 16);
const png32 = await raster(tile, 32);
const png48 = await raster(tile, 48);
const png180 = await rasterOpaque(bleed, 180);
const png192 = await raster(tile, 192);
const png512 = await raster(tile, 512);
const pngMask = await rasterOpaque(bleed, 512);
const pngLogo = await raster(logo, 512);
const socialPng = renderSocial(social.svg);
const ico = await pngToIco([png16, png32, png48]);

await assertSquare(png16, 16, { transparentCorner: true });
await assertSquare(png32, 32, { transparentCorner: true });
await assertSquare(png192, 192, { transparentCorner: true });
await assertSquare(png512, 512, { transparentCorner: true });
await assertSquare(png180, 180, { transparentCorner: false });
await assertSquare(pngMask, 512, { transparentCorner: false });
await assertSquare(pngLogo, 512, { transparentCorner: true });
assertIco(ico);

const socialMeta = await sharp(socialPng).metadata();
if (socialMeta.width !== 1200 || socialMeta.height !== 630) {
  throw new Error(`Social PNG is ${socialMeta.width}x${socialMeta.height}`);
}

write("favicon.svg", tile);
write("favicon.ico", ico);
write("assets/icons/favicon-16x16.png", png16);
write("assets/icons/favicon-32x32.png", png32);
write("assets/icons/apple-touch-icon.png", png180);
write("assets/icons/icon-192.png", png192);
write("assets/icons/icon-512.png", png512);
write("assets/icons/icon-512-maskable.png", pngMask);
write("assets/brand/logo.svg", logo);
write("assets/brand/logo-512.png", pngLogo);
write("assets/og/og-image.png", socialPng);
write("assets/og/twitter-card.png", socialPng);

console.log(
  `social margins ${social.marginX.toFixed(1)}px horizontal, ${social.marginY.toFixed(1)}px vertical`
);
