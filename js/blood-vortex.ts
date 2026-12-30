/**
 * Sans-I/O WebAssembly Vortex reader powered by `blood-vortex` (`blood-vortex.wasm`).
 *
 * Pairs with ETag-pinned HTTP Range requests (or any custom `RangeReader`) so
 * neither browsers nor edge runtimes ever load a full `.vortex` file into memory.
 */

export type BloodVortexExports = {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?: () => void;
  blood_alloc: (len: number, align: number) => number;
  blood_free: (ptr: number, len: number) => void;
  vb_version: () => number;
  vb_inspect: (inPtr: number, inLen: number, outPtr: number, outCap: number) => number;
  vb_read_json: (inPtr: number, inLen: number, outPtr: number, outCap: number) => number;
  vb_inspect_tail: (
    tailPtr: number,
    tailLen: number,
    fileLen: bigint,
    outPtr: number,
    outCap: number,
  ) => number;
  vb_plan_col_chunks: (
    tailPtr: number,
    tailLen: number,
    fileLen: bigint,
    colIdx: number,
    rowStart: bigint,
    rowEnd: bigint,
    outPtr: number,
    outCap: number,
  ) => number;
  vb_plan_col_zones: (
    tailPtr: number,
    tailLen: number,
    fileLen: bigint,
    colIdx: number,
    outPtr: number,
    outCap: number,
  ) => number;
  vb_decode_zone_map: (
    tailPtr: number,
    tailLen: number,
    fileLen: bigint,
    colIdx: number,
    zoneMapIdx: number,
    segPtr: number,
    segLen: number,
    zoneOffset: bigint,
    zoneRows: bigint,
    outPtr: number,
    outCap: number,
  ) => number;
  vb_decode_flat_i64_valid: (
    tailPtr: number,
    tailLen: number,
    fileLen: bigint,
    colIdx: number,
    segPtr: number,
    segLen: number,
    rows: bigint,
    sliceStart: bigint,
    sliceLen: bigint,
    outValsPtr: number,
    outValsLen: number,
    outValidPtr: number,
    outValidLen: number,
  ) => number;
  vb_decode_flat_bool_valid: (
    tailPtr: number,
    tailLen: number,
    fileLen: bigint,
    colIdx: number,
    segPtr: number,
    segLen: number,
    rows: bigint,
    sliceStart: bigint,
    sliceLen: bigint,
    outValsPtr: number,
    outValsLen: number,
    outValidPtr: number,
    outValidLen: number,
  ) => number;
  vb_decode_flat_dict_str: (
    tailPtr: number,
    tailLen: number,
    fileLen: bigint,
    colIdx: number,
    segPtr: number,
    segLen: number,
    rows: bigint,
    sliceStart: bigint,
    sliceLen: bigint,
    outCodesPtr: number,
    outCodesLen: number,
    outDictPtr: number,
    outDictCap: number,
  ) => number;
  vb_decode_flat_str_raw: (
    tailPtr: number,
    tailLen: number,
    fileLen: bigint,
    colIdx: number,
    segPtr: number,
    segLen: number,
    rows: bigint,
    outBufPtr: number,
    outBufCap: number,
  ) => number;
  vb_decode_dict_codes_u32: (
    tailPtr: number,
    tailLen: number,
    fileLen: bigint,
    codesPtype: number,
    segPtr: number,
    segLen: number,
    rows: bigint,
    outCodesPtr: number,
    outCodesLen: number,
  ) => number;
};

export type VortexFlatChunkPlan = {
  kind: "flat";
  offset: number;
  len: number;
  rows: number;
  rowOffset: number;
};

export type VortexDictChunkPlan = {
  kind: "dict";
  codesPtype: number;
  values: VortexFlatChunkPlan[];
  codes: VortexFlatChunkPlan[];
};

export type VortexChunkPlanItem = VortexFlatChunkPlan | VortexDictChunkPlan;

export type VortexI64Chunk = {
  rowOffset: number;
  rows: number;
  values: BigInt64Array;
  valid: Uint8Array;
};

export type VortexBoolChunk = {
  rowOffset: number;
  rows: number;
  values: Uint8Array;
  valid: Uint8Array;
};

export type VortexTailMetadata = {
  version: number;
  rows: number;
  segments: number;
  layout: string;
  columns: { name: string; dtype: string }[];
};

export type VortexDictStrChunk = {
  rowOffset: number;
  rows: number;
  codes: Uint32Array;
  dict: (string | null)[];
};

export type VortexRowRange = {
  start: number;
  end: number;
};

export type VortexZoneStatSpec =
  | { kind: "min"; skipNans: boolean }
  | { kind: "max"; skipNans: boolean }
  | { kind: "bounded_min"; maxBytes: number }
  | { kind: "bounded_max"; maxBytes: number }
  | { kind: "null_count" }
  | { kind: "nan_count" }
  | { kind: "min_is_truncated" }
  | { kind: "max_is_truncated" }
  | { kind: "is_constant" }
  | { kind: "is_sorted" }
  | { kind: "is_strict_sorted" }
  | { kind: "other"; id: string };

export type VortexZoneChunkPlan = {
  offset: number;
  len: number;
  zoneOffset: number;
  zoneRows: number;
};

export type VortexZoneMapPlan = {
  zoneMapIndex: number;
  encoding: string;
  zoneLen: number;
  rowOffset?: number;
  rowCount: number;
  zoneCount: number;
  logicalStats: boolean;
  stats: VortexZoneStatSpec[];
  chunks: VortexZoneChunkPlan[];
};

export type VortexZoneValue = bigint | number | boolean | string;

export type VortexZoneValueType = "i64" | "u64" | "f64" | "bool" | "str" | "unknown";

export type VortexZoneEntry = {
  zone: number;
  rowStart: number;
  rowEnd: number;
  min: VortexZoneValue | null;
  minExact: boolean;
  max: VortexZoneValue | null;
  maxExact: boolean;
  maxUnknown: boolean;
  nullCount: number | null;
  nanCount: number | null;
  isConstant: boolean | null;
};

export type VortexZoneTable = {
  colIndex: number;
  colName: string;
  dtype: string;
  valueType: VortexZoneValueType;
  isFloat: boolean;
  zoneLen: number;
  rowCount: number;
  entries: VortexZoneEntry[];
};

export type VortexZonePredicate =
  | {
      op: "eq" | "neq" | "lt" | "lte" | "gt" | "gte";
      column: string;
      value: VortexZoneValue;
    }
  | { op: "in"; column: string; values: readonly VortexZoneValue[] }
  | { op: "isNull" | "isNotNull"; column: string }
  | { op: "and" | "or"; predicates: readonly VortexZonePredicate[] };

export type RangeReader = {
  readonly byteLength: number;
  readRange(offset: number, length: number): Promise<Uint8Array>;
};

export type CoalesceOptions = {
  /** Maximum byte gap between adjacent segments to merge into one Range GET (default 256 KiB). */
  maxGapBytes?: number;
  /** Maximum size of a single coalesced Range GET (default 4 MiB). */
  maxSpanBytes?: number;
};

type CachedSpan = {
  start: number;
  end: number;
  data: Uint8Array;
};

/**
 * Wraps a `RangeReader` with in-memory span caching and batch range coalescing
 * so nearby column segments are fetched together in a few parallel Range GETs
 * and reused across dashboard transitions.
 */
export class CoalescingRangeReader implements RangeReader {
  readonly byteLength: number;
  readonly #inner: RangeReader;
  readonly #spans: CachedSpan[] = [];
  readonly #inflight = new Map<string, Promise<Uint8Array>>();
  readonly #maxCachedBytes: number;
  #cachedBytes = 0;

  constructor(inner: RangeReader, maxCachedBytes = 32 * 1024 * 1024) {
    this.#inner = inner;
    this.byteLength = inner.byteLength;
    this.#maxCachedBytes = maxCachedBytes;
  }

  /**
   * Seeds an already-fetched byte span (such as the initial suffix `tail` from
   * `openHttpVortexRangeReader`) into the cache so subsequent reads inside that
   * span require zero additional HTTP Range requests.
   */
  seedSpan(offset: number, data: Uint8Array): void {
    if (data.byteLength === 0) return;
    assertSafeRange(offset, data.byteLength, this.byteLength);
    if (this.#findCached(offset, data.byteLength) !== null) return;
    this.#spans.push({ start: offset, end: offset + data.byteLength, data });
    this.#cachedBytes += data.byteLength;
    while (this.#cachedBytes > this.#maxCachedBytes && this.#spans.length > 1) {
      const evicted = this.#spans.shift();
      if (evicted) this.#cachedBytes -= evicted.data.byteLength;
    }
  }

  #findCached(offset: number, length: number): Uint8Array | null {
    const end = offset + length;
    for (const span of this.#spans) {
      if (span.start <= offset && end <= span.end) {
        const rel = offset - span.start;
        return span.data.subarray(rel, rel + length);
      }
    }
    return null;
  }

  async prefetchRanges(
    ranges: readonly { offset: number; length: number }[],
    options: CoalesceOptions = {},
  ): Promise<void> {
    const maxGap = options.maxGapBytes ?? 256 * 1024;
    const maxSpan = options.maxSpanBytes ?? 4 * 1024 * 1024;

    const missing: { start: number; end: number }[] = [];
    for (const r of ranges) {
      assertSafeRange(r.offset, r.length, this.byteLength);
      if (this.#findCached(r.offset, r.length) === null) {
        missing.push({ start: r.offset, end: r.offset + r.length });
      }
    }
    if (missing.length === 0) return;

    missing.sort((a, b) => a.start - b.start || a.end - b.end);

    const merged: { start: number; end: number }[] = [];
    for (const item of missing) {
      const prev = merged[merged.length - 1];
      if (
        prev &&
        item.start - prev.end <= maxGap &&
        Math.max(prev.end, item.end) - prev.start <= maxSpan
      ) {
        if (item.end > prev.end) prev.end = item.end;
      } else {
        merged.push({ start: item.start, end: item.end });
      }
    }

    await Promise.all(
      merged.map(async ({ start, end }) => {
        const len = end - start;
        const data = await this.#fetchAndCache(start, len);
        return data;
      }),
    );
  }

