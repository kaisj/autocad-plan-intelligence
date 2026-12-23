import type { BoundingBox, Point2D } from '../types/cad';

export interface SpatialBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface SpatialItem<T> extends SpatialBounds {
  value: T;
}

interface RTreeNode<T> {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  maxItemSpan: number;
  leaf: boolean;
  children?: RTreeNode<T>[];
  items?: SpatialItem<T>[];
}

export interface SpatialIndex<T> {
  readonly size: number;
  readonly bounds: SpatialBounds | null;
  query: (
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    minSpan?: number
  ) => T[];
  queryItems: (
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    minSpan?: number
  ) => SpatialItem<T>[];
}

function createEmptyIndex<T>(): SpatialIndex<T> {
  return {
    size: 0,
    bounds: null,
    query: () => [],
    queryItems: () => [],
  };
}

function computeNodeBounds<T>(children: RTreeNode<T>[]) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxItemSpan = 0;

  for (let i = 0; i < children.length; i++) {
    const c = children[i];
    if (c.minX < minX) minX = c.minX;
    if (c.minY < minY) minY = c.minY;
    if (c.maxX > maxX) maxX = c.maxX;
    if (c.maxY > maxY) maxY = c.maxY;
    if (c.maxItemSpan > maxItemSpan) maxItemSpan = c.maxItemSpan;
  }

  return { minX, minY, maxX, maxY, maxItemSpan };
}

function computeLeafBounds<T>(items: SpatialItem<T>[]) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxItemSpan = 0;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.minX < minX) minX = it.minX;
    if (it.minY < minY) minY = it.minY;
    if (it.maxX > maxX) maxX = it.maxX;
    if (it.maxY > maxY) maxY = it.maxY;
    const w = it.maxX - it.minX;
    const h = it.maxY - it.minY;
    const span = w > h ? w : h;
    if (span > maxItemSpan) maxItemSpan = span;
  }

  return { minX, minY, maxX, maxY, maxItemSpan };
}

/**
 * Sort-Tile-Recursive (STR) static packed R-tree.
 * Built once in O(N log N) and queried iteratively in O(log N + K) with
 * optional subtree LOD pruning via maxItemSpan >= minSpan.
 */
