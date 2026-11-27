// Diff two texts faster: a from-scratch drop-in for makefun-diff 1.0.0.
//
// The contract (competition.yaml / RULES.txt): run(input) returns exactly what
// makefun-diff 1.0.0's diffPatch returns for the same { old, new } input: the
// make.fun patch of the two texts. Lines are cut after every "\n" (a "\r" is
// part of its line); a last line with no "\n" is a line too. The edit script
// is the common prefix, then the common suffix of what is left, then Myers's
// greedy search between them, where on a tie between a deletion and an
// insertion reaching the same point the deletion wins, no edge diagonal is
// pruned, and every run of equal lines is followed as far as it goes; the
// first path to reach both ends is the script. The patch lists deletions
// before insertions in each change run, shows up to 3 kept lines around a
// run, and merges runs at most 6 kept lines apart into one hunk.
//
// How this is faster than the house baseline: the baseline keeps, for every
// diagonal of every edit depth, a whole path object with a linked list of
// components, allocating a fresh path and component per step, and compares
// lines as strings. This module instead
//   - interns every distinct line to a small integer id, so every line
//     comparison in the search is one integer compare, and
//   - runs Myers over a flat Int32Array of furthest-x values, one row per
//     edit depth, and rebuilds the script by walking those rows backwards
//     with the same tie-break the reference uses. The hot loop carries the
//     previous diagonal's value forward, indexes its row incrementally,
//     and bounds each snake once, so a step costs a few array reads and
//     integer compares instead of the reference's path objects.
// No other part of the rule is changed: the search visits the same diagonals
// in the same order, makes the same choice at every step, and renders the
// same patch. Dependency-free, no I/O, no caching between cases.

/** Internal op codes for the runs this module builds. */
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** The patch's first word, and the kept lines a hunk shows around a change. */
const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;

/**
 * The runs of the edit script of the middle slices a into b: [{ kind, count }]
 * in order, kinds KEEP/DELETE/INSERT. a and b are Int32Array views of the
 * slices (line ids), so their lengths are the slice lengths. Follows the
 * reference's search exactly: for d = 0, 1, 2, ... and each diagonal
 * k = x - y from -d to d in steps of 2, the furthest point a path of d
 * edits reaches on k is one old line past the (d-1)-point on k - 1 (a
 * deletion) or one new line past the (d-1)-point on k + 1 (an insertion),
 * whichever lies further into the old text, the deletion when both reach
 * the same point; a move past the end of either text is no candidate.
 * V[d][k] holds x, the old lines consumed after the snake that follows the
 * edit (or -1 when no path reached the diagonal); rows are laid out flat,
 * row d starting at d * (d + 1) / 2 with d + 1 entries.
 */