  async #fetchAndCache(offset: number, length: number): Promise<Uint8Array> {
    const cached = this.#findCached(offset, length);
    if (cached !== null) return cached;
    const key = `${offset}:${length}`;
    const existing = this.#inflight.get(key);
    if (existing) return existing;
    const promise = this.#inner
      .readRange(offset, length)
      .then((data) => {
        this.#spans.push({ start: offset, end: offset + length, data });
        this.#cachedBytes += data.byteLength;
        while (this.#cachedBytes > this.#maxCachedBytes && this.#spans.length > 1) {
          const evicted = this.#spans.shift();
          if (evicted) this.#cachedBytes -= evicted.data.byteLength;
        }
        this.#inflight.delete(key);
        return data;
      })
      .catch((err) => {
        this.#inflight.delete(key);
        throw err;
      });
    this.#inflight.set(key, promise);
    return promise;
  }

  async readRange(offset: number, length: number): Promise<Uint8Array> {
    assertSafeRange(offset, length, this.byteLength);
    const cached = this.#findCached(offset, length);
    if (cached !== null) return cached;
    return this.#fetchAndCache(offset, length);
  }
}

const ERR_BUFFER_TOO_SMALL = -2;
const NULL_SENTINEL_U32 = 0xffff_ffff;
const MAX_GROWTH_ATTEMPTS = 5;
const INITIAL_PLAN_CAP = 256 * 1024;
const INITIAL_DICT_CAP = 512 * 1024;

function assertSafeRange(offset: number, length: number, byteLength: number): void {
  if (
    !Number.isSafeInteger(byteLength) ||
    byteLength < 0 ||
    !Number.isSafeInteger(offset) ||
    !Number.isSafeInteger(length) ||
    offset < 0 ||
    length <= 0 ||
    offset + length > byteLength
  ) {
    throw new RangeError(
      `Invalid byte range [${offset}, ${offset + length}) for file length ${byteLength}`,
    );
  }
}

function assertValidRowRange(rowStart: number, rowEnd: number): void {
  if (
    !Number.isSafeInteger(rowStart) ||
    !Number.isSafeInteger(rowEnd) ||
    rowStart < 0 ||
    rowStart > rowEnd
  ) {
    throw new RangeError(`Invalid row range [${rowStart}, ${rowEnd})`);
  }
}

function assertValidTail(tail: Uint8Array, fileLength: number): void {
  if (!Number.isSafeInteger(fileLength) || fileLength < 0 || tail.length > fileLength) {
    throw new RangeError(`Invalid tail length ${tail.length} for file length ${fileLength}`);
  }
}

function sliceFromTail(
  tail: Uint8Array,
  fileLength: number,
  offset: number,
  length: number,
): Uint8Array | null {
  const tailStart = fileLength - tail.length;
  if (offset >= tailStart && offset + length <= fileLength) {
    const rel = offset - tailStart;
    return tail.subarray(rel, rel + length);
  }
  return null;
}

type RawZoneEntry = {
  zone: number;
  rowStart: number;
  rowEnd: number;
  min: number | boolean | string | null;
  minExact: boolean;
  max: number | boolean | string | null;
  maxExact: boolean;
  maxUnknown: boolean;
  nullCount: number | null;
  nanCount: number | null;
  isConstant: boolean | null;
};

type RawZoneTable = {
  colIndex: number;
  colName: string;
  dtype: string;
  valueType: VortexZoneValueType;
  isFloat: boolean;
  zoneLen: number;
  rowCount: number;
  entries: RawZoneEntry[];
};

function parseRawZoneValue(
  raw: number | boolean | string | null,
  valueType: VortexZoneValueType,
): VortexZoneValue | null {
  if (raw === null) return null;
  if (valueType === "i64" || valueType === "u64") {
    if (typeof raw === "string") return BigInt(raw);
    if (typeof raw === "number") return BigInt(raw);
    throw new Error(`Unexpected ${valueType} zone value: ${String(raw)}`);
  }
  if (valueType === "f64") {
    if (typeof raw === "number") return raw;
    if (raw === "NaN") return Number.NaN;
    if (raw === "Infinity") return Number.POSITIVE_INFINITY;
    if (raw === "-Infinity") return Number.NEGATIVE_INFINITY;
    if (typeof raw === "string") return Number(raw);
    throw new Error(`Unexpected f64 zone value: ${String(raw)}`);
  }
  if (valueType === "bool") {
    if (typeof raw === "boolean") return raw;
    throw new Error(`Unexpected bool zone value: ${String(raw)}`);
  }
  if (valueType === "str") {
    if (typeof raw === "string") return raw;
    throw new Error(`Unexpected str zone value: ${String(raw)}`);
  }
  return raw;
}

function parseRawZoneTable(raw: RawZoneTable): VortexZoneTable {
  const vt = raw.valueType;
  return {
    colIndex: raw.colIndex,
    colName: raw.colName,
    dtype: raw.dtype,
    valueType: vt,
    isFloat: raw.isFloat,
    zoneLen: raw.zoneLen,
    rowCount: raw.rowCount,
    entries: raw.entries.map((e) => ({
      zone: e.zone,
      rowStart: e.rowStart,
      rowEnd: e.rowEnd,
      min: parseRawZoneValue(e.min, vt),
      minExact: e.minExact,
      max: parseRawZoneValue(e.max, vt),
      maxExact: e.maxExact,
      maxUnknown: e.maxUnknown,
      nullCount: e.nullCount,
      nanCount: e.nanCount,
      isConstant: e.isConstant,
    })),
  };
}

/**
 * Normalizes half-open row intervals `[start, end)` into sorted, strictly disjoint,
 * coalesced ranges, dropping empty (`start >= end`) intervals.
 */
export function normalizeRowRanges(ranges: readonly VortexRowRange[]): VortexRowRange[] {
  const filtered: VortexRowRange[] = [];
  for (const r of ranges) {
    if (
      !Number.isSafeInteger(r.start) ||
      !Number.isSafeInteger(r.end) ||
      r.start < 0 ||
      r.end < 0
    ) {
      throw new RangeError(`Invalid row range [${r.start}, ${r.end})`);
    }
    if (r.start < r.end) {
      filtered.push({ start: r.start, end: r.end });
    }
  }
  if (filtered.length === 0) return [];
  filtered.sort((a, b) => a.start - b.start || a.end - b.end);

  const out: VortexRowRange[] = [];
  let cur = filtered[0];
  for (let i = 1; i < filtered.length; i++) {
    const nxt = filtered[i];
    if (nxt.start <= cur.end) {
      if (nxt.end > cur.end) {
        cur = { start: cur.start, end: nxt.end };
      }
    } else {
      out.push(cur);
      cur = nxt;
    }
  }
  out.push(cur);
  return out;
}

/** Computes the normalized intersection of two sets of row ranges. */
export function intersectRowRanges(
  a: readonly VortexRowRange[],
  b: readonly VortexRowRange[],
): VortexRowRange[] {
  const na = normalizeRowRanges(a);
  const nb = normalizeRowRanges(b);
  const out: VortexRowRange[] = [];
  let i = 0;
  let j = 0;
  while (i < na.length && j < nb.length) {
    const ra = na[i];
    const rb = nb[j];
    const lo = ra.start > rb.start ? ra.start : rb.start;
    const hi = ra.end < rb.end ? ra.end : rb.end;
    if (lo < hi) {
      out.push({ start: lo, end: hi });
    }
    if (ra.end < rb.end) {
      i++;
    } else {
      j++;
    }
  }
  return out;
}

/** Computes the normalized union of two sets of row ranges. */
export function unionRowRanges(
  a: readonly VortexRowRange[],
  b: readonly VortexRowRange[],
): VortexRowRange[] {
  if (a.length === 0) return normalizeRowRanges(b);
  if (b.length === 0) return normalizeRowRanges(a);
  const combined: VortexRowRange[] = [];
  for (const r of a) combined.push(r);
  for (const r of b) combined.push(r);
  return normalizeRowRanges(combined);
}

/**
 * Compares two strings in UTF-8 unsigned byte lexicographic order (identical to
 * Unicode code-point order), matching Vortex/Arrow/Parquet ordering.
 *
 * Unlike JS UTF-16 `<`/`>`, supplementary characters (`U+10000..U+10FFFF`) sort
 * AFTER `U+E000..U+FFFF`.
 */
export function compareUtf8(a: string, b: string): number {
  if (a === b) return 0;
  let i = 0;
  let j = 0;
  const al = a.length;
  const bl = b.length;
  while (i < al && j < bl) {
    const ca = a.codePointAt(i);
    const cb = b.codePointAt(j);
    if (ca === undefined || cb === undefined) break;
    if (ca !== cb) return ca < cb ? -1 : 1;
    i += ca > 0xffff ? 2 : 1;
    j += cb > 0xffff ? 2 : 1;
  }
  if (i < al) return 1;
  if (j < bl) return -1;
  return 0;
}

function isNanZoneValue(v: VortexZoneValue): boolean {
  return typeof v === "number" && Number.isNaN(v);
}

function compareBigIntToNumber(bi: bigint, num: number): number | null {
  if (Number.isNaN(num)) return null;
  if (num === Number.POSITIVE_INFINITY) return -1;
  if (num === Number.NEGATIVE_INFINITY) return 1;
  if (Number.isInteger(num)) {
    const nb = BigInt(num);
    return bi < nb ? -1 : bi > nb ? 1 : 0;
  }
  const fl = BigInt(Math.floor(num));
  return bi <= fl ? -1 : 1;
}

