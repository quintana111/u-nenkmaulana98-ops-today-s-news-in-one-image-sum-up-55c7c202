// main.ts — "Today's News in One Image" — Monday 7 December 2026
// Node 22, standard library only. Own PNG encoder (node:zlib) and own 5x7
// bitmap font, written from scratch. No network, no clock, no randomness,
// no file reads at runtime. Output is deterministic: two runs are
// byte-identical. Renders a 1024x1024 newspaper front page to entry.png.
//
// Fit rule (enforced everywhere below): every headline/body/source line is
// measured with the bitmap font against its own panel's inner width BEFORE
// drawing, and word-wrapped (or hard-split) so it fits. drawText additionally
// clips at the panel's right edge, so no line can ever spill into a
// neighbouring panel. Panel B's headline is drawn as three short lines:
// "EIGHT HOSTAGES" / "KILLED IN PAKISTAN" / "MINE ATTACK".

import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";

// ------------------------------------------------------------------ palette
type RGB = readonly [number, number, number];

const CREAM: RGB = [0xf7, 0xf2, 0xe7]; // paper
const NAVY: RGB = [0x1b, 0x2a, 0x4a]; // masthead / rules / skyline
const INK: RGB = [0x00, 0x00, 0x00]; // body text
const RED: RGB = [0xa3, 0x1e, 0x22]; // accent
const SKY: RGB = [0xd8, 0xde, 0xe6]; // illustration sky
const SMOKE: RGB = [0x8f, 0x98, 0xa7]; // smoke plumes

// ------------------------------------------------------------------ canvas
const W = 1024;
const H = 1024;
const px = new Uint8Array(W * H * 3);

function fillCanvas(c: RGB): void {
  for (let i = 0; i < W * H; i++) {
    px[i * 3] = c[0];
    px[i * 3 + 1] = c[1];
    px[i * 3 + 2] = c[2];
  }
}

function setPixel(x: number, y: number, c: RGB): void {
  if (x < 0 || x >= W || y < 0 || y >= H) return;
  const i = (y * W + x) * 3;
  px[i] = c[0];
  px[i + 1] = c[1];
  px[i + 2] = c[2];
}

function fillRect(x: number, y: number, w: number, h: number, c: RGB): void {
  const x0 = Math.max(0, x);
  const y0 = Math.max(0, y);
  const x1 = Math.min(W, x + w);
  const y1 = Math.min(H, y + h);
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const i = (yy * W + xx) * 3;
      px[i] = c[0];
      px[i + 1] = c[1];
      px[i + 2] = c[2];
    }
  }
}

function hline(x: number, y: number, w: number, c: RGB): void {
  fillRect(x, y, w, 1, c);
}

function outlineRect(x: number, y: number, w: number, h: number, c: RGB): void {
  fillRect(x, y, w, 1, c); // top
  fillRect(x, y + h - 1, w, 1, c); // bottom
  fillRect(x, y, 1, h, c); // left
  fillRect(x + w - 1, y, 1, h, c); // right
}

// Filled disc (used for smoke plumes). No people, no figures: skyline only.
function disc(cx: number, cy: number, r: number, c: RGB): void {
  for (let dy = -r; dy <= r; dy++) {
    const dx = Math.floor(Math.sqrt(r * r - dy * dy));
    fillRect(cx - dx, cy + dy, dx * 2 + 1, 1, c);
  }
}

// -------------------------------------------------------------------- font
// 5x7 bitmap font. Each glyph is 7 rows; each row is a 5-bit number,
// bit 4 = leftmost pixel. Character advance is 6px at scale 1
// (5px glyph + 1px gap), so textWidth = len * 6 * scale - scale.
const BLANK_GLYPH: readonly number[] = [0, 0, 0, 0, 0, 0, 0];

