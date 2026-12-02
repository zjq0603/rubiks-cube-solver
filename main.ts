// Rubik's Cube solver for make.fun's rubiks-cube-solver-01: a Kociemba two-phase search run on three
// orientations of the cube, followed by an IDA* tightening pass that tries to prove a shorter solution
// optimal. All budgets are counted in search nodes, never in wall-clock time, so two runs of this program
// on the same set write byte-identical answers.
//
// Input:  <input>/<id>/cube.txt   a 54-letter facelet string (Kociemba order U, R, F, D, L, B)
// Output: <output>/<id>/solution.txt   space-separated moves in the half-turn metric
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
// Corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR (the subject's order).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Cubie state kept as four small arrays; a move application is a gather with precomputed tables.
const CP_MOVE = [], CO_ADD = [], EP_MOVE = [], EO_ADD = [];
for (let face = 0; face < 6; face++) {
  let cur = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  for (let p = 0; p < 3; p++) {
    const b = BASIC[face];
    const ncp = new Int8Array(8), nco = new Int8Array(8), nep = new Int8Array(12), neo = new Int8Array(12);
    for (let i = 0; i < 8; i++) { ncp[i] = cur.cp[b.cp[i]]; nco[i] = (cur.co[b.cp[i]] + b.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { nep[i] = cur.ep[b.ep[i]]; neo[i] = (cur.eo[b.ep[i]] + b.eo[i]) % 2; }
    CP_MOVE.push(ncp); CO_ADD.push(nco); EP_MOVE.push(nep); EO_ADD.push(neo);
    cur = { cp: Array.from(ncp), co: Array.from(nco), ep: Array.from(nep), eo: Array.from(neo) };
  }
}

const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Int8Array(8), co = new Int8Array(8), ep = new Int8Array(12), eo = new Int8Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === s[CORNER_FACELET[i][(ori + 1) % 3]] && cc[2] === s[CORNER_FACELET[i][(ori + 2) % 3]]);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b), o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------- coordinates
const CNK = [];
for (let n = 0; n <= 12; n++) { CNK.push([]); for (let k = 0; k <= 12; k++) CNK[n].push(n < k ? 0 : k === 0 || k === n ? 1 : 0); }
for (let n = 2; n <= 12; n++) for (let k = 1; k < n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

const getTwist = (co) => { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + co[i]; return v; };
const getFlip = (eo) => { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + eo[i]; return v; };

// Permutation index of the tracked cubies (ids lo..hi) inside a permutation array:
// combination of the positions they occupy times their factorial permutation index.
function permGet(perm, lo, hi, fromEnd) {
  const n = perm.length, cnt = hi - lo + 1;
  const our = new Int8Array(cnt);
  let a = 0, x = 0;
  if (fromEnd) {
    for (let j = n - 1; j >= 0; j--) if (perm[j] >= lo && perm[j] <= hi) { a += CNK[n - 1 - j][x + 1]; our[cnt - 1 - x] = perm[j]; x++; }
  } else {
    for (let j = 0; j < n; j++) if (perm[j] >= lo && perm[j] <= hi) { a += CNK[j][x + 1]; our[x] = perm[j]; x++; }
  }
  let b = 0;
  for (let j = cnt - 1; j > 0; j--) {
    let k = 0;
    while (our[j] !== lo + j) { // rotate our[0..j] left until the wanted cubie lands at j
      const t = our[0]; for (let i = 0; i < j; i++) our[i] = our[i + 1]; our[j] = t; k++;
    }
    b = (j + 1) * b + k;
  }
  return a * FACT[cnt] + b;
}
function permSet(perm, lo, hi, fromEnd, index) {
  const n = perm.length, cnt = hi - lo + 1;
  const our = new Int8Array(cnt);
  for (let i = 0; i < cnt; i++) our[i] = lo + i;
  let b = index % FACT[cnt], a = (index / FACT[cnt]) | 0;
  for (let j = 1; j < cnt; j++) {
    let k = b % (j + 1); b = ((b / (j + 1)) | 0);
    while (k-- > 0) { const t = our[j]; for (let i = j; i > 0; i--) our[i] = our[i - 1]; our[0] = t; }
  }
  perm.fill(-1);
  let x = cnt - 1;
  if (fromEnd) {
    for (let j = 0; j < n; j++) { const c = CNK[n - 1 - j][x + 1]; if (a - c >= 0) { perm[j] = our[cnt - 1 - x]; a -= c; x--; } }
  } else {
    for (let j = n - 1; j >= 0; j--) { const c = CNK[j][x + 1]; if (a - c >= 0) { perm[j] = our[x]; a -= c; x--; } }
  }
}

const COORD = {
  twist: {
    get: (c) => getTwist(c.co),
    set: (c, v) => { let p = 0; for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; v = (v / 3) | 0; p += c.co[i]; } c.co[7] = (3 - (p % 3)) % 3; },
  },
  flip: {
    get: (c) => getFlip(c.eo),
    set: (c, v) => { let p = 0; for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; v = (v / 2) | 0; p += c.eo[i]; } c.eo[11] = (2 - (p % 2)) % 2; },
  },
  frtobr: { get: (c) => permGet(c.ep, 8, 11, true), set: (c, v) => permSet(c.ep, 8, 11, true, v) },
  urftodlf: { get: (c) => permGet(c.cp, 0, 5, false), set: (c, v) => permSet(c.cp, 0, 5, false, v) },
  urtoul: { get: (c) => permGet(c.ep, 0, 2, false), set: (c, v) => permSet(c.ep, 0, 2, false, v) },
  ubtodf: { get: (c) => permGet(c.ep, 3, 5, false), set: (c, v) => permSet(c.ep, 3, 5, false, v) },
  urtodf: { get: (c) => permGet(c.ep, 0, 5, false), set: (c, v) => permSet(c.ep, 0, 5, false, v) },
  cornerperm: {
    get: (c) => { let v = 0; for (let i = 0; i < 8; i++) { let k = 0; for (let j = i + 1; j < 8; j++) if (c.cp[j] < c.cp[i]) k++; v += k * FACT[7 - i]; } return v; },
    set: (c, v) => {
      const avail = [0, 1, 2, 3, 4, 5, 6, 7];
      for (let i = 0; i < 8; i++) { const k = (v / FACT[7 - i]) | 0; v %= FACT[7 - i]; c.cp[i] = avail.splice(k, 1)[0]; }
    },
  },
};
const cornerParity = (cp) => { let s = 0; for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if (cp[j] < cp[i]) s++; return s % 2; };