function cmpZoneValue(a: VortexZoneValue, b: VortexZoneValue): number | null {
  if (typeof a === "bigint") {
    if (typeof b === "bigint") return a < b ? -1 : a > b ? 1 : 0;
    if (typeof b === "number") return compareBigIntToNumber(a, b);
    return null;
  }
  if (typeof a === "number") {
    if (typeof b === "number") {
      if (Number.isNaN(a) || Number.isNaN(b)) return null;
      return a < b ? -1 : a > b ? 1 : 0;
    }
    if (typeof b === "bigint") {
      const c = compareBigIntToNumber(b, a);
      return c === null ? null : c === 0 ? 0 : -c;
    }
    return null;
  }
  if (typeof a === "boolean" && typeof b === "boolean") {
    return a === b ? 0 : a ? 1 : -1;
  }
  if (typeof a === "string" && typeof b === "string") {
    return compareUtf8(a, b);
  }
  return null;
}

function zoneCanMatchEq(entry: VortexZoneEntry, isFloat: boolean, val: VortexZoneValue): boolean {
  if (isNanZoneValue(val)) return true;
  const zrows = entry.rowEnd > entry.rowStart ? entry.rowEnd - entry.rowStart : 0;
  if (zrows === 0) return false;
  if (entry.nullCount !== null && entry.nullCount >= zrows) return false;
  if (isFloat && entry.nanCount !== null && entry.nanCount >= zrows) return false;
  if (entry.min !== null) {
    const c = cmpZoneValue(val, entry.min);
    if (c !== null && c < 0) return false;
  }
  if (!entry.maxUnknown && entry.max !== null) {
    const c = cmpZoneValue(val, entry.max);
    if (c !== null && c > 0) return false;
  }
  return true;
}

function zoneCanMatchLeaf(
  entry: VortexZoneEntry,
  isFloat: boolean,
  predicate: Exclude<VortexZonePredicate, { op: "and" | "or" }>,
): boolean {
  const zrows = entry.rowEnd > entry.rowStart ? entry.rowEnd - entry.rowStart : 0;
  if (zrows === 0) return false;
  const allNull = entry.nullCount !== null && entry.nullCount >= zrows;
  const noNulls = entry.nullCount === 0;
  const allNans = isFloat && entry.nanCount !== null && entry.nanCount >= zrows;
  const noNans = !isFloat || entry.nanCount === 0;

  switch (predicate.op) {
    case "isNull":
      return !noNulls;
    case "isNotNull":
      return !allNull;
    case "eq":
      return zoneCanMatchEq(entry, isFloat, predicate.value);
    case "neq": {
      if (isNanZoneValue(predicate.value)) return true;
      if (
        noNulls &&
        noNans &&
        entry.minExact &&
        entry.maxExact &&
        !entry.maxUnknown &&
        entry.min !== null &&
        entry.max !== null
      ) {
        if (
          cmpZoneValue(entry.min, predicate.value) === 0 &&
          cmpZoneValue(entry.max, predicate.value) === 0
        ) {
          return false;
        }
      }
      return true;
    }
    case "lt": {
      if (isNanZoneValue(predicate.value)) return true;
      if (allNull || allNans) return false;
      if (entry.min !== null) {
        const c = cmpZoneValue(entry.min, predicate.value);
        if (c !== null && c >= 0) return false;
      }
      return true;
    }
    case "lte": {
      if (isNanZoneValue(predicate.value)) return true;
      if (allNull || allNans) return false;
      if (entry.min !== null) {
        const c = cmpZoneValue(entry.min, predicate.value);
        if (c !== null && c > 0) return false;
      }
      return true;
    }
    case "gt": {
      if (isNanZoneValue(predicate.value)) return true;
      if (allNull || allNans) return false;
      if (!entry.maxUnknown && entry.max !== null) {
        const c = cmpZoneValue(entry.max, predicate.value);
        if (c !== null && c <= 0) return false;
      }
      return true;
    }
    case "gte": {
      if (isNanZoneValue(predicate.value)) return true;
      if (allNull || allNans) return false;
      if (!entry.maxUnknown && entry.max !== null) {
        const c = cmpZoneValue(entry.max, predicate.value);
        if (c !== null && c < 0) return false;
      }
      return true;
    }
    case "in": {
      if (predicate.values.length === 0 || allNull || allNans) return false;
      for (const v of predicate.values) {
        if (zoneCanMatchEq(entry, isFloat, v)) return true;
      }
      return false;
    }
  }
}

/**
 * Soundly prunes a single `VortexZoneTable` against `predicate`, returning sorted,
 * coalesced surviving row ranges. A zone is eliminated only when `predicate` is
 * provably false for every row in that zone.
 */
export function pruneZoneTable(
  table: VortexZoneTable,
  predicate: VortexZonePredicate,
): VortexRowRange[] {
  const allEntriesRanges = (): VortexRowRange[] => {
    const raw: VortexRowRange[] = [];
    for (const e of table.entries) {
      raw.push({ start: e.rowStart, end: e.rowEnd });
    }
    return normalizeRowRanges(raw);
  };

  if ("predicates" in predicate) {
    if (predicate.op === "and") {
      let acc = allEntriesRanges();
      for (const child of predicate.predicates) {
        const sub = pruneZoneTable(table, child);
        acc = intersectRowRanges(acc, sub);
        if (acc.length === 0) return [];
      }
      return acc;
    }
    if (predicate.predicates.length === 0) return [];
    let acc: VortexRowRange[] = [];
    for (const child of predicate.predicates) {
      const sub = pruneZoneTable(table, child);
      acc = unionRowRanges(acc, sub);
    }
    return acc;
  }
  if (predicate.column !== table.colName) {
    return allEntriesRanges();
  }
  const raw: VortexRowRange[] = [];
  for (const e of table.entries) {
    if (zoneCanMatchLeaf(e, table.isFloat, predicate)) {
      raw.push({ start: e.rowStart, end: e.rowEnd });
    }
  }
  return normalizeRowRanges(raw);
}

/** Collects all unique column names referenced by `predicate` in encounter order. */
export function collectPredicateColumns(predicate: VortexZonePredicate): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const visit = (p: VortexZonePredicate): void => {
    if ("predicates" in p) {
      for (const child of p.predicates) {
        visit(child);
      }
    } else if (!seen.has(p.column)) {
      seen.add(p.column);
      out.push(p.column);
    }
  };
  visit(predicate);
  return out;
}