const FONT: Record<string, readonly number[]> = {
  " ": [0, 0, 0, 0, 0, 0, 0],
  "!": [4, 4, 4, 4, 4, 0, 4],
  '"': [10, 10, 10, 0, 0, 0, 0],
  "#": [10, 10, 31, 10, 31, 10, 10],
  $: [4, 15, 20, 14, 5, 30, 4],
  "%": [24, 25, 2, 4, 8, 19, 3],
  "&": [12, 18, 20, 8, 21, 18, 13],
  "'": [4, 4, 8, 0, 0, 0, 0],
  "(": [2, 4, 8, 8, 8, 4, 2],
  ")": [8, 4, 2, 2, 2, 4, 8],
  "*": [0, 4, 21, 14, 21, 4, 0],
  "+": [0, 4, 4, 31, 4, 4, 0],
  ",": [0, 0, 0, 0, 12, 4, 8],
  "-": [0, 0, 0, 31, 0, 0, 0],
  ".": [0, 0, 0, 0, 0, 12, 12],
  "/": [1, 2, 2, 4, 8, 8, 16],
  "0": [14, 17, 19, 21, 25, 17, 14],
  "1": [4, 12, 4, 4, 4, 4, 14],
  "2": [14, 17, 1, 6, 8, 16, 31],
  "3": [31, 2, 4, 2, 1, 17, 14],
  "4": [2, 6, 10, 18, 31, 2, 2],
  "5": [31, 16, 30, 1, 1, 17, 14],
  "6": [6, 8, 16, 30, 17, 17, 14],
  "7": [31, 1, 2, 4, 8, 8, 8],
  "8": [14, 17, 17, 14, 17, 17, 14],
  "9": [14, 17, 17, 15, 1, 2, 12],
  ":": [0, 12, 12, 0, 12, 12, 0],
  ";": [0, 12, 12, 0, 12, 4, 8],
  "<": [2, 4, 8, 16, 8, 4, 2],
  "=": [0, 0, 31, 0, 31, 0, 0],
  ">": [8, 4, 2, 1, 2, 4, 8],
  "?": [14, 17, 1, 2, 4, 0, 4],
  "@": [14, 17, 1, 13, 21, 21, 14],
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14],
  D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14],
  J: [1, 1, 1, 1, 17, 17, 14],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 25, 21, 19, 17, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14],
  V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 27, 17],
  X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4],
  Z: [31, 1, 2, 4, 8, 16, 31],
  "[": [14, 8, 8, 8, 8, 8, 14],
  "\\": [16, 8, 8, 4, 2, 2, 1],
  "]": [14, 2, 2, 2, 2, 2, 14],
  "^": [4, 10, 17, 0, 0, 0, 0],
  _: [0, 0, 0, 0, 0, 0, 31],
  "`": [8, 4, 2, 0, 0, 0, 0],
  a: [0, 0, 14, 1, 15, 17, 15],
  b: [16, 16, 22, 25, 17, 17, 30],
  c: [0, 0, 14, 16, 16, 16, 14],
  d: [1, 1, 13, 19, 17, 17, 15],
  e: [0, 0, 14, 17, 31, 16, 14],
  f: [6, 8, 8, 30, 8, 8, 8],
  g: [0, 15, 17, 17, 15, 1, 14],
  h: [16, 16, 22, 25, 17, 17, 17],
  i: [4, 0, 12, 4, 4, 4, 14],
  j: [2, 0, 6, 2, 2, 18, 12],
  k: [16, 16, 18, 20, 24, 20, 18],
  l: [12, 4, 4, 4, 4, 4, 14],
  m: [0, 0, 26, 21, 21, 21, 21],
  n: [0, 0, 22, 25, 17, 17, 17],
  o: [0, 0, 14, 17, 17, 17, 14],
  p: [0, 0, 30, 17, 17, 30, 16],
  q: [0, 0, 13, 19, 17, 15, 1],
  r: [0, 0, 22, 25, 16, 16, 16],
  s: [0, 0, 15, 16, 14, 1, 30],
  t: [8, 8, 30, 8, 8, 9, 6],
  u: [0, 0, 17, 17, 17, 19, 13],
  v: [0, 0, 17, 17, 17, 10, 4],
  w: [0, 0, 17, 17, 21, 21, 10],
  x: [0, 0, 17, 10, 4, 10, 17],
  y: [0, 0, 17, 17, 15, 1, 14],
  z: [0, 0, 31, 2, 4, 8, 31],
  "{": [2, 4, 4, 8, 4, 4, 2],
  "|": [4, 4, 4, 4, 4, 4, 4],
  "}": [8, 4, 4, 2, 4, 4, 8],
  "~": [0, 0, 0, 14, 21, 0, 0],
  "—": [0, 0, 0, 31, 31, 0, 0], // em dash
  "–": [0, 0, 0, 31, 0, 0, 0], // en dash
  "’": [4, 4, 8, 0, 0, 0, 0], // curly apostrophe
};