// ---------------------------------------------------------------- tables
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE1 = 495, N_SLICE2 = 24, N_FRTOBR = 11880;
const N_URF = 20160, N_URTODF_FULL = 665280, N_CP = 40320;
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
const NEXT1 = [], NEXT2 = [];
for (let last = 0; last < 7; last++) {
  const a = [], b = [];
  for (let face = 0; face < 6; face++) {
    if (last !== 6 && (face === last || face === last - 3)) continue;
    for (let p = 0; p < 3; p++) a.push(face * 3 + p);
  }
  for (const m of MOVES2) { const f = (m / 3) | 0; if (last === 6 || (f !== last && f !== last - 3)) b.push(m); }
  NEXT1.push(Int8Array.from(a)); NEXT2.push(Int8Array.from(b));
}

const T = {};
function moveTable(coordName, size) {
  const table = new Int32Array(size * 18);
  const cube = { cp: new Int8Array(8), co: new Int8Array(8), ep: new Int8Array(12), eo: new Int8Array(12) };
  const nc = { cp: new Int8Array(8), co: new Int8Array(8), ep: new Int8Array(12), eo: new Int8Array(12) };
  const coord = COORD[coordName];
  for (let i = 0; i < size; i++) {
    coord.set(cube, i);
    for (let m = 0; m < 18; m++) {
      const cpm = CP_MOVE[m], cam = CO_ADD[m], epm = EP_MOVE[m], eam = EO_ADD[m];
      for (let k = 0; k < 8; k++) { const f = cpm[k]; nc.cp[k] = cube.cp[f]; nc.co[k] = (cube.co[f] + cam[k]) % 3; }
      for (let k = 0; k < 12; k++) { const f = epm[k]; nc.ep[k] = cube.ep[f]; nc.eo[k] = (cube.eo[f] + eam[k]) % 2; }
      table[i * 18 + m] = coord.get(nc);
    }
  }
  return table;
}
function bfsSingle(size, moveTab, moves) {
  const table = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let qh = 0, qt = 0;
  table[0] = 0; queue[qt++] = 0;
  while (qh < qt) {
    const i = queue[qh++], d = table[i] + 1, base = i * 18;
    for (const m of moves) {
      const j = moveTab[base + m];
      if (table[j] === 255) { table[j] = d; queue[qt++] = j; }
    }
  }
  return table;
}
function bfsPair(sizeA, sizeB, moveA, moveB) {
  const size = sizeA * sizeB;
  const table = new Uint8Array(size).fill(255);
  const qa = new Int32Array(size), qb = new Int32Array(size);
  let qh = 0, qt = 0;
  table[0] = 0; qa[qt] = 0; qb[qt] = 0; qt++;
  while (qh < qt) {
    const a = qa[qh], b = qb[qh]; qh++;
    const d = table[a * sizeB + b] + 1, ab = a * 18, bb = b * 18;
    for (let m = 0; m < 18; m++) {
      const na = moveA[ab + m], nb = moveB[bb + m], j = na * sizeB + nb;
      if (table[j] === 255) { table[j] = d; qa[qt] = na; qb[qt] = nb; qt++; }
    }
  }
  return table;
}
function bfsTriple(sizeC, coordMove, slice2Move) {
  const size = sizeC * 48;
  const table = new Uint8Array(size).fill(255);
  const qc = new Int32Array(size), qs = new Int8Array(size), qp = new Int8Array(size);
  let qh = 0, qt = 0;
  table[0] = 0; qc[qt] = 0; qs[qt] = 0; qp[qt] = 0; qt++;
  while (qh < qt) {
    const c = qc[qh], s = qs[qh], p = qp[qh]; qh++;
    const d = table[(c * 24 + s) * 2 + p] + 1;
    for (const m of MOVES2) {
      const nc = coordMove(c, m), ns = slice2Move[s * 18 + m], np = PARITY_MOVE[p][m];
      const j = (nc * 24 + ns) * 2 + np;
      if (table[j] === 255) { table[j] = d; qc[qt] = nc; qs[qt] = ns; qp[qt] = np; qt++; }
    }
  }
  return table;
}
const ALL_MOVES = Array.from({ length: 18 }, (_, m) => m);