export function buildSpatialIndex<T>(
  inputItems: SpatialItem<T>[],
  maxEntries = 16
): SpatialIndex<T> {
  const n = inputItems.length;
  if (n === 0) return createEmptyIndex<T>();

  const nodeCapacity = Math.max(4, maxEntries);

  // Copy array so sorting does not mutate caller data
  const working = inputItems.slice();

  // Build leaf level via STR 2D tiling
  const buildLevel = <U extends SpatialBounds>(
    entries: U[],
    isLeafInput: boolean
  ): RTreeNode<T>[] => {
    const count = entries.length;
    if (count <= nodeCapacity) {
      if (isLeafInput) {
        const items = entries as unknown as SpatialItem<T>[];
        const b = computeLeafBounds(items);
        return [{ ...b, leaf: true, items }];
      }
      const children = entries as unknown as RTreeNode<T>[];
      const b = computeNodeBounds(children);
      return [{ ...b, leaf: false, children }];
    }

    const leafCount = Math.ceil(count / nodeCapacity);
    const sliceCount = Math.ceil(Math.sqrt(leafCount));
    const sliceCapacity = sliceCount * nodeCapacity;

    // Sort by X center
    entries.sort((a, b) => a.minX + a.maxX - (b.minX + b.maxX));

    const nodes: RTreeNode<T>[] = [];
    for (let i = 0; i < count; i += sliceCapacity) {
      const sliceEnd = Math.min(i + sliceCapacity, count);
      const slice = entries.slice(i, sliceEnd);
      // Sort slice by Y center
      slice.sort((a, b) => a.minY + a.maxY - (b.minY + b.maxY));

      for (let j = 0; j < slice.length; j += nodeCapacity) {
        const groupEnd = Math.min(j + nodeCapacity, slice.length);
        const group = slice.slice(j, groupEnd);
        if (isLeafInput) {
          const items = group as unknown as SpatialItem<T>[];
          const b = computeLeafBounds(items);
          nodes.push({ ...b, leaf: true, items });
        } else {
          const children = group as unknown as RTreeNode<T>[];
          const b = computeNodeBounds(children);
          nodes.push({ ...b, leaf: false, children });
        }
      }
    }

    return nodes;
  };

  let levelNodes = buildLevel(working, true);
  while (levelNodes.length > 1) {
    levelNodes = buildLevel(levelNodes, false);
  }
  const root = levelNodes[0];

  const queryItems = (
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    minSpan = 0
  ): SpatialItem<T>[] => {
    const results: SpatialItem<T>[] = [];
    if (
      root.maxX < minX ||
      root.minX > maxX ||
      root.maxY < minY ||
      root.minY > maxY ||
      (minSpan > 0 && root.maxItemSpan < minSpan)
    ) {
      return results;
    }

    const stack: RTreeNode<T>[] = [root];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.leaf) {
        const items = node.items!;
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (
            it.maxX < minX ||
            it.minX > maxX ||
            it.maxY < minY ||
            it.minY > maxY
          ) {
            continue;
          }
          if (minSpan > 0) {
            const w = it.maxX - it.minX;
            const h = it.maxY - it.minY;
            if ((w > h ? w : h) < minSpan) continue;
          }
          results.push(it);
        }
      } else {
        const children = node.children!;
        for (let i = 0; i < children.length; i++) {
          const c = children[i];
          if (
            c.maxX < minX ||
            c.minX > maxX ||
            c.maxY < minY ||
            c.minY > maxY
          ) {
            continue;
          }
          if (minSpan > 0 && c.maxItemSpan < minSpan) continue;
          stack.push(c);
        }
      }
    }

    return results;
  };

  const query = (
    minX: number,
    minY: number,
    maxX: number,
    maxY: number,
    minSpan = 0
  ): T[] => {
    const results: T[] = [];
    if (
      root.maxX < minX ||
      root.minX > maxX ||
      root.maxY < minY ||
      root.minY > maxY ||
      (minSpan > 0 && root.maxItemSpan < minSpan)
    ) {
      return results;
    }

    const stack: RTreeNode<T>[] = [root];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node.leaf) {
        const items = node.items!;
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (
            it.maxX < minX ||
            it.minX > maxX ||
            it.maxY < minY ||
            it.minY > maxY
          ) {
            continue;
          }
          if (minSpan > 0) {
            const w = it.maxX - it.minX;
            const h = it.maxY - it.minY;
            if ((w > h ? w : h) < minSpan) continue;
          }
          results.push(it.value);
        }
      } else {
        const children = node.children!;
        for (let i = 0; i < children.length; i++) {
          const c = children[i];
          if (
            c.maxX < minX ||
            c.minX > maxX ||
            c.maxY < minY ||
            c.minY > maxY
          ) {
            continue;
          }
          if (minSpan > 0 && c.maxItemSpan < minSpan) continue;
          stack.push(c);
        }
      }
    }

    return results;
  };

  return {
    size: n,
    bounds: {
      minX: root.minX,
      minY: root.minY,
      maxX: root.maxX,
      maxY: root.maxY,
    },
    query,
    queryItems,
  };
}

/** Converts a WCS bounding box (Y-up) to SVG coordinates (Y-down). */
export function zoneBoundsToSvg(bbox: BoundingBox): SpatialBounds {
  return {
    minX: Math.min(bbox.minX, bbox.maxX),
    minY: Math.min(-bbox.maxY, -bbox.minY),
    maxX: Math.max(bbox.minX, bbox.maxX),
    maxY: Math.max(-bbox.maxY, -bbox.minY),
  };
}

export function rectContains(outer: SpatialBounds, inner: SpatialBounds): boolean {
  return (
    inner.minX >= outer.minX &&
    inner.minY >= outer.minY &&
    inner.maxX <= outer.maxX &&
    inner.maxY <= outer.maxY
  );
}