function myersRuns(a, b) {
  const oldLen = a.length;
  const newLen = b.length;

  // V, grown as the search deepens; every slot starts at -1 (no path).
  // Pre-sized for an edit distance around 4096 (about 8.4M slots, 32 MiB),
  // the range this competition's cases draw, so the search almost never
  // grows it mid-run.
  let V = new Int32Array(8388608);
  V.fill(-1);

  // d = 0: the snake from the first lines.
  let x = 0;
  let y = 0;
  const lim0 = oldLen < newLen ? oldLen : newLen;
  while (x < lim0 && a[x] === b[y]) {
    x++;
    y++;
  }
  V[0] = x;
  if (x >= oldLen && y >= newLen) return [];

  let D = -1;
  let kEnd = 0;
  outer: for (let d = 1; d <= oldLen + newLen; d++) {
    const rowStart = (d * (d + 1)) >> 1;
    const prevStart = ((d - 1) * d) >> 1;
    const need = rowStart + d + 1;
    if (need > V.length) {
      let ncap = V.length;
      while (ncap < need) ncap *= 2;
      const nV = new Int32Array(ncap);
      nV.fill(-1);
      nV.set(V);
      V = nV;
    }
    // carried: V[prevStart + i] of the previous k, which is the xR of this
    // k (the (d-1)-point on k - 1), so each diagonal is read once.
    let carried = -1;
    let i = 0;
    for (let k = -d; k <= d; k += 2, i++) {
      const xR = k > -d ? carried : -1;
      const xA = k < d ? V[prevStart + i] : -1;
      carried = xA;
      const canRemove = xR >= 0 && xR < oldLen;
      const canAdd = xA >= 0 && xA - k - 1 < newLen;
      if (!canRemove && !canAdd) continue;
      // The old lines consumed after the edit, deletion winning a tie.
      const xDel = canRemove ? xR + 1 : -1;
      const xIns = canAdd ? xA : -1;
      let xx = xDel >= xIns ? xDel : xIns;
      let yy = xx - k;
      // Follow every run of equal lines as far as it goes; xx < lim is
      // both ends at once (yy < newLen is xx < newLen + k).
      const lim = oldLen < newLen + k ? oldLen : newLen + k;
      while (xx < lim && a[xx] === b[yy]) {
        xx++;
        yy++;
      }
      V[rowStart + i] = xx;
      if (xx >= oldLen && yy >= newLen) {
        D = d;
        kEnd = k;
        break outer;
      }
    }
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the rows backwards from (D, kEnd), redoing each step's choice
  // with the same rule, to rebuild the script the search found.
  const ops = [];
  let d = D;
  let k = kEnd;
  x = V[((D * (D + 1)) >> 1) + ((kEnd + D) >> 1)];
  while (d > 0) {
    const prevStart = ((d - 1) * d) >> 1;
    const i = (k + d) >> 1;
    const xR = k > -d ? V[prevStart + i - 1] : -1;
    const xA = k < d ? V[prevStart + i] : -1;
    const canRemove = xR >= 0 && xR < oldLen;
    const canAdd = xA >= 0 && xA - k - 1 < newLen;
    const xDel = canRemove ? xR + 1 : -1;
    const xIns = canAdd ? xA : -1;
    if (xDel >= xIns) {
      const xPre = xR + 1;
      const kept = x - xPre;
      if (kept > 0) ops.push([KEEP, kept]);
      ops.push([DELETE, 1]);
      x = xR;
      k = k - 1;
    } else {
      const xPre = xA;
      const kept = x - xPre;
      if (kept > 0) ops.push([KEEP, kept]);
      ops.push([INSERT, 1]);
      x = xA;
      k = k + 1;
    }
    d--;
  }
  // The d = 0 snake kept the first x lines.
  if (x > 0) ops.push([KEEP, x]);

  // The ops were collected last-first; reverse them into runs, merging
  // neighbours of one kind.
  const runs = [];
  for (let i = ops.length - 1; i >= 0; i--) {
    const op = ops[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last[0] === op[0]) last[1] += op[1];
    else runs.push([op[0], op[1]]);
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }

  // Tokenize and intern: every distinct line gets one id, shared by both
  // texts, so equal lines in the two texts carry the same id. A line with
  // a newline and the same text without one are different lines, so they
  // intern through separate maps. lineText[id] is the line as the patch
  // writes it (its "\n" included when it had one).
  const lineText = [];
  const withNewline = new Map();
  const bare = new Map();
  const oldParts = input.old.split('\n');
  const newParts = input.new.split('\n');
  const oldLast = oldParts.length - 1;
  const newLast = newParts.length - 1;
  const a = new Int32Array(oldParts.length);
  const b = new Int32Array(newParts.length);
  let n = 0;
  for (let i = 0; i < oldLast; i++) {
    const part = oldParts[i];
    let id = withNewline.get(part);
    if (id === undefined) {
      id = lineText.length;
      withNewline.set(part, id);
      lineText.push(part + '\n');
    }
    a[n++] = id;
  }
  if (oldParts[oldLast] !== '') {
    const part = oldParts[oldLast];
    let id = bare.get(part);
    if (id === undefined) {
      id = lineText.length;
      bare.set(part, id);
      lineText.push(part);
    }
    a[n++] = id;
  }
  let m = 0;
  for (let i = 0; i < newLast; i++) {
    const part = newParts[i];
    let id = withNewline.get(part);
    if (id === undefined) {
      id = lineText.length;
      withNewline.set(part, id);
      lineText.push(part + '\n');
    }
    b[m++] = id;
  }
  if (newParts[newLast] !== '') {
    const part = newParts[newLast];
    let id = bare.get(part);
    if (id === undefined) {
      id = lineText.length;
      bare.set(part, id);
      lineText.push(part);
    }
    b[m++] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  for (const r of myersRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix))) runs.push(r);
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let ri = 0; ri < runs.length; ri++) {
    const kind = runs[ri][0];
    const count = runs[ri][1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (let ci = 0; ci < changes.length; ci++) {
    const c = changes[ci];
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) out.push(written('=', lineText[a[at]]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', lineText[a[c.o + i]]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', lineText[b[c.p + i]]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', lineText[a[at]]));
  }
  return out.join('');
}