function initTables() {
  if (T.ready) return;
  T.twist = moveTable('twist', N_TWIST);
  T.flip = moveTable('flip', N_FLIP);
  T.frtobr = moveTable('frtobr', N_FRTOBR);
  T.urftodlf = moveTable('urftodlf', N_URF);
  T.urtoul = moveTable('urtoul', 1320);
  T.ubtodf = moveTable('ubtodf', 1320);
  T.cornerperm = moveTable('cornerperm', N_CP);
  // Component move tables for the slice coordinates (combination part of FRtoBR).
  T.sliceMove1 = new Int32Array(N_SLICE1 * 18);
  for (let s = 0; s < N_SLICE1; s++) for (let m = 0; m < 18; m++) T.sliceMove1[s * 18 + m] = (T.frtobr[s * 24 * 18 + m] / 24) | 0;
  T.slice2Move = new Int32Array(N_SLICE2 * 18);
  for (let s = 0; s < N_SLICE2; s++) for (let m = 0; m < 18; m++) T.slice2Move[s * 18 + m] = T.frtobr[s * 18 + m];
  // Merge the two 3-edge coordinates into URtoDF for cubes in G1 (both halves are < 336 there).
  T.merge = new Int32Array(336 * 336);
  {
    const a = { cp: new Int8Array(8), co: new Int8Array(8), ep: new Int8Array(12), eo: new Int8Array(12) };
    const b = { cp: new Int8Array(8), co: new Int8Array(8), ep: new Int8Array(12), eo: new Int8Array(12) };
    for (let x = 0; x < 336; x++) for (let y = 0; y < 336; y++) {
      COORD.urtoul.set(a, x); COORD.ubtodf.set(b, y);
      let bad = false;
      for (let i = 0; i < 12; i++) {
        if (a.ep[i] !== -1) { if (b.ep[i] !== -1) { bad = true; break; } b.ep[i] = a.ep[i]; }
      }
      T.merge[x * 336 + y] = bad ? -1 : COORD.urtodf.get(b);
    }
  }
  T.sliceTwist = bfsPair(N_TWIST, N_SLICE1, T.twist, T.sliceMove1);
  T.sliceFlip = bfsPair(N_FLIP, N_SLICE1, T.flip, T.sliceMove1);
  T.sliceURF = bfsTriple(N_URF, (c, m) => T.urftodlf[c * 18 + m], T.slice2Move);
  T.sliceURtoDF = bfsTriple(20160, (c, m) => g1UrtoDfMove(c, m), T.slice2Move);
  // IDA* projection distance tables (exact BFS distances of single coordinates, all 18 moves).
  T.dCP = bfsSingle(N_CP, T.cornerperm, ALL_MOVES);
  T.dURF = bfsSingle(N_URF, T.urftodlf, ALL_MOVES);
  T.dFR = bfsSingle(N_FRTOBR, T.frtobr, ALL_MOVES);
  T.ready = true;
}
// The phase-2 URtoDF coordinate (20160 values on G1 states) and its move transitions, derived from the
// merge table: a G1 state's coordinate is merge[urtoul, ubtodf]; transitions go through cubie space once
// per (coordinate, move) pair, lazily, through the full coordinate where needed.
let g1Move = null;
function g1UrtoDfMove(c, m) {
  if (g1Move === null) {
    g1Move = new Int32Array(20160 * 18).fill(-1);
    // One representative (urtoul, ubtodf) pair per G1 coordinate, then transitions through cubie space.
    const rep = new Int32Array(20160).fill(-1);
    for (let x = 0; x < 336; x++) for (let y = 0; y < 336; y++) {
      const cc = T.merge[x * 336 + y];
      if (cc >= 0 && cc < 20160 && rep[cc] === -1) rep[cc] = x * 336 + y;
    }
    const a = { cp: new Int8Array(8), co: new Int8Array(8), ep: new Int8Array(12), eo: new Int8Array(12) };
    const b = { cp: new Int8Array(8), co: new Int8Array(8), ep: new Int8Array(12), eo: new Int8Array(12) };
    const nc = { cp: new Int8Array(8), co: new Int8Array(8), ep: new Int8Array(12), eo: new Int8Array(12) };
    for (let cc = 0; cc < 20160; cc++) {
      if (rep[cc] === -1) continue;
      const x = (rep[cc] / 336) | 0, y = rep[cc] % 336;
      COORD.urtoul.set(a, x); COORD.ubtodf.set(b, y);
      for (let i = 0; i < 12; i++) if (a.ep[i] !== -1) b.ep[i] = a.ep[i];
      for (let mm = 0; mm < 18; mm++) {
        for (let k = 0; k < 8; k++) { nc.cp[k] = b.cp[CP_MOVE[mm][k]]; nc.co[k] = (b.co[CP_MOVE[mm][k]] + CO_ADD[mm][k]) % 3; }
        for (let k = 0; k < 12; k++) { nc.ep[k] = b.ep[EP_MOVE[mm][k]]; nc.eo[k] = (b.eo[EP_MOVE[mm][k]] + EO_ADD[mm][k]) % 2; }
        g1Move[cc * 18 + mm] = T.merge[COORD.urtoul.get(nc) * 336 + COORD.ubtodf.get(nc)];
      }
    }
  }
  return g1Move[c * 18 + m];
}