/**
 * Fast, zero-regex single-pass parser that computes a conservative SVG-space
 * bounding box for any SVG path `d` string (plus optional callout/badge label).
 */
export function computeSvgPathBounds(
  d: string,
  labelPosition?: Point2D,
  labelPadding = 18
): SpatialBounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const expand = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  if (d && d.length > 0) {
    const len = d.length;
    let i = 0;
    let cmd = '';
    let curX = 0;
    let curY = 0;
    let startX = 0;
    let startY = 0;

    const skipSep = () => {
      while (i < len) {
        const ch = d.charCodeAt(i);
        // space, tab, LF, CR, comma
        if (ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 44) {
          i++;
        } else {
          break;
        }
      }
    };

    const isCommand = (ch: number) =>
      (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122);

    const readNumber = (): number => {
      skipSep();
      const start = i;
      if (i < len) {
        const s = d.charCodeAt(i);
        if (s === 43 || s === 45) i++; // + or -
      }
      let hasDot = false;
      while (i < len) {
        const ch = d.charCodeAt(i);
        if (ch >= 48 && ch <= 57) {
          i++;
        } else if (ch === 46 && !hasDot) {
          hasDot = true;
          i++;
        } else {
          break;
        }
      }
      if (i < len) {
        const e = d.charCodeAt(i);
        if (e === 101 || e === 69) {
          i++;
          if (i < len) {
            const s = d.charCodeAt(i);
            if (s === 43 || s === 45) i++;
          }
          while (i < len) {
            const ch = d.charCodeAt(i);
            if (ch >= 48 && ch <= 57) i++;
            else break;
          }
        }
      }
      if (i === start) return NaN;
      return parseFloat(d.slice(start, i));
    };

    // SVG arc flags can be packed without separators (e.g. "01" for 0, 1)
    const readFlag = (): number => {
      skipSep();
      if (i >= len) return NaN;
      const ch = d.charCodeAt(i);
      if (ch === 48 || ch === 49) {
        i++;
        return ch - 48;
      }
      return readNumber();
    };

    while (i < len) {
      skipSep();
      if (i >= len) break;

      const ch = d.charCodeAt(i);
      if (isCommand(ch)) {
        cmd = d[i];
        i++;
      } else if (!cmd) {
        break;
      }

      switch (cmd) {
        case 'M': {
          const x = readNumber();
          const y = readNumber();
          if (Number.isNaN(x) || Number.isNaN(y)) {
            i = len;
            break;
          }
          curX = x;
          curY = y;
          startX = x;
          startY = y;
          expand(curX, curY);
          cmd = 'L';
          break;
        }
        case 'm': {
          const dx = readNumber();
          const dy = readNumber();
          if (Number.isNaN(dx) || Number.isNaN(dy)) {
            i = len;
            break;
          }
          curX += dx;
          curY += dy;
          startX = curX;
          startY = curY;
          expand(curX, curY);
          cmd = 'l';
          break;
        }
        case 'L':
        case 'T': {
          const x = readNumber();
          const y = readNumber();
          if (Number.isNaN(x) || Number.isNaN(y)) {
            i = len;
            break;
          }
          curX = x;
          curY = y;
          expand(curX, curY);
          break;
        }
        case 'l':
        case 't': {
          const dx = readNumber();
          const dy = readNumber();
          if (Number.isNaN(dx) || Number.isNaN(dy)) {
            i = len;
            break;
          }
          curX += dx;
          curY += dy;
          expand(curX, curY);
          break;
        }
        case 'H': {
          const x = readNumber();
          if (Number.isNaN(x)) {
            i = len;
            break;
          }
          curX = x;
          expand(curX, curY);
          break;
        }
        case 'h': {
          const dx = readNumber();
          if (Number.isNaN(dx)) {
            i = len;
            break;
          }
          curX += dx;
          expand(curX, curY);
          break;
        }
        case 'V': {
          const y = readNumber();
          if (Number.isNaN(y)) {
            i = len;
            break;
          }
          curY = y;
          expand(curX, curY);
          break;
        }
        case 'v': {
          const dy = readNumber();
          if (Number.isNaN(dy)) {
            i = len;
            break;
          }
          curY += dy;
          expand(curX, curY);
          break;
        }
        case 'C': {
          const x1 = readNumber();
          const y1 = readNumber();
          const x2 = readNumber();
          const y2 = readNumber();
          const x = readNumber();
          const y = readNumber();
          if (Number.isNaN(x) || Number.isNaN(y)) {
            i = len;
            break;
          }
          expand(x1, y1);
          expand(x2, y2);
          curX = x;
          curY = y;
          expand(curX, curY);
          break;
        }
        case 'c': {
          const dx1 = readNumber();
          const dy1 = readNumber();
          const dx2 = readNumber();
          const dy2 = readNumber();
          const dx = readNumber();
          const dy = readNumber();
          if (Number.isNaN(dx) || Number.isNaN(dy)) {
            i = len;
            break;
          }
          expand(curX + dx1, curY + dy1);
          expand(curX + dx2, curY + dy2);
          curX += dx;
          curY += dy;
          expand(curX, curY);
          break;
        }
        case 'S':
        case 'Q': {
          const x1 = readNumber();
          const y1 = readNumber();
          const x = readNumber();
          const y = readNumber();
          if (Number.isNaN(x) || Number.isNaN(y)) {
            i = len;
            break;
          }
          expand(x1, y1);
          curX = x;
          curY = y;
          expand(curX, curY);
          break;
        }
        case 's':
        case 'q': {
          const dx1 = readNumber();
          const dy1 = readNumber();
          const dx = readNumber();
          const dy = readNumber();
          if (Number.isNaN(dx) || Number.isNaN(dy)) {
            i = len;
            break;
          }
          expand(curX + dx1, curY + dy1);
          curX += dx;
          curY += dy;
          expand(curX, curY);
          break;
        }
        case 'A':
        case 'a': {
          const rx = Math.abs(readNumber());
          const ry = Math.abs(readNumber());
          readNumber(); // xAxisRotation
          const largeArc = readFlag();
          readFlag(); // sweepFlag
          const xRaw = readNumber();
          const yRaw = readNumber();
          if (Number.isNaN(xRaw) || Number.isNaN(yRaw)) {
            i = len;
            break;
          }
          const nx = cmd === 'A' ? xRaw : curX + xRaw;
          const ny = cmd === 'A' ? yRaw : curY + yRaw;
          const chord = Math.hypot(nx - curX, ny - curY);
          const rMax = Math.max(rx, ry);
          const mx = (curX + nx) * 0.5;
          const my = (curY + ny) * 0.5;
          if (rMax > 0 && Number.isFinite(rMax)) {
            if (largeArc === 1 || chord <= 1e-6) {
              expand(mx - rMax, my - rMax);
              expand(mx + rMax, my + rMax);
            } else {
              const halfChord = chord * 0.5;
              const pad =
                rMax > halfChord
                  ? rMax - Math.sqrt(rMax * rMax - halfChord * halfChord)
                  : rMax;
              const safePad = Math.max(pad * 1.1, Math.min(rMax, halfChord) * 0.25);
              expand(Math.min(curX, nx) - safePad, Math.min(curY, ny) - safePad);
              expand(Math.max(curX, nx) + safePad, Math.max(curY, ny) + safePad);
            }
          }
          curX = nx;
          curY = ny;
          expand(curX, curY);
          break;
        }
        case 'Z':
        case 'z': {
          curX = startX;
          curY = startY;
          cmd = '';
          break;
        }
        default: {
          i = len;
          break;
        }
      }
    }
  }

  if (labelPosition) {
    const lx = labelPosition.x;
    const ly = -labelPosition.y;
    expand(lx - labelPadding, ly - labelPadding);
    expand(lx + labelPadding, ly + labelPadding);
  }

  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}