function glyph(ch: string): readonly number[] {
  return FONT[ch] ?? BLANK_GLYPH;
}

function textWidth(text: string, scale: number): number {
  if (text.length === 0) return 0;
  return text.length * 6 * scale - scale;
}

// Draw text at (x, y). maxX is a hard right edge: any character that would
// cross it is skipped, so text can never spill past its panel.
function drawText(
  text: string,
  x: number,
  y: number,
  scale: number,
  c: RGB,
  maxX: number = W,
): void {
  let cx = x;
  for (const ch of text) {
    const g = glyph(ch);
    if (cx + 5 * scale > maxX) break;
    for (let r = 0; r < 7; r++) {
      const row = g[r] ?? 0;
      if (row === 0) continue;
      for (let col = 0; col < 5; col++) {
        if ((row & (1 << (4 - col))) !== 0) {
          fillRect(cx + col * scale, y + r * scale, scale, scale, c);
        }
      }
    }
    cx += 6 * scale;
  }
}

function drawCentered(
  text: string,
  cx: number,
  y: number,
  scale: number,
  c: RGB,
): void {
  drawText(text, cx - Math.floor(textWidth(text, scale) / 2), y, scale, c);
}

// ------------------------------------------------------------- text fitting
// Word-wrap text to lines that each fit within maxWidth (measured with the
// bitmap font). A single over-long word is hard-split by character.
function wrapText(text: string, scale: number, maxWidth: number): string[] {
  const lines: string[] = [];
  const words = text.split(" ");
  let cur = "";
  const push = (s: string): void => {
    if (s.length > 0) lines.push(s);
  };
  for (const word of words) {
    const trial = cur === "" ? word : cur + " " + word;
    if (textWidth(trial, scale) <= maxWidth) {
      cur = trial;
      continue;
    }
    push(cur);
    cur = word;
    while (textWidth(cur, scale) > maxWidth && cur.length > 1) {
      let cut = 1;
      while (
        cut < cur.length &&
        textWidth(cur.slice(0, cut + 1), scale) <= maxWidth
      ) {
        cut++;
      }
      push(cur.slice(0, cut));
      cur = cur.slice(cut);
    }
  }
  push(cur);
  return lines;
}

// Headline splitter. When `forced` lines are supplied they are used
// verbatim, but each is still measured first and re-wrapped if it would
// ever exceed the panel width. Otherwise the headline is word-wrapped.
function headlineLines(
  text: string,
  scale: number,
  maxWidth: number,
  forced?: readonly string[],
): string[] {
  if (forced !== undefined) {
    const out: string[] = [];
    for (const line of forced) {
      if (textWidth(line, scale) <= maxWidth) out.push(line);
      else out.push(...wrapText(line, scale, maxWidth));
    }
    return out;
  }
  return wrapText(text, scale, maxWidth);
}

// ------------------------------------------------------------------ content
// All news text is verbatim from the DESIGN-SPEC.

const LEAD_HEAD = "ISRAEL SAYS STRIKE KILLED HAMAS MILITARY CHIEF";
const LEAD_DECK =
  "Overnight Gaza strike kills the head of the armed wing, Israel says.";
const LEAD_BODY =
  "The Israeli military said an overnight strike in Gaza killed the head of Hamas's armed wing, the most senior Hamas figure killed since the ceasefire. Prime Minister Benjamin Netanyahu confirmed the strike on Gaza City. Israeli security agencies also reported killing two other Hamas operatives, in Khan Yunis and Gaza City.";
const LEAD_SOURCE = "Sources: Reuters, Associated Press — 7 December 2026";
const LEAD_CAPTION =
  "Smoke rises over Gaza City after the overnight strike.";

const MID_LEFT_HEAD = "SCHUMER TO RETIRE IN 2028 AFTER NEARLY 50 YEARS";
const MID_LEFT_BODY =
  "Senator Chuck Schumer, Democrat of New York, will not seek another term in 2028, closing a career in Congress that has lasted nearly 50 years. The Senate's top Democrat was first elected to the House in 1980 and to the Senate in 1998, and has led his party in the chamber since 2017.";
const MID_LEFT_SOURCE = "Source: The New York Times — 7 December 2026";