// ---------------------------------------------------------------- rotations of the whole cube
// Facelet positions/normals in 3D (x: R, y: U, z: F), used to build the two extra orientations.
const FACE_NORMALS = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function faceletPos(face, r, c) {
  switch (face) {
    case 0: return [c - 1, 1, r - 1];        // U: row 0 at the B side
    case 1: return [1, 1 - r, 1 - c];        // R: col 0 at the F side
    case 2: return [c - 1, 1 - r, 1];        // F
    case 3: return [c - 1, -1, 1 - r];       // D: row 0 at the F side
    case 4: return [-1, 1 - r, c - 1];       // L: col 0 at the B side
    default: return [1 - c, 1 - r, -1];      // B: col 0 at the R side
  }
}
const ROTATIONS = [
  null, // identity
  (v) => [v[0], -v[2], v[1]],  // about the R-L axis: the F/B pair becomes the vertical pair
  (v) => [-v[1], v[0], v[2]],  // about the F-B axis: the R/L pair becomes the vertical pair
];
function buildRotation(rot) {
  const key = (p, n) => p.join(',') + '|' + n.join(',');
  const byKey = new Map();
  for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++)
    byKey.set(key(faceletPos(f, r, c), FACE_NORMALS[f]), f * 9 + r * 3 + c);
  const perm = new Int8Array(54); // rotated[i] = original[perm[i]]
  for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const p = rot(faceletPos(f, r, c)), n = rot(FACE_NORMALS[f]);
    perm[byKey.get(key(p, n))] = f * 9 + r * 3 + c;
  }
  // Colour relabelling: a sticker whose colour is face X's is renamed to the face the rotation
  // carries X's normal to, so the conjugated cube keeps the standard centres.
  const relabel = new Int8Array(6);
  for (let f = 0; f < 6; f++) {
    const n = rot(FACE_NORMALS[f]);
    relabel[f] = FACE_NORMALS.findIndex((w) => w[0] === n[0] && w[1] === n[1] && w[2] === n[2]);
  }
  // Face map back: a move on face X of the rotated cube is a move on face faceMap[X] of this one.
  const inv = (v) => { let w = v; for (let i = 0; i < 3; i++) w = rot(w); return w; };
  const faceMap = new Int8Array(6);
  for (let f = 0; f < 6; f++) {
    const origNormal = inv(FACE_NORMALS[f]);
    faceMap[f] = FACE_NORMALS.findIndex((n) => n[0] === origNormal[0] && n[1] === origNormal[1] && n[2] === origNormal[2]);
  }
  return { perm, faceMap, relabel };
}
const ROT = ROTATIONS.map((r) => (r === null ? { perm: null, faceMap: null, relabel: null } : buildRotation(r)));
function rotateFacelets(s, rotEntry) {
  if (rotEntry.perm === null) return s;
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = FACES[rotEntry.relabel[FACES.indexOf(s[rotEntry.perm[i]])]];
  return out.join('');
}

