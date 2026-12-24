/** A label to place: where it belongs, its size and, once placed, where it goes. All in pixels, positions are middles. */
export interface Spot {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Something on the screen that labels must not cover or hide behind. */
export interface Rect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * The free place nearest to where a label belongs: inside the screen, clear of what is `taken`, sideways as
 * well as up or down. Null when there is none within `reach` pixels.
 */
function freePlace(s: Spot, taken: readonly Rect[], screen: { width: number; height: number }, gap: number, reach: number): { x: number; y: number } | null {
  const hw = s.w / 2 + gap, hh = s.h / 2 + gap;
  const rows = [s.y, hh, screen.height - hh];
  for (const t of taken) rows.push(t.top - hh, t.bottom + hh);
  let best: { x: number; y: number } | null = null, cost = reach * reach;
  for (const y of rows) {
    const dy = (y - s.y) ** 2;
    if (dy >= cost || y < hh - 0.01 || y > screen.height - hh + 0.01) continue;
    // where in this row the middle of the label cannot be
    const shut = taken.filter((t) => t.top < y + hh - 0.01 && t.bottom > y - hh + 0.01).map((t) => [t.left - hw, t.right + hw] as const);
    const places = [Math.min(screen.width - hw, Math.max(hw, s.x)), ...shut.flat()];
    for (const x of places) {
      const d = dy + (x - s.x) ** 2;
      if (d >= cost || x < hw - 0.01 || x > screen.width - hw + 0.01) continue;
      if (shut.some(([a, b]) => x > a + 0.01 && x < b - 0.01)) continue;
      best = { x, y };
      cost = d;
    }
  }
  return best;
}

/** Whether a label fits at a place. */
function isFree(s: Spot, taken: readonly Rect[], screen: { width: number; height: number }, gap: number): boolean {
  const hw = s.w / 2 + gap - 0.01, hh = s.h / 2 + gap - 0.01;
  return s.x >= hw && s.x <= screen.width - hw && s.y >= hh && s.y <= screen.height - hh && taken.every((t) => s.x + hw <= t.left || s.x - hw >= t.right || s.y + hh <= t.top || s.y - hh >= t.bottom);
}

const rectOf = (s: Spot): Rect => ({ left: s.x - s.w / 2, right: s.x + s.w / 2, top: s.y - s.h / 2, bottom: s.y + s.h / 2 });

/** How far a label is moved from where it belongs; null when there is no room for it. */
export type Shift = readonly [number, number];
type Layout = (Shift | null)[];

/** The orders labels can be placed in: the first ones get the best spots. */
const ORDERS: readonly ((a: Spot, b: Spot, mid: number) => number)[] = [
  (a, b, mid) => Math.abs(a.y - mid) - Math.abs(b.y - mid),
  (a, b) => a.y - b.y,
  (a, b) => b.y - a.y,
  (a, b) => a.x - b.x,
  (a, b) => b.x - a.x,
];

/** Labels farther apart than this (px) are not tried in each other's place. */
const TRADE_PX = 130;

/**
 * Finds a free place for every label, clear of the others and of `blocked`, near where it belongs. The `last`
 * layout is adjusted where it no longer fits, so labels do not hop about as the view turns. `tidy` (for when the
 * view has come to rest, as it takes a few milliseconds) also looks for better spots, or a better layout.
 */
export function placeAll(spots: readonly Spot[], blocked: readonly Rect[], screen: { width: number; height: number }, gap: number, reach: number, last: readonly (Shift | undefined)[], tidy: boolean): Layout {
  const missing = 2 * reach * reach;
  const at = (i: number, to: Shift): Spot => ({ ...spots[i], x: spots[i].x + to[0], y: spots[i].y + to[1] });
  const costOf = (to: Shift | null) => (to ? to[0] ** 2 + to[1] ** 2 : missing);
  // how good a whole layout is: also whether what lies above or beside something else still does
  const total = (l: Layout) => {
    let sum = 0;
    for (let i = 0; i < l.length; i++) {
      const a = l[i];
      sum += costOf(a);
      for (let j = 0; a && j < i; j++) {
        const b = l[j];
        if (!b) continue;
        const dx = spots[i].x - spots[j].x, dy = spots[i].y - spots[j].y;
        const px = dx + a[0] - b[0], py = dy + a[1] - b[1];
        if (Math.abs(dy) > 12 && py * dy < 0 && Math.abs(px) < 200) sum += 40 * Math.min(Math.abs(dy), 60) + 20 * Math.min(Math.abs(py), 60);
        if (Math.abs(dx) > 30 && px * dx < 0 && Math.abs(py) < 60) sum += 20 * Math.min(Math.abs(dx), 60);
      }
    }
    return sum;
  };
  const find = (i: number, taken: readonly Rect[]): Shift | null => {
    const p = freePlace(spots[i], taken, screen, gap, reach);
    return p && [p.x - spots[i].x, p.y - spots[i].y];
  };
  const fill = (order: readonly number[], start: Layout): Layout => {
    const layout = [...start];
    const taken = [...blocked, ...start.flatMap((to, i) => (to ? [rectOf(at(i, to))] : []))];
    for (const i of order) {
      if (layout[i]) continue;
      const to = find(i, taken);
      layout[i] = to;
      if (to) taken.push(rectOf(at(i, to)));
    }
    return layout;
  };
  // Lets each label, and each two that are close, look for better spots with the rest in place.
  const settle = (layout: Layout) => {
    const rest = (i: number, j: number) => [...blocked, ...layout.flatMap((to, k) => (to && k !== i && k !== j ? [rectOf(at(k, to))] : []))];
    for (let i = 0; i < spots.length; i++) {
      const to = find(i, rest(i, i));
      if (to && costOf(to) < costOf(layout[i]) * 0.7 - 100) layout[i] = to;
      for (let j = i + 1; j < spots.length; j++) {
        const now = costOf(layout[i]) + costOf(layout[j]);
        if (now < 1200 || Math.hypot(spots[i].x - spots[j].x, spots[i].y - spots[j].y) > TRADE_PX) continue;
        const free = rest(i, j);
        for (const [a, b] of [[i, j], [j, i]]) {
          const first = find(a, free);
          const second = first && find(b, [...free, rectOf(at(a, first))]);
          if (!first || !second || costOf(first) + costOf(second) > now * 0.7 - 100) continue;
          layout[a] = first;
          layout[b] = second;
          break;
        }
      }
    }
    return layout;
  };

  const all = spots.map((_, i) => i);
  // the last layout, less the labels that no longer fit in it
  const kept: Layout = spots.map(() => null);
  const taken = [...blocked];
  for (const i of [...all].sort((a, b) => costOf(last[a] ?? null) - costOf(last[b] ?? null))) {
    const to = last[i];
    if (!to || Math.hypot(...to) > reach || !isFree(at(i, to), taken, screen, gap)) continue;
    kept[i] = to;
    taken.push(rectOf(at(i, to)));
  }
  const adjusted = fill(all, kept);
  const first = !last.some(Boolean);
  if (!tidy && !first) return adjusted;
  settle(settle(adjusted));

  const mid = spots.reduce((sum, s) => sum + s.y, 0) / Math.max(1, spots.length);
  const fresh = ORDERS.map((compare) => settle(settle(fill([...all].sort((a, b) => compare(spots[a], spots[b], mid)), spots.map(() => null))))).reduce((a, b) => (total(b) < total(a) ? b : a));
  return !first && total(adjusted) <= total(fresh) * 1.1 + 500 ? adjusted : fresh;
}