const MID_RIGHT_HEAD = "FIRST U.S. MILITARY EXECUTION SINCE 1961";
const MID_RIGHT_BODY =
  "Former Major Nidal Hasan, who killed 13 people at Fort Hood in 2009, was executed on Saturday by a military firing squad in Texas. It was the first execution by the United States military since 1961, and drew both closure and opposition in Fort Hood.";
const MID_RIGHT_SOURCE = "Sources: AP, Reuters — 7 December 2026";

const SMALL_A_HEAD = "BITCOIN SINKS 25% IN FIVE DAYS";
const SMALL_A_BODY =
  "Bitcoin fell to $44,341 on Sunday, down 25.6 percent in five days, while Ether dropped 15.6 percent. New research from Anthropic and OpenAI raised fears that AI models could help attack the encryption guarding everyday online activity.";
const SMALL_A_SOURCE = "Sources: Reuters, Anthropic — 7 December 2026";

const SMALL_B_HEAD = "EIGHT HOSTAGES KILLED IN PAKISTAN MINE ATTACK";
// Panel B is only 280px wide (260px of inner text width). Its headline is
// drawn as exactly these three short measured lines — never wrapped.
const SMALL_B_HEAD_LINES: readonly string[] = [
  "EIGHT HOSTAGES",
  "KILLED IN PAKISTAN",
  "MINE ATTACK",
];
const SMALL_B_BODY =
  "Insurgents killed eight hostages in an attack on the Reko Diq copper mining project in southwestern Pakistan, officials said. The assault targeted one of the world's largest undeveloped copper deposits.";
const SMALL_B_SOURCE = "Sources: Reuters, AP — 7 December 2026";

const SMALL_C_HEAD = "BANK OF JAPAN SET FOR THIRD HIKE THIS YEAR";
const SMALL_C_BODY =
  "The Bank of Japan reportedly plans a third interest-rate rise this year, its first in 37 years. The central bank has raised rates twice already in 2026 as it unwinds decades of ultra-loose policy.";
const SMALL_C_SOURCE = "Source: Reuters — 7 December 2026";

// Exactly 32 one-liners, verbatim. Left column = items 1-16, right = 17-32.
const ALSO_TODAY: readonly string[] = [
  "Gaia releases 2-billion-star map, ESA says",
  "Iran hints at nuclear doctrine shift",
  "Gambia votes as Barrow seeks third term",
  "Hadjar takes maiden F1 pole in Abu Dhabi",
  "Chelsea beat 10-man Liverpool 3-0",
  "Trump pardons Billie Holiday, jazz icon",
  "Hormuz: five tankers on fire, Iran says",
  "Senegal leader visits Bargny victim families",
  "Indonesia death toll rises to 62 in Papua",
  "Three migrants die in Channel in two days",
  "Shark kills surfer in New South Wales",
  "Australia under-16s ban hits 1.5m accounts",
  "Huang grilled in Congress over China chips",
  "China tested satellite missile intercept",
  "US F-16 crashes near Hormuz, pilot rescued",
  "Record December rain floods Japan's Kyushu",
  "UK spy chief: 600,000 Russians killed in Ukraine",
  "El Nino rains kill 34 in Ecuador",
  "Eisenkot coalition talks run to deadline",
  "Houthis threaten Aramco HQ in Riyadh",
  "Ukraine: 12 dead in strikes, Kaniv dam hit",
  "Hezbollah launches campaign to survive",
  "Duterte witness testifies at ICC on killings",
  "Chef dies after NYC subway attack; boy charged",
  "Democrats seek leverage over Iran war",
  "Tunnel blaze in eastern China kills 26",
  "Man arrested at Bondi Beach memorial",
  "Philippines: China fired water cannon at ship",
  "Texas plant spewing carcinogens, tests show",
  "US widens Nvidia chip export controls",
  "Markets: S&P 500 down 1.47%, Nasdaq down 2.37%",
  "Gold $3,783, up 0.33%; Brent $91.63",
];

const FOOTER =
  "All stories dated 7 December 2026. Sources named on each story. — The Monday Desk";

// ------------------------------------------------------------------ layout
function drawMasthead(): void {
  drawCentered("THE MONDAY DESK", 512, 16, 5, NAVY);
  drawCentered("MONDAY 7 DECEMBER 2026", 512, 64, 2, RED);
  hline(40, 104, 944, NAVY);
  hline(40, 107, 944, NAVY);
}