// ---------------------------------------------------------------- two-phase search
const dist1 = (flip, twist, slice) => Math.max(T.sliceFlip[N_SLICE1 * flip + slice], T.sliceTwist[N_SLICE1 * twist + slice]);
const dist2 = (urtodf, urf, frtobr, parity) => Math.max(
  T.sliceURtoDF[(urtodf * N_SLICE2 + frtobr) * 2 + parity],
  T.sliceURF[(urf * N_SLICE2 + frtobr) * 2 + parity],
);

// Searches one orientation of `cube` for solutions shorter than shared.bestLen, spending at most
// shared.budget nodes (shared.spent counts up across every search this run makes).
function twoPhase(cube, shared) {
  const flip0 = COORD.flip.get(cube), twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.frtobr.get(cube), slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube.cp);
  const urf0 = COORD.urftodlf.get(cube), urtoul0 = COORD.urtoul.get(cube), ubtodf0 = COORD.ubtodf.get(cube);
  const path = new Int8Array(64);
  let stop = false;

  function phase2(depth, togo, urtodf, urf, frtobr, parity, last) {
    if (++shared.spent > shared.budget) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urf, frtobr, parity) === 0;
    if (dist2(urtodf, urf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, g1UrtoDfMove(urtodf, m), T.urftodlf[urf * 18 + m], T.frtobr[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }
  function startPhase2(d1) {
    let urf = urf0, frtobr = frtobr0, parity = parity0, urtoul = urtoul0, ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urf = T.urftodlf[urf * 18 + m];
      frtobr = T.frtobr[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = T.urtoul[urtoul * 18 + m];
      ubtodf = T.ubtodf[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    if (urtodf < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < shared.bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urf, frtobr, parity, last)) {
        shared.best = Array.from(path.subarray(0, d1 + d2));
        shared.bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  }
  function phase1(depth, togo, flip, twist, slice, last) {
    if (++shared.spent > shared.budget) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], T.sliceMove1[slice * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }
  for (let d1 = 0; d1 < shared.bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
}


// The inverse of a cubie cube (the scramble that undoes it).
function invertCube(cube) {
  const cp = new Int8Array(8), co = new Int8Array(8), ep = new Int8Array(12), eo = new Int8Array(12);
  for (let i = 0; i < 8; i++) { cp[cube.cp[i]] = i; co[cube.cp[i]] = (3 - cube.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[cube.ep[i]] = i; eo[cube.ep[i]] = cube.eo[i]; }
  return { cp, co, ep, eo };
}
const invertMoves = (moves) => moves.slice().reverse().map((m) => ((m / 3) | 0) * 3 + (5 - (m % 3)) % 3);

// ---------------------------------------------------------------- driver
// Node budgets (deterministic; no clock is ever read).
const TP_BUDGET_PER_AXIS = 800000;
const IDA_BUDGET = 6000000;

function solveViews(facelets, perViewBudget, state) {
  // One improvement pass over the six two-phase views (3 axes x normal/inverse).
  for (let axis = 0; axis < 3; axis++) {
    const parsed = fromFacelets(rotateFacelets(facelets, ROT[axis]));
    if (parsed === null) return;
    for (const inv of [false, true]) {
      const shared = { best: null, bestLen: state.bestLen, spent: 0, budget: perViewBudget };
      twoPhase(inv ? invertCube(parsed) : parsed, shared);
      state.spent += shared.spent;
      if (shared.best !== null && shared.bestLen < state.bestLen) {
        let moves = inv ? invertMoves(shared.best) : shared.best;
        const fm = ROT[axis].faceMap;
        if (fm !== null) moves = moves.map((m) => fm[(m / 3) | 0] * 3 + (m % 3));
        state.best = moves;
        state.bestLen = shared.bestLen;
      }
    }
  }
}

// Node budgets are pure counters, so results are identical across runs (the harness runs the
// program twice and compares outputs byte for byte; nothing here reads a clock).
const MOVE_NAME = [];
for (let f = 0; f < 6; f++) for (let p = 0; p < 3; p++) MOVE_NAME.push(FACES[f] + ['', '2', "'"][p]);
const PASS1_PER_VIEW = 4000000;
const PASS2_PER_VIEW = 16000000;
const PASS3_PER_VIEW = 40000000;
const GLOBAL_NODE_CAP = 620000000;

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

function main() {
  initTables();
  const ids = readdirSync(INPUT_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const jobs = [];
  for (const id of ids) {
    const facelets = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
    const state = { best: null, bestLen: 23, spent: 0 };
    solveViews(facelets, PASS1_PER_VIEW, state);
    jobs.push({ id, facelets, state });
  }
  let global = jobs.reduce((a, j) => a + j.state.spent, 0);
  for (const [perView, minLen] of [[PASS2_PER_VIEW, 19], [PASS3_PER_VIEW, 20]]) {
    for (const job of jobs) {
      if (job.state.bestLen < minLen || global >= GLOBAL_NODE_CAP) continue;
      const before = job.state.spent;
      solveViews(job.facelets, perView, job.state);
      global += job.state.spent - before;
    }
  }
  for (const job of jobs) {
    if (job.state.best === null) continue; // no solution found within budget; leave unanswered
    mkdirSync(join(OUTPUT_DIR, job.id), { recursive: true });
    writeFileSync(join(OUTPUT_DIR, job.id, 'solution.txt'), job.state.best.map((m) => MOVE_NAME[m]).join(' '));
  }
}
main();