function collectPlanByteRanges(
  plan: readonly VortexChunkPlanItem[],
  rowStart: number,
  rowEnd: number,
  byteLength: number,
  seen: Set<string>,
  out: { offset: number; length: number }[],
): void {
  const push = (offset: number, length: number): void => {
    assertSafeRange(offset, length, byteLength);
    const key = `${offset}:${length}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ offset, length });
    }
  };
  for (const item of plan) {
    if (item.kind === "flat") {
      const sliceStart = Math.max(0, rowStart - item.rowOffset);
      const sliceEnd = Math.min(item.rows, rowEnd - item.rowOffset);
      if (sliceEnd <= sliceStart) continue;
      push(item.offset, item.len);
    } else if (item.kind === "dict") {
      let hasOverlap = false;
      for (const cItem of item.codes) {
        const sliceStart = Math.max(0, rowStart - cItem.rowOffset);
        const sliceEnd = Math.min(cItem.rows, rowEnd - cItem.rowOffset);
        if (sliceEnd > sliceStart) {
          hasOverlap = true;
          push(cItem.offset, cItem.len);
        }
      }
      if (hasOverlap) {
        for (const vItem of item.values) {
          push(vItem.offset, vItem.len);
        }
      }
    }
  }
}

type TailPlanCache = {
  fileLength: number;
  meta?: VortexTailMetadata;
  fullColPlans: Map<number, VortexChunkPlanItem[]>;
  colZonePlans: Map<number, VortexZoneMapPlan[]>;
};

function sliceColumnPlan(
  fullPlan: readonly VortexChunkPlanItem[],
  rowStart: number,
  rowEnd: number,
): VortexChunkPlanItem[] {
  if (rowStart >= rowEnd || fullPlan.length === 0) return [];
  // Fast binary search when all items are flat (the common case for Vortex files)
  let allFlat = true;
  for (let i = 0; i < fullPlan.length; i++) {
    if (fullPlan[i].kind !== "flat") {
      allFlat = false;
      break;
    }
  }
  if (allFlat) {
    const flat = fullPlan as readonly VortexFlatChunkPlan[];
    let lo = 0;
    let hi = flat.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (flat[mid].rowOffset + flat[mid].rows <= rowStart) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const out: VortexChunkPlanItem[] = [];
    for (let i = lo; i < flat.length; i++) {
      const item = flat[i];
      if (item.rowOffset >= rowEnd) break;
      out.push(item);
    }
    return out;
  }

  const out: VortexChunkPlanItem[] = [];
  for (const item of fullPlan) {
    if (item.kind === "flat") {
      if (item.rowOffset + item.rows > rowStart && item.rowOffset < rowEnd) {
        out.push(item);
      }
    } else if (item.kind === "dict") {
      const overlappingCodes: VortexFlatChunkPlan[] = [];
      for (const c of item.codes) {
        if (c.rowOffset + c.rows > rowStart && c.rowOffset < rowEnd) {
          overlappingCodes.push(c);
        }
      }
      if (overlappingCodes.length > 0) {
        out.push({
          kind: "dict",
          codesPtype: item.codesPtype,
          values: item.values,
          codes: overlappingCodes,
        });
      }
    }
  }
  return out;
}

/**
 * Evaluates a `VortexZonePredicate` synchronously against pre-decoded column
 * zone tables. Lets sessions cache decoded `VortexZoneTable`s across queries.
 */
export function evaluateZonePredicate(
  tailMeta: VortexTailMetadata,
  zoneMapsByCol: ReadonlyMap<number, readonly VortexZoneTable[]>,
  predicate: VortexZonePredicate,
): VortexRowRange[] {
  if (tailMeta.rows <= 0) return [];
  const colIndexByName = new Map<string, number>();
  for (let i = 0; i < tailMeta.columns.length; i++) {
    const name = tailMeta.columns[i].name;
    if (!colIndexByName.has(name)) {
      colIndexByName.set(name, i);
    }
  }
  const makeFull = (): VortexRowRange[] => [{ start: 0, end: tailMeta.rows }];
  const evaluate = (p: VortexZonePredicate): VortexRowRange[] => {
    if ("predicates" in p) {
      if (p.op === "and") {
        let acc = makeFull();
        for (const child of p.predicates) {
          const sub = evaluate(child);
          acc = intersectRowRanges(acc, sub);
          if (acc.length === 0) return [];
        }
        return acc;
      }
      if (p.predicates.length === 0) return [];
      let acc: VortexRowRange[] = [];
      for (const child of p.predicates) {
        const sub = evaluate(child);
        acc = unionRowRanges(acc, sub);
      }
      return acc;
    }
    const colIdx = colIndexByName.get(p.column);
    if (colIdx === undefined) return makeFull();
    const tables = zoneMapsByCol.get(colIdx);
    if (!tables || tables.length === 0) return makeFull();
    let acc = makeFull();
    for (const tbl of tables) {
      const sub = pruneZoneTable(tbl, p);
      acc = intersectRowRanges(acc, sub);
      if (acc.length === 0) return [];
    }
    return acc;
  };
  return evaluate(predicate);
}

export class BloodVortexRuntime {
  readonly exports: BloodVortexExports;
  private readonly decoder = new TextDecoder("utf-8");
  private readonly tailCaches = new WeakMap<Uint8Array, TailPlanCache>();
  private pinnedTail: { tail: Uint8Array; ptr: number; allocLen: number; refs: number } | null =
    null;

  constructor(instance: WebAssembly.Instance) {
    this.exports = instance.exports as unknown as BloodVortexExports;
    this.exports.__wasm_call_ctors?.();
  }

  static async instantiate(wasmBytes: BufferSource): Promise<BloodVortexRuntime> {
    const result = (await WebAssembly.instantiate(wasmBytes)) as
      | WebAssembly.Instance
      | { instance: WebAssembly.Instance };
    const instance = "instance" in result ? result.instance : result;
    return new BloodVortexRuntime(instance);
  }

  version(): number {
    return this.exports.vb_version() >>> 0;
  }

  private getTailCache(tail: Uint8Array, fileLength: number): TailPlanCache {
    const existing = this.tailCaches.get(tail);
    if (existing && existing.fileLength === fileLength) return existing;
    const fresh: TailPlanCache = {
      fileLength,
      fullColPlans: new Map(),
      colZonePlans: new Map(),
    };
    this.tailCaches.set(tail, fresh);
    return fresh;
  }

  private safeFree(ptr: number, len: number): void {
    try {
      this.exports.blood_free(ptr, len);
    } catch {
      // Blood 0.0.27+ retires a wasm32 instance after a trap; avoid masking the
      // original WebAssembly.RuntimeError when cleaning up in `finally`.
    }
  }

  private acquireTailPtr(tail: Uint8Array): { ptr: number; release: () => void } {
    if (this.pinnedTail && this.pinnedTail.tail === tail) {
      const slot = this.pinnedTail;
      slot.refs += 1;
      return {
        ptr: slot.ptr,
        release: () => {
          slot.refs -= 1;
          if (slot.refs === 0) {
            if (this.pinnedTail === slot) this.pinnedTail = null;
            this.safeFree(slot.ptr, slot.allocLen);
          }
        },
      };
    }
    const allocLen = Math.max(tail.length, 1);
    const ptr = this.exports.blood_alloc(allocLen, 16) >>> 0;
    if (!ptr) {
      throw new Error(`blood-vortex WASM allocation failed (${allocLen} bytes)`);
    }
    new Uint8Array(this.exports.memory.buffer, ptr, tail.length).set(tail);
    if (!this.pinnedTail) {
      const slot = { tail, ptr, allocLen, refs: 1 };
      this.pinnedTail = slot;
      return {
        ptr,
        release: () => {
          slot.refs -= 1;
          if (slot.refs === 0) {
            if (this.pinnedTail === slot) this.pinnedTail = null;
            this.safeFree(slot.ptr, slot.allocLen);
          }
        },
      };
    }
    return {
      ptr,
      release: () => {
        this.safeFree(ptr, allocLen);
      },
    };
  }

  private withTailPtr<T>(tail: Uint8Array, fn: (tailPtr: number) => T): T {
    const lease = this.acquireTailPtr(tail);
    try {
      return fn(lease.ptr);
    } finally {
      lease.release();
    }
  }

  private async withTailPtrAsync<T>(
    tail: Uint8Array,
    fn: (tailPtr: number) => Promise<T>,
  ): Promise<T> {
    const lease = this.acquireTailPtr(tail);
    try {
      return await fn(lease.ptr);
    } finally {
      lease.release();
    }
  }

  inspectTail(tail: Uint8Array, fileLength: number): VortexTailMetadata {
    const cache = this.getTailCache(tail, fileLength);
    if (cache.meta) return cache.meta;
    const meta = this.withTailPtr(tail, (tailPtr) => {
      let cap = INITIAL_PLAN_CAP;
      for (let attempt = 0; attempt < MAX_GROWTH_ATTEMPTS; attempt++) {
        const res = this.withAlloc(cap, 16, (outPtr) => {
          const n = this.exports.vb_inspect_tail(
            tailPtr,
            tail.length,
            BigInt(fileLength),
            outPtr,
            cap,
          );
          if (n === ERR_BUFFER_TOO_SMALL) return null;
          if (n < 0) throw new Error(`vb_inspect_tail failed (${n})`);
          const json = this.decoder.decode(new Uint8Array(this.exports.memory.buffer, outPtr, n));
          return JSON.parse(json) as VortexTailMetadata;
        });
        if (res !== null) return res;
        cap *= 4;
      }
      throw new Error("vb_inspect_tail exceeded maximum buffer capacity");
    });
    cache.meta = meta;
    return meta;
  }

  private withAlloc<T>(byteLen: number, align: number, fn: (ptr: number) => T): T {
    if (!Number.isSafeInteger(byteLen) || byteLen < 0) {
      throw new RangeError(`Invalid WASM allocation size: ${byteLen}`);
    }
    const allocLen = Math.max(byteLen, 1);
    const ptr = this.exports.blood_alloc(allocLen, align) >>> 0;
    if (!ptr) {
      throw new Error(`blood-vortex WASM allocation failed (${allocLen} bytes)`);
    }
    try {
      return fn(ptr);
    } finally {
      this.safeFree(ptr, allocLen);
    }
  }

  private decodeStringBuffer(bufPtr: number, byteLen: number): (string | null)[] {
    const raw = new Uint8Array(this.exports.memory.buffer, bufPtr, byteLen);
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const count = dv.getUint32(0, true);
    const out: (string | null)[] = [];
    let pos = 4;
    for (let i = 0; i < count; i++) {
      const slen = dv.getUint32(pos, true);
      pos += 4;
      if (slen === NULL_SENTINEL_U32) {
        out.push(null);
      } else {
        out.push(this.decoder.decode(raw.subarray(pos, pos + slen)));
        pos += slen;
      }
    }
    return out;
  }

  private planColumnChunksWithTailPtr(
    tailPtr: number,
    tailLen: number,
    fileLength: number,
    colIdx: number,
    rowStart: number,
    rowEnd: number,
  ): VortexChunkPlanItem[] {
    assertValidRowRange(rowStart, rowEnd);
    if (rowStart === rowEnd) return [];

    let cap = INITIAL_PLAN_CAP;
    for (let attempt = 0; attempt < MAX_GROWTH_ATTEMPTS; attempt++) {
      const res = this.withAlloc(cap, 16, (planPtr) => {
        const n = this.exports.vb_plan_col_chunks(
          tailPtr,
          tailLen,
          BigInt(fileLength),
          colIdx,
          BigInt(rowStart),
          BigInt(rowEnd),
          planPtr,
          cap,
        );
        if (n === ERR_BUFFER_TOO_SMALL) return null;
        if (n < 0) throw new Error(`vb_plan_col_chunks failed (${n})`);
        const json = this.decoder.decode(new Uint8Array(this.exports.memory.buffer, planPtr, n));
        return JSON.parse(json) as VortexChunkPlanItem[];
      });
      if (res !== null) return res;
      cap *= 4;
    }
    throw new Error("vb_plan_col_chunks exceeded maximum buffer capacity");
  }

  private getFullColumnPlan(
    tail: Uint8Array,
    tailPtr: number,
    fileLength: number,
    colIdx: number,
  ): VortexChunkPlanItem[] {
    const cache = this.getTailCache(tail, fileLength);
    let full = cache.fullColPlans.get(colIdx);
    if (!full) {
      const meta = cache.meta ?? this.inspectTail(tail, fileLength);
      full =
        meta.rows === 0
          ? []
          : this.planColumnChunksWithTailPtr(tailPtr, tail.length, fileLength, colIdx, 0, meta.rows);
      cache.fullColPlans.set(colIdx, full);
    }
    return full;
  }

  planColumnChunks(
    tail: Uint8Array,
    fileLength: number,
    colIdx: number,
    rowStart: number,
    rowEnd: number,
  ): VortexChunkPlanItem[] {
    assertValidRowRange(rowStart, rowEnd);
    if (rowStart === rowEnd) return [];

    const cache = this.getTailCache(tail, fileLength);
    const cachedFull = cache.fullColPlans.get(colIdx);
    if (cachedFull) {
      return sliceColumnPlan(cachedFull, rowStart, rowEnd);
    }
    return this.withTailPtr(tail, (tailPtr) => {
      const full = this.getFullColumnPlan(tail, tailPtr, fileLength, colIdx);
      return sliceColumnPlan(full, rowStart, rowEnd);
    });
  }

  private planColumnZonesWithTailPtr(
    tailPtr: number,
    tailLen: number,
    fileLength: number,
    colIdx: number,
  ): VortexZoneMapPlan[] {
    let cap = INITIAL_PLAN_CAP;
    for (let attempt = 0; attempt < MAX_GROWTH_ATTEMPTS; attempt++) {
      const res = this.withAlloc(cap, 16, (planPtr) => {
        const n = this.exports.vb_plan_col_zones(
          tailPtr,
          tailLen,
          BigInt(fileLength),
          colIdx,
          planPtr,
          cap,
        );
        if (n === ERR_BUFFER_TOO_SMALL) return null;
        if (n < 0) throw new Error(`vb_plan_col_zones failed (${n})`);
        const json = this.decoder.decode(new Uint8Array(this.exports.memory.buffer, planPtr, n));
        return JSON.parse(json) as VortexZoneMapPlan[];
      });
      if (res !== null) return res;
      cap *= 4;
    }
    throw new Error("vb_plan_col_zones exceeded maximum buffer capacity");
  }

  private getCachedColumnZones(
    tail: Uint8Array,
    tailPtr: number,
    fileLength: number,
    colIdx: number,
  ): VortexZoneMapPlan[] {
    const cache = this.getTailCache(tail, fileLength);
    let plans = cache.colZonePlans.get(colIdx);
    if (!plans) {
      plans = this.planColumnZonesWithTailPtr(tailPtr, tail.length, fileLength, colIdx);
      cache.colZonePlans.set(colIdx, plans);
    }
    return plans;
  }

  planColumnZones(tail: Uint8Array, fileLength: number, colIdx: number): VortexZoneMapPlan[] {
    assertValidTail(tail, fileLength);
    const cache = this.getTailCache(tail, fileLength);
    const cached = cache.colZonePlans.get(colIdx);
    if (cached) return cached;
    return this.withTailPtr(tail, (tailPtr) =>
      this.getCachedColumnZones(tail, tailPtr, fileLength, colIdx),
    );
  }

  private decodeZoneMapChunkWithTailPtr(
    tailPtr: number,
    tailLen: number,
    fileLength: number,
    colIdx: number,
    zoneMapIdx: number,
    seg: Uint8Array,
    zoneOffset: number,
    zoneRows: number,
  ): VortexZoneTable {
    if (
      !Number.isSafeInteger(zoneOffset) ||
      !Number.isSafeInteger(zoneRows) ||
      zoneOffset < 0 ||
      zoneRows < 0
    ) {
      throw new RangeError(`Invalid zone slice [${zoneOffset}, +${zoneRows})`);
    }
    return this.withAlloc(seg.length, 16, (segPtr) => {
      new Uint8Array(this.exports.memory.buffer, segPtr, seg.length).set(seg);
      let cap = INITIAL_PLAN_CAP;
      for (let attempt = 0; attempt < MAX_GROWTH_ATTEMPTS; attempt++) {
        const res = this.withAlloc(cap, 16, (outPtr) => {
          const n = this.exports.vb_decode_zone_map(
            tailPtr,
            tailLen,
            BigInt(fileLength),
            colIdx,
            zoneMapIdx,
            segPtr,
            seg.length,
            BigInt(zoneOffset),
            BigInt(zoneRows),
            outPtr,
            cap,
          );
          if (n === ERR_BUFFER_TOO_SMALL) return null;
          if (n < 0) throw new Error(`vb_decode_zone_map failed (${n})`);
          const json = this.decoder.decode(new Uint8Array(this.exports.memory.buffer, outPtr, n));
          return parseRawZoneTable(JSON.parse(json) as RawZoneTable);
        });
        if (res !== null) return res;
        cap *= 4;
      }
      throw new Error("vb_decode_zone_map exceeded maximum buffer capacity");
    });
  }

  decodeZoneMapChunk(
    tail: Uint8Array,
    fileLength: number,
    colIdx: number,
    zoneMapIdx: number,
    seg: Uint8Array,
    zoneOffset: number,
    zoneRows: number,
  ): VortexZoneTable {
    assertValidTail(tail, fileLength);
    return this.withAlloc(tail.length, 16, (tailPtr) => {
      new Uint8Array(this.exports.memory.buffer, tailPtr, tail.length).set(tail);
      return this.decodeZoneMapChunkWithTailPtr(
        tailPtr,
        tail.length,
        fileLength,
        colIdx,
        zoneMapIdx,
        seg,
        zoneOffset,
        zoneRows,
      );
    });
  }

  async readColumnZoneMaps(
    reader: RangeReader,
    tail: Uint8Array,
    colIdx: number,
  ): Promise<VortexZoneTable[]> {
    const map = await this.readColumnsZoneMaps(reader, tail, [colIdx]);
    return map.get(colIdx) ?? [];
  }

  async readColumnsZoneMaps(
    reader: RangeReader,
    tail: Uint8Array,
    colIndices: readonly number[],
  ): Promise<Map<number, VortexZoneTable[]>> {
    assertValidTail(tail, reader.byteLength);
    const uniqueCols = Array.from(new Set(colIndices));
    if (uniqueCols.length === 0) return new Map();

    return this.withTailPtrAsync(tail, async (tailPtr) => {
      const plansByCol = new Map<number, VortexZoneMapPlan[]>();
      const missingSeen = new Set<string>();
      const missingRanges: { offset: number; length: number }[] = [];

      for (const colIdx of uniqueCols) {
        const plans = this.getCachedColumnZones(tail, tailPtr, reader.byteLength, colIdx);
        plansByCol.set(colIdx, plans);
        for (const plan of plans) {
          for (const ch of plan.chunks) {
            assertSafeRange(ch.offset, ch.len, reader.byteLength);
            if (sliceFromTail(tail, reader.byteLength, ch.offset, ch.len) === null) {
              const key = `${ch.offset}:${ch.len}`;
              if (!missingSeen.has(key)) {
                missingSeen.add(key);
                missingRanges.push({ offset: ch.offset, length: ch.len });
              }
            }
          }
        }
      }

      if (missingRanges.length > 0 && reader instanceof CoalescingRangeReader) {
        await reader.prefetchRanges(missingRanges);
      }

      const result = new Map<number, VortexZoneTable[]>();
      for (const colIdx of uniqueCols) {
        const plans = plansByCol.get(colIdx) ?? [];
        const tables: VortexZoneTable[] = [];
        for (const plan of plans) {
          let merged: VortexZoneTable | null = null;
          for (const ch of plan.chunks) {
            const seg =
              sliceFromTail(tail, reader.byteLength, ch.offset, ch.len) ??
              (await reader.readRange(ch.offset, ch.len));
            const part = this.decodeZoneMapChunkWithTailPtr(
              tailPtr,
              tail.length,
              reader.byteLength,
              colIdx,
              plan.zoneMapIndex,
              seg,
              ch.zoneOffset,
              ch.zoneRows,
            );
            if (merged === null) {
              merged = part;
            } else {
              for (const e of part.entries) {
                merged.entries.push(e);
              }
            }
          }
          if (merged !== null) {
            tables.push(merged);
          }
        }
        // Coalesce chunk-partitioned zoned plans (vortex.chunked of vortex.zoned)
        // whose [rowOffset, rowOffset + rowCount) form a contiguous partition into
        // one unified ZoneTable so evaluateZonePredicate unions their exact ranges.
        if (plans.length > 1 && tables.length === plans.length) {
          let expectedOff = 0;
          let isPartition = true;
          for (const p of plans) {
            const ro = p.rowOffset ?? 0;
            if (ro !== expectedOff) {
              isPartition = false;
              break;
            }
            expectedOff += p.rowCount;
          }
          if (isPartition && expectedOff > 0) {
            const combinedEntries: VortexZoneEntry[] = [];
            let zSeq = 0;
            for (const tbl of tables) {
              for (const e of tbl.entries) {
                combinedEntries.push({ ...e, zone: zSeq++ });
              }
            }
            const first = tables[0];
            result.set(colIdx, [
              {
                ...first,
                zoneLen: 0,
                rowCount: expectedOff,
                entries: combinedEntries,
              },
            ]);
            continue;
          }
        }
        result.set(colIdx, tables);
      }
      return result;
    });
  }

  async pruneRowRanges(
    reader: RangeReader,
    tail: Uint8Array,
    tailMeta: VortexTailMetadata,
    predicate: VortexZonePredicate,
  ): Promise<VortexRowRange[]> {
    if (tailMeta.rows <= 0) return [];

    const colIndexByName = new Map<string, number>();
    for (let i = 0; i < tailMeta.columns.length; i++) {
      const name = tailMeta.columns[i].name;
      if (!colIndexByName.has(name)) {
        colIndexByName.set(name, i);
      }
    }

    const refColIndices: number[] = [];
    for (const name of collectPredicateColumns(predicate)) {
      const idx = colIndexByName.get(name);
      if (idx !== undefined) {
        refColIndices.push(idx);
      }
    }

    const zoneMapsByCol = await this.readColumnsZoneMaps(reader, tail, refColIndices);
    return evaluateZonePredicate(tailMeta, zoneMapsByCol, predicate);
  }

  private decodeFlatI64(
    tailPtr: number,
    tailLen: number,
    fileLength: number,
    colIdx: number,
    seg: Uint8Array,
    rows: number,
    sliceStart = 0,
    sliceLen = rows,
  ): { values: BigInt64Array; valid: Uint8Array } {
    return this.withAlloc(seg.length, 16, (segPtr) =>
      this.withAlloc(sliceLen * 8, 8, (valPtr) =>
        this.withAlloc(sliceLen, 16, (validPtr) => {
          new Uint8Array(this.exports.memory.buffer, segPtr, seg.length).set(seg);
          const n = this.exports.vb_decode_flat_i64_valid(
            tailPtr,
            tailLen,
            BigInt(fileLength),
            colIdx,
            segPtr,
            seg.length,
            BigInt(rows),
            BigInt(sliceStart),
            BigInt(sliceLen),
            valPtr,
            sliceLen,
            validPtr,
            sliceLen,
          );
          if (n < 0) throw new Error(`vb_decode_flat_i64_valid failed (${n})`);
          return {
            values: new BigInt64Array(this.exports.memory.buffer, valPtr, n).slice(),
            valid: new Uint8Array(this.exports.memory.buffer, validPtr, n).slice(),
          };
        }),
      ),
    );
  }

  private decodeDictCodes(
    tailPtr: number,
    tailLen: number,
    fileLength: number,
    codesPtype: number,
    seg: Uint8Array,
    rows: number,
  ): Uint32Array {
    return this.withAlloc(seg.length, 16, (segPtr) =>
      this.withAlloc(rows * 4, 4, (codePtr) => {
        new Uint8Array(this.exports.memory.buffer, segPtr, seg.length).set(seg);
        const cn = this.exports.vb_decode_dict_codes_u32(
          tailPtr,
          tailLen,
          BigInt(fileLength),
          codesPtype,
          segPtr,
          seg.length,
          BigInt(rows),
          codePtr,
          rows,
        );
        if (cn < 0) throw new Error(`vb_decode_dict_codes_u32 failed (${cn})`);
        return new Uint32Array(this.exports.memory.buffer, codePtr, cn).slice();
      }),
    );
  }

  private decodeFlatStrRaw(
    tailPtr: number,
    tailLen: number,
    fileLength: number,
    colIdx: number,
    seg: Uint8Array,
    rows: number,
  ): (string | null)[] {
    return this.withAlloc(seg.length, 16, (segPtr) => {
      new Uint8Array(this.exports.memory.buffer, segPtr, seg.length).set(seg);
      let cap = INITIAL_DICT_CAP;
      for (let attempt = 0; attempt < MAX_GROWTH_ATTEMPTS; attempt++) {
        const res = this.withAlloc(cap, 16, (outPtr) => {
          const n = this.exports.vb_decode_flat_str_raw(
            tailPtr,
            tailLen,
            BigInt(fileLength),
            colIdx,
            segPtr,
            seg.length,
            BigInt(rows),
            outPtr,
            cap,
          );
          if (n === ERR_BUFFER_TOO_SMALL) return null;
          if (n < 0) throw new Error(`vb_decode_flat_str_raw failed (${n})`);
          return this.decodeStringBuffer(outPtr, n);
        });
        if (res !== null) return res;
        cap *= 4;
      }
      throw new Error("vb_decode_flat_str_raw exceeded maximum buffer capacity");
    });
  }

  private decodeFlatDictStr(
    tailPtr: number,
    tailLen: number,
    fileLength: number,
    colIdx: number,
    seg: Uint8Array,
    rows: number,
    sliceStart = 0,
    sliceLen = rows,
  ): { codes: Uint32Array; dict: (string | null)[] } {
    return this.withAlloc(seg.length, 16, (segPtr) =>
      this.withAlloc(sliceLen * 4, 4, (codePtr) => {
        new Uint8Array(this.exports.memory.buffer, segPtr, seg.length).set(seg);
        let cap = INITIAL_DICT_CAP;
        for (let attempt = 0; attempt < MAX_GROWTH_ATTEMPTS; attempt++) {
          const res = this.withAlloc(cap, 16, (dictPtr) => {
            const dn = this.exports.vb_decode_flat_dict_str(
              tailPtr,
              tailLen,
              BigInt(fileLength),
              colIdx,
              segPtr,
              seg.length,
              BigInt(rows),
              BigInt(sliceStart),
              BigInt(sliceLen),
              codePtr,
              sliceLen,
              dictPtr,
              cap,
            );
            if (dn === ERR_BUFFER_TOO_SMALL) return null;
            if (dn < 0) throw new Error(`vb_decode_flat_dict_str failed (${dn})`);
            return {
              codes: new Uint32Array(this.exports.memory.buffer, codePtr, sliceLen).slice(),
              dict: this.decodeStringBuffer(dictPtr, dn),
            };
          });
          if (res !== null) return res;
          cap *= 4;
        }
        throw new Error("vb_decode_flat_dict_str exceeded maximum buffer capacity");
      }),
    );
  }

  private async decodeI64PlanItems(
    reader: RangeReader,
    tailPtr: number,
    tailLen: number,
    colIdx: number,
    plan: readonly VortexChunkPlanItem[],
    rowStart: number,
    rowEnd: number,
    chunks: VortexI64Chunk[],
  ): Promise<void> {
    for (const item of plan) {
      if (item.kind === "flat") {
        assertSafeRange(item.offset, item.len, reader.byteLength);
        const sliceStart = Math.max(0, rowStart - item.rowOffset);
        const sliceEnd = Math.min(item.rows, rowEnd - item.rowOffset);
        const sliceLen = sliceEnd - sliceStart;
        if (sliceLen <= 0) continue;
        const seg = await reader.readRange(item.offset, item.len);
        const decoded = this.decodeFlatI64(
          tailPtr,
          tailLen,
          reader.byteLength,
          colIdx,
          seg,
          item.rows,
          sliceStart,
          sliceLen,
        );
        chunks.push({
          rowOffset: item.rowOffset + sliceStart,
          rows: decoded.values.length,
          ...decoded,
        });
      } else if (item.kind === "dict") {
        const overlappingCodes: {
          cItem: VortexFlatChunkPlan;
          sliceStart: number;
          sliceLen: number;
        }[] = [];
        for (const cItem of item.codes) {
          const sliceStart = Math.max(0, rowStart - cItem.rowOffset);
          const sliceEnd = Math.min(cItem.rows, rowEnd - cItem.rowOffset);
          const sliceLen = sliceEnd - sliceStart;
          if (sliceLen > 0) {
            overlappingCodes.push({ cItem, sliceStart, sliceLen });
          }
        }
        if (overlappingCodes.length === 0) continue;

        // Decode full dictionary values preserving exact positional indexing
        const dictValues: bigint[] = [];
        const dictValid: number[] = [];
        for (const vItem of item.values) {
          assertSafeRange(vItem.offset, vItem.len, reader.byteLength);
          const vSeg = await reader.readRange(vItem.offset, vItem.len);
          const decoded = this.decodeFlatI64(
            tailPtr,
            tailLen,
            reader.byteLength,
            colIdx,
            vSeg,
            vItem.rows,
          );
          for (let i = 0; i < decoded.values.length; i++) {
            dictValues.push(decoded.values[i]);
            dictValid.push(decoded.valid[i]);
          }
        }
        for (const { cItem, sliceStart, sliceLen } of overlappingCodes) {
          assertSafeRange(cItem.offset, cItem.len, reader.byteLength);
          const cSeg = await reader.readRange(cItem.offset, cItem.len);
          const codes = this.decodeDictCodes(
            tailPtr,
            tailLen,
            reader.byteLength,
            item.codesPtype,
            cSeg,
            cItem.rows,
          );
          const values = new BigInt64Array(sliceLen);
          const valid = new Uint8Array(sliceLen);
          for (let i = 0; i < sliceLen; i++) {
            const code = codes[sliceStart + i];
            if (code === NULL_SENTINEL_U32) {
              values[i] = 0n;
              valid[i] = 0;
            } else if (code < dictValues.length) {
              values[i] = dictValues[code];
              valid[i] = dictValid[code];
            } else {
              throw new Error(`Dictionary code ${code} out of bounds (${dictValues.length})`);
            }
          }
          chunks.push({
            rowOffset: cItem.rowOffset + sliceStart,
            rows: sliceLen,
            values,
            valid,
          });
        }
      } else {
        throw new Error(`Unsupported chunk plan kind in readI64ColumnRange`);
      }
    }
  }

  async readI64ColumnRange(
    reader: RangeReader,
    tail: Uint8Array,
    colIdx: number,
    rowStart: number,
    rowEnd: number,
  ): Promise<VortexI64Chunk[]> {
    assertValidRowRange(rowStart, rowEnd);
    if (rowStart === rowEnd) return [];
    return this.withTailPtrAsync(tail, async (tailPtr) => {
      const full = this.getFullColumnPlan(tail, tailPtr, reader.byteLength, colIdx);
      const plan = sliceColumnPlan(full, rowStart, rowEnd);
      const chunks: VortexI64Chunk[] = [];
      await this.decodeI64PlanItems(
        reader,
        tailPtr,
        tail.length,
        colIdx,
        plan,
        rowStart,
        rowEnd,
        chunks,
      );
      return chunks;
    });
  }

  async readI64ColumnRanges(
    reader: RangeReader,
    tail: Uint8Array,
    colIdx: number,
    ranges: readonly VortexRowRange[],
  ): Promise<VortexI64Chunk[]> {
    const norm = normalizeRowRanges(ranges);
    if (norm.length === 0) return [];
    return this.withTailPtrAsync(tail, async (tailPtr) => {
      const full = this.getFullColumnPlan(tail, tailPtr, reader.byteLength, colIdx);
      const planned = norm.map((r) => ({
        range: r,
        plan: sliceColumnPlan(full, r.start, r.end),
      }));
      if (reader instanceof CoalescingRangeReader) {
        const seen = new Set<string>();
        const byteRanges: { offset: number; length: number }[] = [];
        for (const { range, plan } of planned) {
          collectPlanByteRanges(plan, range.start, range.end, reader.byteLength, seen, byteRanges);
        }
        if (byteRanges.length > 0) {
          await reader.prefetchRanges(byteRanges);
        }
      }
      const chunks: VortexI64Chunk[] = [];
      for (const { range, plan } of planned) {
        await this.decodeI64PlanItems(
          reader,
          tailPtr,
          tail.length,
          colIdx,
          plan,
          range.start,
          range.end,
          chunks,
        );
      }
      return chunks;
    });
  }

  private decodeFlatBool(
    tailPtr: number,
    tailLen: number,
    fileLength: number,
    colIdx: number,
    seg: Uint8Array,
    rows: number,
    sliceStart = 0,
    sliceLen = rows,
  ): { values: Uint8Array; valid: Uint8Array } {
    return this.withAlloc(seg.length, 16, (segPtr) =>
      this.withAlloc(sliceLen, 16, (valPtr) =>
        this.withAlloc(sliceLen, 16, (validPtr) => {
          new Uint8Array(this.exports.memory.buffer, segPtr, seg.length).set(seg);
          const n = this.exports.vb_decode_flat_bool_valid(
            tailPtr,
            tailLen,
            BigInt(fileLength),
            colIdx,
            segPtr,
            seg.length,
            BigInt(rows),
            BigInt(sliceStart),
            BigInt(sliceLen),
            valPtr,
            sliceLen,
            validPtr,
            sliceLen,
          );
          if (n < 0) throw new Error(`vb_decode_flat_bool_valid failed (${n})`);
          return {
            values: new Uint8Array(this.exports.memory.buffer, valPtr, n).slice(),
            valid: new Uint8Array(this.exports.memory.buffer, validPtr, n).slice(),
          };
        }),
      ),
    );
  }

  private async decodeBoolPlanItems(
    reader: RangeReader,
    tailPtr: number,
    tailLen: number,
    colIdx: number,
    plan: readonly VortexChunkPlanItem[],
    rowStart: number,
    rowEnd: number,
    chunks: VortexBoolChunk[],
  ): Promise<void> {
    for (const item of plan) {
      if (item.kind === "flat") {
        assertSafeRange(item.offset, item.len, reader.byteLength);
        const sliceStart = Math.max(0, rowStart - item.rowOffset);
        const sliceEnd = Math.min(item.rows, rowEnd - item.rowOffset);
        const sliceLen = sliceEnd - sliceStart;
        if (sliceLen <= 0) continue;
        const seg = await reader.readRange(item.offset, item.len);
        const decoded = this.decodeFlatBool(
          tailPtr,
          tailLen,
          reader.byteLength,
          colIdx,
          seg,
          item.rows,
          sliceStart,
          sliceLen,
        );
        chunks.push({
          rowOffset: item.rowOffset + sliceStart,
          rows: decoded.values.length,
          ...decoded,
        });
      } else if (item.kind === "dict") {
        const overlappingCodes: {
          cItem: VortexFlatChunkPlan;
          sliceStart: number;
          sliceLen: number;
        }[] = [];
        for (const cItem of item.codes) {
          const sliceStart = Math.max(0, rowStart - cItem.rowOffset);
          const sliceEnd = Math.min(cItem.rows, rowEnd - cItem.rowOffset);
          const sliceLen = sliceEnd - sliceStart;
          if (sliceLen > 0) {
            overlappingCodes.push({ cItem, sliceStart, sliceLen });
          }
        }
        if (overlappingCodes.length === 0) continue;

        const dictValues: number[] = [];
        const dictValid: number[] = [];
        for (const vItem of item.values) {
          assertSafeRange(vItem.offset, vItem.len, reader.byteLength);
          const vSeg = await reader.readRange(vItem.offset, vItem.len);
          const decoded = this.decodeFlatBool(
            tailPtr,
            tailLen,
            reader.byteLength,
            colIdx,
            vSeg,
            vItem.rows,
          );
          for (let i = 0; i < decoded.values.length; i++) {
            dictValues.push(decoded.values[i]);
            dictValid.push(decoded.valid[i]);
          }
        }
        for (const { cItem, sliceStart, sliceLen } of overlappingCodes) {
          assertSafeRange(cItem.offset, cItem.len, reader.byteLength);
          const cSeg = await reader.readRange(cItem.offset, cItem.len);
          const codes = this.decodeDictCodes(
            tailPtr,
            tailLen,
            reader.byteLength,
            item.codesPtype,
            cSeg,
            cItem.rows,
          );
          const values = new Uint8Array(sliceLen);
          const valid = new Uint8Array(sliceLen);
          for (let i = 0; i < sliceLen; i++) {
            const code = codes[sliceStart + i];
            if (code === NULL_SENTINEL_U32) {
              values[i] = 0;
              valid[i] = 0;
            } else if (code < dictValues.length) {
              values[i] = dictValues[code];
              valid[i] = dictValid[code];
            } else {
              throw new Error(`Dictionary code ${code} out of bounds (${dictValues.length})`);
            }
          }
          chunks.push({
            rowOffset: cItem.rowOffset + sliceStart,
            rows: sliceLen,
            values,
            valid,
          });
        }
      } else {
        throw new Error("Unsupported chunk plan kind in readBoolColumnRange");
      }
    }
  }

  async readBoolColumnRange(
    reader: RangeReader,
    tail: Uint8Array,
    colIdx: number,
    rowStart: number,
    rowEnd: number,
  ): Promise<VortexBoolChunk[]> {
    assertValidRowRange(rowStart, rowEnd);
    if (rowStart === rowEnd) return [];
    return this.withTailPtrAsync(tail, async (tailPtr) => {
      const full = this.getFullColumnPlan(tail, tailPtr, reader.byteLength, colIdx);
      const plan = sliceColumnPlan(full, rowStart, rowEnd);
      const chunks: VortexBoolChunk[] = [];
      await this.decodeBoolPlanItems(
        reader,
        tailPtr,
        tail.length,
        colIdx,
        plan,
        rowStart,
        rowEnd,
        chunks,
      );
      return chunks;
    });
  }

  async readBoolColumnRanges(
    reader: RangeReader,
    tail: Uint8Array,
    colIdx: number,
    ranges: readonly VortexRowRange[],
  ): Promise<VortexBoolChunk[]> {
    const norm = normalizeRowRanges(ranges);
    if (norm.length === 0) return [];
    return this.withTailPtrAsync(tail, async (tailPtr) => {
      const full = this.getFullColumnPlan(tail, tailPtr, reader.byteLength, colIdx);
      const planned = norm.map((r) => ({
        range: r,
        plan: sliceColumnPlan(full, r.start, r.end),
      }));
      if (reader instanceof CoalescingRangeReader) {
        const seen = new Set<string>();
        const byteRanges: { offset: number; length: number }[] = [];
        for (const { range, plan } of planned) {
          collectPlanByteRanges(plan, range.start, range.end, reader.byteLength, seen, byteRanges);
        }
        if (byteRanges.length > 0) {
          await reader.prefetchRanges(byteRanges);
        }
      }
      const chunks: VortexBoolChunk[] = [];
      for (const { range, plan } of planned) {
        await this.decodeBoolPlanItems(
          reader,
          tailPtr,
          tail.length,
          colIdx,
          plan,
          range.start,
          range.end,
          chunks,
        );
      }
      return chunks;
    });
  }

  private async decodeDictStrPlanItems(
    reader: RangeReader,
    tailPtr: number,
    tailLen: number,
    colIdx: number,
    plan: readonly VortexChunkPlanItem[],
    rowStart: number,
    rowEnd: number,
    onChunk: (chunk: VortexDictStrChunk) => void,
  ): Promise<void> {
    for (const item of plan) {
      if (item.kind === "flat") {
        assertSafeRange(item.offset, item.len, reader.byteLength);
        const sliceStart = Math.max(0, rowStart - item.rowOffset);
        const sliceEnd = Math.min(item.rows, rowEnd - item.rowOffset);
        const sliceLen = sliceEnd - sliceStart;
        if (sliceLen <= 0) continue;
        const seg = await reader.readRange(item.offset, item.len);
        const decoded = this.decodeFlatDictStr(
          tailPtr,
          tailLen,
          reader.byteLength,
          colIdx,
          seg,
          item.rows,
          sliceStart,
          sliceLen,
        );
        onChunk({ rowOffset: item.rowOffset + sliceStart, rows: sliceLen, ...decoded });
      } else if (item.kind === "dict") {
        const overlappingCodes: {
          cItem: VortexFlatChunkPlan;
          sliceStart: number;
          sliceEnd: number;
          sliceLen: number;
        }[] = [];
        for (const cItem of item.codes) {
          const sliceStart = Math.max(0, rowStart - cItem.rowOffset);
          const sliceEnd = Math.min(cItem.rows, rowEnd - cItem.rowOffset);
          const sliceLen = sliceEnd - sliceStart;
          if (sliceLen > 0) {
            overlappingCodes.push({ cItem, sliceStart, sliceEnd, sliceLen });
          }
        }
        if (overlappingCodes.length === 0) continue;

        const dict: (string | null)[] = [];
        for (const vItem of item.values) {
          assertSafeRange(vItem.offset, vItem.len, reader.byteLength);
          const vSeg = await reader.readRange(vItem.offset, vItem.len);
          const part = this.decodeFlatStrRaw(
            tailPtr,
            tailLen,
            reader.byteLength,
            colIdx,
            vSeg,
            vItem.rows,
          );
          for (const s of part) dict.push(s);
        }
        for (const { cItem, sliceStart, sliceEnd, sliceLen } of overlappingCodes) {
          assertSafeRange(cItem.offset, cItem.len, reader.byteLength);
          const cSeg = await reader.readRange(cItem.offset, cItem.len);
          const codes = this.decodeDictCodes(
            tailPtr,
            tailLen,
            reader.byteLength,
            item.codesPtype,
            cSeg,
            cItem.rows,
          );
          const slicedCodes =
            sliceStart === 0 && sliceLen === codes.length
              ? codes
              : codes.slice(sliceStart, sliceEnd);
          onChunk({
            rowOffset: cItem.rowOffset + sliceStart,
            rows: sliceLen,
            codes: slicedCodes,
            dict,
          });
        }
      } else {
        throw new Error(`Unsupported chunk plan kind in streamDictStrColumnRange`);
      }
    }
  }

  async streamDictStrColumnRange(
    reader: RangeReader,
    tail: Uint8Array,
    colIdx: number,
    rowStart: number,
    rowEnd: number,
    onChunk: (chunk: VortexDictStrChunk) => void,
  ): Promise<void> {
    assertValidRowRange(rowStart, rowEnd);
    if (rowStart === rowEnd) return;
    await this.withTailPtrAsync(tail, async (tailPtr) => {
      const full = this.getFullColumnPlan(tail, tailPtr, reader.byteLength, colIdx);
      const plan = sliceColumnPlan(full, rowStart, rowEnd);
      await this.decodeDictStrPlanItems(
        reader,
        tailPtr,
        tail.length,
        colIdx,
        plan,
        rowStart,
        rowEnd,
        onChunk,
      );
    });
  }

  async readDictStrColumnRange(
    reader: RangeReader,
    tail: Uint8Array,
    colIdx: number,
    rowStart: number,
    rowEnd: number,
  ): Promise<VortexDictStrChunk[]> {
    const chunks: VortexDictStrChunk[] = [];
    await this.streamDictStrColumnRange(reader, tail, colIdx, rowStart, rowEnd, (chunk) => {
      chunks.push(chunk);
    });
    return chunks;
  }

  async readDictStrColumnRanges(
    reader: RangeReader,
    tail: Uint8Array,
    colIdx: number,
    ranges: readonly VortexRowRange[],
  ): Promise<VortexDictStrChunk[]> {
    const norm = normalizeRowRanges(ranges);
    if (norm.length === 0) return [];
    return this.withTailPtrAsync(tail, async (tailPtr) => {
      const full = this.getFullColumnPlan(tail, tailPtr, reader.byteLength, colIdx);
      const planned = norm.map((r) => ({
        range: r,
        plan: sliceColumnPlan(full, r.start, r.end),
      }));
      if (reader instanceof CoalescingRangeReader) {
        const seen = new Set<string>();
        const byteRanges: { offset: number; length: number }[] = [];
        for (const { range, plan } of planned) {
          collectPlanByteRanges(plan, range.start, range.end, reader.byteLength, seen, byteRanges);
        }
        if (byteRanges.length > 0) {
          await reader.prefetchRanges(byteRanges);
        }
      }
      const chunks: VortexDictStrChunk[] = [];
      for (const { range, plan } of planned) {
        await this.decodeDictStrPlanItems(
          reader,
          tailPtr,
          tail.length,
          colIdx,
          plan,
          range.start,
          range.end,
          (chunk) => {
            chunks.push(chunk);
          },
        );
      }
      return chunks;
    });
  }
}

export function isVortexSnapshotUrl(url: string): boolean {
  try {
    return new URL(url).pathname.endsWith(".vortex");
  } catch {
    return url.endsWith(".vortex");
  }
}

const CONTENT_RANGE_RE = /^bytes (\d+)-(\d+)\/(\d+)$/u;

function parseContentRange(header: string | null): { start: number; end: number; total: number } {
  if (!header) throw new Error("Missing Content-Range header on 206 response");
  const match = CONTENT_RANGE_RE.exec(header.trim());
  if (!match) throw new Error(`Invalid Content-Range header: ${header}`);
  const start = Number(match[1]);
  const end = Number(match[2]);
  const total = Number(match[3]);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    !Number.isSafeInteger(total) ||
    start > end ||
    end >= total
  ) {
    throw new Error(`Out-of-bounds Content-Range header: ${header}`);
  }
  return { start, end, total };
}

export class VortexHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "VortexHttpError";
    this.status = status;
  }
}

const DEFAULT_MAX_TAIL_BYTES = 16 * 1024 * 1024;

function readFbFieldPos(dv: DataView, tablePos: number, fieldIdx: number): number | null {
  if (tablePos < 0 || tablePos + 4 > dv.byteLength) return null;
  const vtableRel = dv.getInt32(tablePos, true);
  const vtablePos = tablePos - vtableRel;
  if (vtablePos < 0 || vtablePos + 4 > dv.byteLength) return null;
  const vtableLen = dv.getUint16(vtablePos, true);
  const slotOff = 4 + fieldIdx * 2;
  if (slotOff + 2 > vtableLen || vtablePos + slotOff + 2 > dv.byteLength) return null;
  const fieldRel = dv.getUint16(vtablePos + slotOff, true);
  if (fieldRel === 0) return null;
  const abs = tablePos + fieldRel;
  return abs >= 0 && abs < dv.byteLength ? abs : null;
}

/**
 * Reads the Vortex v1 EOF marker and Postscript FlatBuffer from `tail` to
 * compute the exact suffix byte length (`fileLength - min(dtype, layout, footer)`)
 * required to parse all file metadata. Returns `null` if `tail` does not hold a
 * valid Vortex v1 Postscript.
 */
export function parseVortexRequiredTailBytes(tail: Uint8Array, fileLength: number): number | null {
  if (!Number.isSafeInteger(fileLength) || fileLength < 8 || tail.byteLength < 8) {
    return null;
  }
  const n = tail.byteLength;
  if (
    tail[n - 4] !== 86 || // 'V'
    tail[n - 3] !== 84 || // 'T'
    tail[n - 2] !== 88 || // 'X'
    tail[n - 1] !== 70 // 'F'
  ) {
    return null;
  }
  const tailDv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const version = tailDv.getUint16(n - 8, true);
  if (version !== 1) return null;
  const psLen = tailDv.getUint16(n - 6, true);
  if (8 + psLen > n) return null;

  const psBuf = tail.subarray(n - 8 - psLen, n - 8);
  const psDv = new DataView(psBuf.buffer, psBuf.byteOffset, psBuf.byteLength);
  if (psDv.byteLength < 4) return null;
  const root = psDv.getUint32(0, true);

  let minOffset: bigint | null = null;
  // Postscript fields: 0=dtype (optional), 1=layout (required), 3=footer (required)
  for (const fieldIdx of [0, 1, 3]) {
    const ptrPos = readFbFieldPos(psDv, root, fieldIdx);
    if (ptrPos === null) {
      if (fieldIdx === 1 || fieldIdx === 3) return null;
      continue;
    }
    if (ptrPos + 4 > psDv.byteLength) return null;
    const segTable = ptrPos + psDv.getUint32(ptrPos, true);
    const offPos = readFbFieldPos(psDv, segTable, 0);
    if (offPos === null || offPos + 8 > psDv.byteLength) return null;
    const offset = psDv.getBigUint64(offPos, true);
    if (minOffset === null || offset < minOffset) {
      minOffset = offset;
    }
  }
  if (minOffset === null) return null;
  const required = BigInt(fileLength) - minOffset;
  if (required < 8n || required > BigInt(fileLength) || required > BigInt(Number.MAX_SAFE_INTEGER)) {
    return null;
  }
  return Number(required);
}

/**
 * ETag-pinned HTTP Range reader for presigned R2 `.vortex` GET capability URLs.
 *
 * Uses a suffix Range GET (never HEAD, which SigV4 GET signatures and R2 CORS
 * reject) to fetch the file tail, total length, and ETag, and requires HTTP 206
 * + matching Content-Range + ETag on all reads. If the Vortex Postscript shows
 * that the file's `dtype + layout + footer` metadata exceeds `tailBytesHint`,
 * automatically fetches only the exact missing prefix (up to `maxTailBytes`)
 * with `If-Match` pinning.
 */
export async function openHttpVortexRangeReader(
  url: string,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  tailBytesHint = 600 * 1024,
  maxTailBytes = DEFAULT_MAX_TAIL_BYTES,
  signal?: AbortSignal,
): Promise<{ reader: RangeReader; tail: Uint8Array; etag: string }> {
  if (!Number.isSafeInteger(tailBytesHint) || tailBytesHint < 12) {
    throw new RangeError(`Invalid tailBytesHint: ${tailBytesHint}`);
  }
  if (!Number.isSafeInteger(maxTailBytes) || maxTailBytes < tailBytesHint) {
    throw new RangeError(`Invalid maxTailBytes: ${maxTailBytes}`);
  }
  signal?.throwIfAborted();
  const initial = await fetchImpl(url, {
    method: "GET",
    headers: { Range: `bytes=-${tailBytesHint}` },
    ...(signal ? { signal } : {}),
  });
  signal?.throwIfAborted();
  if (initial.status !== 206) {
    throw new VortexHttpError(
      initial.status,
      `Vortex suffix Range GET expected 206, got ${initial.status}`,
    );
  }
  const etag = initial.headers.get("etag");
  if (!etag) {
    throw new Error("Vortex snapshot response missing required ETag header");
  }
  const { start, end, total: byteLength } = parseContentRange(initial.headers.get("content-range"));
  if (byteLength < 12 || end !== byteLength - 1) {
    throw new Error(`Unexpected suffix Content-Range: bytes ${start}-${end}/${byteLength}`);
  }
  let tail = new Uint8Array(await initial.arrayBuffer());
  signal?.throwIfAborted();
  if (tail.byteLength !== end - start + 1) {
    throw new Error(
      `Vortex tail length mismatch: expected ${end - start + 1}, got ${tail.byteLength}`,
    );
  }

  const reader: RangeReader = {
    byteLength,
    async readRange(offset: number, length: number): Promise<Uint8Array> {
      signal?.throwIfAborted();
      assertSafeRange(offset, length, byteLength);
      const wantEnd = offset + length - 1;
      const res = await fetchImpl(url, {
        method: "GET",
        headers: {
          Range: `bytes=${offset}-${wantEnd}`,
          "If-Match": etag,
        },
        ...(signal ? { signal } : {}),
      });
      signal?.throwIfAborted();
      if (res.status === 412) {
        throw new VortexHttpError(412, "Vortex snapshot changed (ETag mismatch)");
      }
      if (res.status !== 206) {
        throw new VortexHttpError(res.status, `Vortex Range GET expected 206, got ${res.status}`);
      }
      const range = parseContentRange(res.headers.get("content-range"));
      if (range.start !== offset || range.end !== wantEnd || range.total !== byteLength) {
        throw new Error(
          `Vortex Content-Range mismatch: wanted ${offset}-${wantEnd}/${byteLength}, got ${range.start}-${range.end}/${range.total}`,
        );
      }
      const body = new Uint8Array(await res.arrayBuffer());
      signal?.throwIfAborted();
      if (body.byteLength !== length) {
        throw new Error(
          `Vortex Range body length mismatch: expected ${length}, got ${body.byteLength}`,
        );
      }
      return body;
    },
  };

  const requiredTail = parseVortexRequiredTailBytes(tail, byteLength);
  if (requiredTail !== null && requiredTail > tail.byteLength) {
    if (requiredTail > maxTailBytes) {
      throw new Error(
        `Vortex metadata tail (${requiredTail} bytes) exceeds maxTailBytes (${maxTailBytes})`,
      );
    }
    const missingLen = requiredTail - tail.byteLength;
    const prefixStart = byteLength - requiredTail;
    const prefix = await reader.readRange(prefixStart, missingLen);
    const merged = new Uint8Array(requiredTail);
    merged.set(prefix, 0);
    merged.set(tail, prefix.byteLength);
    tail = merged;
  }

  return { reader, tail, etag };
}