// City skyline silhouette with rising smoke plumes. Buildings only —
// no people, no human figures. Box x 640-984, y 118-360; baseline y 356.
function drawSkylineBox(): void {
  // Sky.
  fillRect(641, 119, 342, 240, SKY);

  // Buildings: [x, width, top]. Baseline is y 356.
  const buildings: ReadonlyArray<readonly [number, number, number]> = [
    [648, 40, 282],
    [692, 34, 242],
    [730, 46, 302],
    [780, 38, 222],
    [822, 44, 266],
    [870, 36, 236],
    [910, 40, 292],
    [954, 28, 312],
  ];
  for (const [bx, bw, top] of buildings) {
    fillRect(bx, top, bw, 356 - top, NAVY);
    // Lit windows: small cream dots in a grid on each building.
    for (let wx = bx + 6; wx + 3 <= bx + bw - 4; wx += 10) {
      for (let wy = top + 8; wy + 4 <= 352; wy += 12) {
        fillRect(wx, wy, 3, 4, CREAM);
      }
    }
  }
  // Antenna on the tallest tower.
  fillRect(798, 204, 2, 18, NAVY);
  fillRect(792, 206, 14, 2, NAVY);
  // Ground line.
  fillRect(642, 356, 340, 2, NAVY);

  // Smoke plumes: overlapping grey discs rising and drifting right.
  // [cx, cy, radius]
  const plume1: ReadonlyArray<readonly [number, number, number]> = [
    [758, 306, 13],
    [766, 286, 16],
    [754, 264, 19],
    [766, 240, 21],
    [756, 216, 18],
    [766, 194, 13],
  ];
  const plume2: ReadonlyArray<readonly [number, number, number]> = [
    [884, 322, 9],
    [892, 302, 12],
    [884, 282, 13],
    [892, 262, 10],
  ];
  for (const [cx, cy, r] of plume1) disc(cx, cy, r, SMOKE);
  for (const [cx, cy, r] of plume2) disc(cx, cy, r, SMOKE);

  outlineRect(640, 118, 344, 242, NAVY);
  drawText(LEAD_CAPTION, 640, 372, 1, INK, 984);
}

function drawLead(): void {
  // Headline, scale 3, left text column x 40-620 (inner width 580).
  const headLines = headlineLines(LEAD_HEAD, 3, 580);
  let y = 122;
  for (const ln of headLines) {
    drawText(ln, 40, y, 3, NAVY, 620);
    y += 26;
  }
  // Deck.
  drawText(LEAD_DECK, 40, 186, 1, NAVY, 620);
  // Body, wrapped to the column width.
  const bodyLines = wrapText(LEAD_BODY, 1, 580);
  let by = 204;
  for (const ln of bodyLines) {
    drawText(ln, 40, by, 1, INK, 620);
    by += 11;
  }
  drawText(LEAD_SOURCE, 40, by + 8, 1, RED, 620);
  drawSkylineBox();
}

function drawMidPanel(
  x: number,
  head: string,
  body: string,
  source: string,
): void {
  outlineRect(x, 408, 462, 190, NAVY);
  const tx = x + 12;
  const tw = 438;
  const headLines = headlineLines(head, 2, tw);
  let y = 428;
  for (const ln of headLines) {
    drawText(ln, tx, y, 2, NAVY, tx + tw);
    y += 18;
  }
  fillRect(tx, y + 4, 64, 3, RED);
  const bodyLines = wrapText(body, 1, tw);
  let by = y + 16;
  for (const ln of bodyLines) {
    drawText(ln, tx, by, 1, INK, tx + tw);
    by += 11;
  }
  drawText(source, tx, by + 8, 1, RED, tx + tw);
}

function drawMidRow(): void {
  drawMidPanel(40, MID_LEFT_HEAD, MID_LEFT_BODY, MID_LEFT_SOURCE);
  drawMidPanel(522, MID_RIGHT_HEAD, MID_RIGHT_BODY, MID_RIGHT_SOURCE);
}

function drawSmallPanel(
  x: number,
  w: number,
  head: string,
  forced: readonly string[] | undefined,
  body: string,
  source: string,
): void {
  outlineRect(x, 608, w, 150, NAVY);
  const tx = x + 10;
  const tw = w - 20;
  const headLines = headlineLines(head, 2, tw, forced);
  let y = 620;
  for (const ln of headLines) {
    drawText(ln, tx, y, 2, NAVY, tx + tw);
    y += 18;
  }
  fillRect(tx, y + 4, 48, 3, RED);
  const bodyLines = wrapText(body, 1, tw);
  let by = y + 14;
  for (const ln of bodyLines) {
    drawText(ln, tx, by, 1, INK, tx + tw);
    by += 10;
  }
  drawText(source, tx, by + 8, 1, RED, tx + tw);
}

function drawSmallRow(): void {
  drawSmallPanel(40, 320, SMALL_A_HEAD, undefined, SMALL_A_BODY, SMALL_A_SOURCE);
  drawSmallPanel(
    372,
    280,
    SMALL_B_HEAD,
    SMALL_B_HEAD_LINES,
    SMALL_B_BODY,
    SMALL_B_SOURCE,
  );
  drawSmallPanel(664, 320, SMALL_C_HEAD, undefined, SMALL_C_BODY, SMALL_C_SOURCE);
}

function drawAlsoToday(): void {
  // Band y 768-958. Header at y 769 (1px below the top border), rule at
  // y 784, rows start at y 786 with 11px pitch: 16 rows end at y 958,
  // exactly at the bottom border, with no row clipped by it.
  outlineRect(40, 768, 944, 191, NAVY);
  drawText("ALSO TODAY", 52, 769, 2, NAVY, 972);
  hline(52, 784, 920, NAVY);
  for (let i = 0; i < 16; i++) {
    const ry = 786 + i * 11;
    // Left column (items 1-16).
    fillRect(48, ry + 1, 4, 4, RED);
    drawText(ALSO_TODAY[i] as string, 58, ry, 1, INK, 502);
    // Right column (items 17-32).
    fillRect(530, ry + 1, 4, 4, RED);
    drawText(ALSO_TODAY[i + 16] as string, 540, ry, 1, INK, 984);
  }
}

function drawFooter(): void {
  drawCentered(FOOTER, 512, 984, 1, NAVY);
}

// --------------------------------------------------------------------- PNG
const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) {
    c = CRC_TABLE[(c ^ byte) & 0xff] as number ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([len, typeAndData, crc]);
}

function encodePNG(): Buffer {
  const stride = 1 + W * 3;
  const raw = Buffer.alloc(H * stride);
  for (let y = 0; y < H; y++) {
    raw[y * stride] = 0; // filter type: none
    // Buffer.set / subarray — Uint8Array has no .copy.
    raw.set(px.subarray(y * W * 3, (y + 1) * W * 3), y * stride + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour RGB
  ihdr[10] = 0; // compression method
  ihdr[11] = 0; // filter method
  ihdr[12] = 0; // interlace method
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ------------------------------------------------------------------ output
// Resolution order: MAKEFUN_OUTPUT_DIR (join entry.png) -> OUTPUT_PATH
// (file path) -> argv[2] (existing dir -> join entry.png, else file path)
// -> default /output/entry.png. Paths are resolved verbatim with
// path.resolve() (relative against process.cwd(), absolute stays absolute).
// Never writes into the repo directory.
function resolveOutputPath(): string {
  const outDir = process.env.MAKEFUN_OUTPUT_DIR;
  if (outDir !== undefined && outDir !== "") {
    return path.resolve(outDir, "entry.png");
  }
  const outPath = process.env.OUTPUT_PATH;
  if (outPath !== undefined && outPath !== "") {
    return path.resolve(outPath);
  }
  const arg = process.argv[2];
  if (arg !== undefined && arg !== "") {
    const resolved = path.resolve(arg);
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
      return path.join(resolved, "entry.png");
    }
    return resolved;
  }
  return path.resolve("/output/entry.png");
}

// -------------------------------------------------------------------- main
function main(): void {
  fillCanvas(CREAM);
  drawMasthead();
  drawLead();
  hline(40, 402, 944, NAVY);
  drawMidRow();
  hline(40, 602, 944, NAVY);
  drawSmallRow();
  drawAlsoToday();
  hline(40, 964, 944, NAVY);
  drawFooter();
  const png = encodePNG();
  const out = resolveOutputPath();
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, png);
}

main();
