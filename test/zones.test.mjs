import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

import {
  BloodVortexRuntime,
  CoalescingRangeReader,
  collectPredicateColumns,
  compareUtf8,
  intersectRowRanges,
  normalizeRowRanges,
  pruneZoneTable,
  unionRowRanges,
} from "../dist/blood-vortex.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WASM_PATH = resolve(__dirname, "../dist/blood-vortex.wasm");
const MULTI_ZONE_PATH = "/tmp/multi_zone_test.vortex";
const CANARY_PATH = "/tmp/vortex-canary-v22.vortex";
const ZONED_CHUNKED_PATH = "/tmp/zoned_chunked.vortex";

const NULL_CODE = 0xffff_ffff;

/**
 * In-memory `RangeReader` that tracks every `readRange` call and total bytes read.
 */
function makeCountingReader(buf) {
  const requests = [];
  let totalBytes = 0;
  const reader = {
    byteLength: buf.byteLength,
    async readRange(offset, length) {
      requests.push({ offset, length });
      totalBytes += length;
      return buf.slice(offset, offset + length);
    },
  };
  return {
    reader,
    get calls() {
      return requests.length;
    },
    get totalBytes() {
      return totalBytes;
    },
    requests,
    reset() {
      requests.length = 0;
      totalBytes = 0;
    },
  };
}

function makeZoneTable(colName, entries, opts = {}) {
  return {
    colIndex: opts.colIndex ?? 0,
    colName,
    dtype: opts.dtype ?? "i64?",
    valueType: opts.valueType ?? "i64",
    isFloat: opts.isFloat ?? false,
    zoneLen: opts.zoneLen ?? 100,
    rowCount: opts.rowCount ?? (entries.length > 0 ? entries[entries.length - 1].rowEnd : 0),
    entries,
  };
}

function makeEntry(overrides) {
  return {
    zone: 0,
    rowStart: 0,
    rowEnd: 100,
    min: null,
    minExact: false,
    max: null,
    maxExact: false,
    maxUnknown: false,
    nullCount: null,
    nanCount: null,
    isConstant: null,
    ...overrides,
  };
}

function flattenDictStrChunks(chunks) {
  const rows = new Map();
  for (const ch of chunks) {
    assert.equal(ch.codes.length, ch.rows);
    for (let i = 0; i < ch.rows; i++) {
      const code = ch.codes[i];
      const val = code === NULL_CODE ? null : ch.dict[code];
      rows.set(ch.rowOffset + i, val);
    }
  }
  return rows;
}

function flattenI64Chunks(chunks) {
  const rows = new Map();
  for (const ch of chunks) {
    assert.equal(ch.values.length, ch.rows);
    assert.equal(ch.valid.length, ch.rows);
    for (let i = 0; i < ch.rows; i++) {
      rows.set(ch.rowOffset + i, ch.valid[i] ? ch.values[i] : null);
    }
  }
  return rows;
}

function flattenBoolChunks(chunks) {
  const rows = new Map();
  for (const ch of chunks) {
    assert.equal(ch.values.length, ch.rows);
    assert.equal(ch.valid.length, ch.rows);
    for (let i = 0; i < ch.rows; i++) {
      rows.set(ch.rowOffset + i, ch.valid[i] ? ch.values[i] !== 0 : null);
    }
  }
  return rows;
}

// ============================================================================
// 1. Interval Algebra Tests
// ============================================================================

test("normalizeRowRanges sorts, drops empty/inverted, and coalesces overlapping/adjacent", () => {
  assert.deepEqual(normalizeRowRanges([]), []);
  assert.deepEqual(
    normalizeRowRanges([
      { start: 5, end: 5 },
      { start: 10, end: 3 },
    ]),
    [],
  );

  const input = [
    { start: 20, end: 30 },
    { start: 5, end: 5 },
    { start: 0, end: 10 },
    { start: 10, end: 15 },
    { start: 12, end: 18 },
    { start: 2, end: 4 },
    { start: 20, end: 25 },
  ];
  const norm = normalizeRowRanges(input);
  assert.deepEqual(norm, [
    { start: 0, end: 18 },
    { start: 20, end: 30 },
  ]);

  // Verify returned objects are defensive copies
  norm[0].end = 999;
  assert.equal(input[2].end, 10);

  // Invalid bounds throw RangeError
  assert.throws(() => normalizeRowRanges([{ start: -1, end: 5 }]), RangeError);
  assert.throws(() => normalizeRowRanges([{ start: 0, end: Number.NaN }]), RangeError);
  assert.throws(() => normalizeRowRanges([{ start: 1.5, end: 5 }]), RangeError);
});

test("intersectRowRanges handles disjoint, touching, partial, and unnormalized inputs", () => {
  assert.deepEqual(intersectRowRanges([], [{ start: 0, end: 10 }]), []);
  assert.deepEqual(intersectRowRanges([{ start: 0, end: 10 }], []), []);
  assert.deepEqual(
    intersectRowRanges([{ start: 0, end: 10 }], [{ start: 10, end: 20 }]),
    [],
  );
  assert.deepEqual(
    intersectRowRanges(
      [
        { start: 20, end: 30 },
        { start: 0, end: 10 },
        { start: 10, end: 18 },
      ],
      [{ start: 5, end: 25 }],
    ),
    [
      { start: 5, end: 18 },
      { start: 20, end: 25 },
    ],
  );
  assert.deepEqual(
    intersectRowRanges(
      [
        { start: 0, end: 100 },
        { start: 200, end: 300 },
      ],
      [
        { start: 10, end: 20 },
        { start: 30, end: 250 },
        { start: 280, end: 400 },
      ],
    ),
    [
      { start: 10, end: 20 },
      { start: 30, end: 100 },
      { start: 200, end: 250 },
      { start: 280, end: 300 },
    ],
  );
});

test("unionRowRanges bridges gaps, merges touching ranges, and normalizes single side", () => {
  assert.deepEqual(unionRowRanges([], [{ start: 5, end: 10 }, { start: 0, end: 5 }]), [
    { start: 0, end: 10 },
  ]);
  assert.deepEqual(unionRowRanges([{ start: 5, end: 10 }, { start: 0, end: 5 }], []), [
    { start: 0, end: 10 },
  ]);
  assert.deepEqual(
    unionRowRanges(
      [
        { start: 0, end: 10 },
        { start: 20, end: 30 },
      ],
      [{ start: 8, end: 22 }],
    ),
    [{ start: 0, end: 30 }],
  );
  assert.deepEqual(
    unionRowRanges([{ start: 0, end: 8192 }], [{ start: 24576, end: 30000 }]),
    [
      { start: 0, end: 8192 },
      { start: 24576, end: 30000 },
    ],
  );
});

// ============================================================================
// 2. UTF-8 Comparison Tests (critical BMP vs supplementary code-point ordering)
// ============================================================================

test("compareUtf8 sorts supplementary code points AFTER U+E000..U+FFFF (unlike JS UTF-16)", () => {
  // Confirm JS UTF-16 `<` gets this WRONG:
  assert.equal("\uE000" > "😀", true);
  assert.equal("\uFFFF" > "\u{10000}", true);
  assert.equal("\uE000" > "\u{10FFFF}", true);

  // Confirm compareUtf8 gets UTF-8 byte order RIGHT:
  assert.equal(compareUtf8("\uE000", "😀"), -1);
  assert.equal(compareUtf8("😀", "\uE000"), 1);
  assert.equal(compareUtf8("\uFFFF", "\u{10000}"), -1);
  assert.equal(compareUtf8("\u{10000}", "\uFFFF"), 1);
  assert.equal(compareUtf8("\uE000", "\u{10FFFF}"), -1);
  assert.equal(compareUtf8("\u{10FFFF}", "\uE000"), 1);

  // Surrogate pair stepping (advance by 2 UTF-16 code units, not 1)
  assert.equal(compareUtf8("😀a", "😀b"), -1);
  assert.equal(compareUtf8("😀b", "😀a"), 1);
  assert.equal(compareUtf8("😀", "😀a"), -1);
  assert.equal(compareUtf8("😀a", "😀"), 1);
  assert.equal(compareUtf8("😀", "😀"), 0);
  assert.equal(compareUtf8("a\uE000z", "a😀a"), -1);

  // Exhaustive pairwise parity against unsigned TextEncoder UTF-8 bytes
  const enc = new TextEncoder();
  const samples = [
    "",
    "\0",
    "A",
    "a",
    "aa",
    "ab",
    "z",
    "é",
    "\u07FF",
    "\u0800",
    "中",
    "\uD7FF",
    "\uE000",
    "\uFFFD",
    "\uFFFF",
    "\u{10000}",
    "😀",
    "😀a",
    "😀\uE000",
    "😀😀",
    "🚀",
    "\u{10FFFF}",
    "\u{10FFFF}\u{10FFFF}",
  ];
  function compareBytes(a, b) {
    const ba = enc.encode(a);
    const bb = enc.encode(b);
    const n = Math.min(ba.length, bb.length);
    for (let i = 0; i < n; i++) {
      if (ba[i] !== bb[i]) return ba[i] < bb[i] ? -1 : 1;
    }
    return ba.length < bb.length ? -1 : ba.length > bb.length ? 1 : 0;
  }
  for (const a of samples) {
    for (const b of samples) {
      assert.equal(
        compareUtf8(a, b),
        compareBytes(a, b),
        `UTF-8 mismatch for ${JSON.stringify(a)} vs ${JSON.stringify(b)}`,
      );
    }
  }
});

// ============================================================================
// 3. collectPredicateColumns & Pure Pruning Soundness Tests
// ============================================================================

test("collectPredicateColumns deduplicates and preserves encounter order", () => {
  assert.deepEqual(collectPredicateColumns({ op: "and", predicates: [] }), []);
  assert.deepEqual(collectPredicateColumns({ op: "or", predicates: [] }), []);
  assert.deepEqual(collectPredicateColumns({ op: "isNull", column: "a" }), ["a"]);
  assert.deepEqual(
    collectPredicateColumns({
      op: "and",
      predicates: [
        { op: "eq", column: "row_kind", value: "user_hour" },
        {
          op: "or",
          predicates: [
            { op: "gte", column: "bucket_start", value: 100n },
            { op: "eq", column: "row_kind", value: "session_hour" },
            { op: "isNotNull", column: "flag" },
          ],
        },
        { op: "lt", column: "bucket_start", value: 200n },
      ],
    }),
    ["row_kind", "bucket_start", "flag"],
  );
});

test("pruneZoneTable soundness: all operators on exact i64 zones", () => {
  const tbl = makeZoneTable("x", [
    makeEntry({
      zone: 0,
      rowStart: 0,
      rowEnd: 100,
      min: 10n,
      minExact: true,
      max: 20n,
      maxExact: true,
      nullCount: 0,
    }),
    makeEntry({
      zone: 1,
      rowStart: 100,
      rowEnd: 200,
      min: 42n,
      minExact: true,
      max: 42n,
      maxExact: true,
      nullCount: 0,
      isConstant: true,
    }),
  ]);

  // eq
  assert.deepEqual(pruneZoneTable(tbl, { op: "eq", column: "x", value: 9n }), []);
  assert.deepEqual(pruneZoneTable(tbl, { op: "eq", column: "x", value: 10n }), [
    { start: 0, end: 100 },
  ]);
  assert.deepEqual(pruneZoneTable(tbl, { op: "eq", column: "x", value: 20n }), [
    { start: 0, end: 100 },
  ]);
  assert.deepEqual(pruneZoneTable(tbl, { op: "eq", column: "x", value: 21n }), []);
  assert.deepEqual(pruneZoneTable(tbl, { op: "eq", column: "x", value: 42n }), [
    { start: 100, end: 200 },
  ]);

  // neq: only prunes constant exact zone with nullCount === 0
  assert.deepEqual(pruneZoneTable(tbl, { op: "neq", column: "x", value: 42n }), [
    { start: 0, end: 100 },
  ]);
  assert.deepEqual(pruneZoneTable(tbl, { op: "neq", column: "x", value: 43n }), [
    { start: 0, end: 200 },
  ]);
  assert.deepEqual(pruneZoneTable(tbl, { op: "neq", column: "x", value: 15n }), [
    { start: 0, end: 200 },
  ]);

  // lt / lte / gt / gte
  assert.deepEqual(pruneZoneTable(tbl, { op: "lt", column: "x", value: 10n }), []);
  assert.deepEqual(pruneZoneTable(tbl, { op: "lte", column: "x", value: 10n }), [
    { start: 0, end: 100 },
  ]);
  assert.deepEqual(pruneZoneTable(tbl, { op: "lt", column: "x", value: 42n }), [
    { start: 0, end: 100 },
  ]);
  assert.deepEqual(pruneZoneTable(tbl, { op: "lte", column: "x", value: 42n }), [
    { start: 0, end: 200 },
  ]);
  assert.deepEqual(pruneZoneTable(tbl, { op: "gt", column: "x", value: 20n }), [
    { start: 100, end: 200 },
  ]);
  assert.deepEqual(pruneZoneTable(tbl, { op: "gte", column: "x", value: 20n }), [
    { start: 0, end: 200 },
  ]);
  assert.deepEqual(pruneZoneTable(tbl, { op: "gt", column: "x", value: 42n }), []);
  assert.deepEqual(pruneZoneTable(tbl, { op: "gte", column: "x", value: 42n }), [
    { start: 100, end: 200 },
  ]);

  // in (including empty list)
  assert.deepEqual(pruneZoneTable(tbl, { op: "in", column: "x", values: [] }), []);
  assert.deepEqual(pruneZoneTable(tbl, { op: "in", column: "x", values: [1n, 99n] }), []);
  assert.deepEqual(pruneZoneTable(tbl, { op: "in", column: "x", values: [1n, 15n] }), [
    { start: 0, end: 100 },
  ]);
  assert.deepEqual(pruneZoneTable(tbl, { op: "in", column: "x", values: [15n, 42n] }), [
    { start: 0, end: 200 },
  ]);

  // isNull / isNotNull
  assert.deepEqual(pruneZoneTable(tbl, { op: "isNull", column: "x" }), []);
  assert.deepEqual(pruneZoneTable(tbl, { op: "isNotNull", column: "x" }), [
    { start: 0, end: 200 },
  ]);

  // and / or on single table
  assert.deepEqual(
    pruneZoneTable(tbl, {
      op: "and",
      predicates: [
        { op: "gte", column: "x", value: 15n },
        { op: "lt", column: "x", value: 30n },
      ],
    }),
    [{ start: 0, end: 100 }],
  );
  assert.deepEqual(
    pruneZoneTable(tbl, {
      op: "or",
      predicates: [
        { op: "eq", column: "x", value: 12n },
        { op: "eq", column: "x", value: 42n },
      ],
    }),
    [{ start: 0, end: 200 }],
  );
  assert.deepEqual(pruneZoneTable(tbl, { op: "and", predicates: [] }), [{ start: 0, end: 200 }]);
  assert.deepEqual(pruneZoneTable(tbl, { op: "or", predicates: [] }), []);

  // Different column name is conservatively kept
  assert.deepEqual(pruneZoneTable(tbl, { op: "eq", column: "other_col", value: 999n }), [
    { start: 0, end: 200 },
  ]);
});

test("pruneZoneTable soundness: nulls, NaNs, all-NaN zones, and neq edge cases", () => {
  // All-null, partial-null, missing-nullCount, and constant-with-nulls zones
  const nullTbl = makeZoneTable("x", [
    makeEntry({ zone: 0, rowStart: 0, rowEnd: 100, nullCount: 100 }),
    makeEntry({
      zone: 1,
      rowStart: 100,
      rowEnd: 200,
      min: 5n,
      minExact: true,
      max: 5n,
      maxExact: true,
      nullCount: 1,
    }),
    makeEntry({
      zone: 2,
      rowStart: 200,
      rowEnd: 300,
      min: 5n,
      minExact: true,
      max: 5n,
      maxExact: true,
      nullCount: null,
    }),
  ]);
  assert.deepEqual(pruneZoneTable(nullTbl, { op: "isNull", column: "x" }), [
    { start: 0, end: 300 },
  ]);
  assert.deepEqual(pruneZoneTable(nullTbl, { op: "isNotNull", column: "x" }), [
    { start: 100, end: 300 },
  ]);
  assert.deepEqual(pruneZoneTable(nullTbl, { op: "eq", column: "x", value: 5n }), [
    { start: 100, end: 300 },
  ]);
  assert.deepEqual(pruneZoneTable(nullTbl, { op: "lt", column: "x", value: 100n }), [
    { start: 100, end: 300 },
  ]);
  assert.deepEqual(pruneZoneTable(nullTbl, { op: "in", column: "x", values: [5n] }), [
    { start: 100, end: 300 },
  ]);
  // neq(5n) MUST NOT prune zone 1 (has null) or zone 2 (unknown nullCount) or zone 0 (all-null)
  assert.deepEqual(pruneZoneTable(nullTbl, { op: "neq", column: "x", value: 5n }), [
    { start: 0, end: 300 },
  ]);

  // Float zones with NaNs
  const floatTbl = makeZoneTable(
    "f",
    [
      // Zone 0: all NaNs (0 nulls, 100 NaNs)
      makeEntry({
        zone: 0,
        rowStart: 0,
        rowEnd: 100,
        nullCount: 0,
        nanCount: 100,
      }),
      // Zone 1: constant 42.0 with 1 NaN -> neq(42.0) MUST NOT prune!
      makeEntry({
        zone: 1,
        rowStart: 100,
        rowEnd: 200,
        min: 42.0,
        minExact: true,
        max: 42.0,
        maxExact: true,
        nullCount: 0,
        nanCount: 1,
      }),
      // Zone 2: constant 42.0 with 0 nulls and 0 NaNs -> neq(42.0) PRUNED!
      makeEntry({
        zone: 2,
        rowStart: 200,
        rowEnd: 300,
        min: 42.0,
        minExact: true,
        max: 42.0,
        maxExact: true,
        nullCount: 0,
        nanCount: 0,
      }),
      // Zone 3: constant 42.0 with unknown nanCount -> neq(42.0) MUST NOT prune!
      makeEntry({
        zone: 3,
        rowStart: 300,
        rowEnd: 400,
        min: 42.0,
        minExact: true,
        max: 42.0,
        maxExact: true,
        nullCount: 0,
        nanCount: null,
      }),
    ],
    { dtype: "f64?", valueType: "f64", isFloat: true },
  );

  assert.deepEqual(pruneZoneTable(floatTbl, { op: "isNull", column: "f" }), []);
  assert.deepEqual(pruneZoneTable(floatTbl, { op: "isNotNull", column: "f" }), [
    { start: 0, end: 400 },
  ]);
  assert.deepEqual(pruneZoneTable(floatTbl, { op: "eq", column: "f", value: 42.0 }), [
    { start: 100, end: 400 },
  ]);
  assert.deepEqual(pruneZoneTable(floatTbl, { op: "lt", column: "f", value: 100.0 }), [
    { start: 100, end: 400 },
  ]);
  assert.deepEqual(pruneZoneTable(floatTbl, { op: "neq", column: "f", value: 42.0 }), [
    { start: 0, end: 200 },
    { start: 300, end: 400 },
  ]);

  // NaN predicate values are always conservative (do not prune)
  for (const op of ["eq", "neq", "lt", "lte", "gt", "gte"]) {
    assert.deepEqual(
      pruneZoneTable(floatTbl, { op, column: "f", value: Number.NaN }),
      [{ start: 0, end: 400 }],
      `op=${op} with NaN must not prune`,
    );
  }
  // In([NaN]) prunes all-NaN zone (matching src/zones.blood) and keeps non-all-NaN zones
  assert.deepEqual(pruneZoneTable(floatTbl, { op: "in", column: "f", values: [Number.NaN] }), [
    { start: 100, end: 400 },
  ]);

  // Infinity / -Infinity predicates
  assert.deepEqual(
    pruneZoneTable(floatTbl, { op: "gt", column: "f", value: Number.POSITIVE_INFINITY }),
    [],
  );
  assert.deepEqual(
    pruneZoneTable(floatTbl, { op: "lt", column: "f", value: Number.NEGATIVE_INFINITY }),
    [],
  );
  assert.deepEqual(
    pruneZoneTable(floatTbl, { op: "lt", column: "f", value: Number.POSITIVE_INFINITY }),
    [{ start: 100, end: 400 }],
  );
});

test("pruneZoneTable soundness: bounded strings, maxUnknown, and UTF-8 supplementary chars", () => {
  const strTbl = makeZoneTable(
    "s",
    [
      // Zone 0: bounded_min == bounded_max == "abc" (not exact!) => neq("abc") MUST NOT prune!
      makeEntry({
        zone: 0,
        rowStart: 0,
        rowEnd: 100,
        min: "abc",
        minExact: false,
        max: "abc",
        maxExact: false,
        maxUnknown: false,
        nullCount: 0,
      }),
      // Zone 1: maxUnknown = true, min = "mmm"
      makeEntry({
        zone: 1,
        rowStart: 100,
        rowEnd: 200,
        min: "mmm",
        minExact: false,
        max: null,
        maxExact: false,
        maxUnknown: true,
        nullCount: 0,
      }),
      // Zone 2: UTF-8 range ["a", "😀"] — MUST contain "\uE000" in UTF-8!
      makeEntry({
        zone: 2,
        rowStart: 200,
        rowEnd: 300,
        min: "a",
        minExact: true,
        max: "😀",
        maxExact: true,
        maxUnknown: false,
        nullCount: 0,
      }),
      // Zone 3: UTF-8 min = "\u{10FFFF}" with maxUnknown = true — "\uE000" is strictly LESS!
      makeEntry({
        zone: 3,
        rowStart: 300,
        rowEnd: 400,
        min: "\u{10FFFF}",
        minExact: false,
        max: null,
        maxExact: false,
        maxUnknown: true,
        nullCount: 0,
      }),
    ],
    { dtype: "utf8?", valueType: "str" },
  );

  // Bounded neq must NOT prune zone 0
  assert.deepEqual(pruneZoneTable(strTbl, { op: "neq", column: "s", value: "abc" }), [
    { start: 0, end: 400 },
  ]);
  // Bounded eq DOES prune zone 0 for "abd"
  assert.deepEqual(pruneZoneTable(strTbl, { op: "eq", column: "s", value: "abd" }), [
    { start: 200, end: 300 },
  ]);

  // maxUnknown: lower bound still prunes, upper bound does NOT prune
  assert.deepEqual(pruneZoneTable(strTbl, { op: "eq", column: "s", value: "zzz" }), [
    { start: 100, end: 300 },
  ]);
  assert.deepEqual(pruneZoneTable(strTbl, { op: "gt", column: "s", value: "zzz" }), [
    { start: 100, end: 400 },
  ]);
  assert.deepEqual(pruneZoneTable(strTbl, { op: "lt", column: "s", value: "mmm" }), [
    { start: 0, end: 100 },
    { start: 200, end: 300 },
  ]);

  // Critical UTF-8 soundness: "\uE000" is inside ["a", "😀"] and below "\u{10FFFF}"!
  assert.deepEqual(pruneZoneTable(strTbl, { op: "eq", column: "s", value: "\uE000" }), [
    { start: 100, end: 300 },
  ]);
  assert.deepEqual(pruneZoneTable(strTbl, { op: "eq", column: "s", value: "\u{1F601}" }), [
    { start: 100, end: 200 },
  ]);
});

test("pruneZoneTable soundness: 64-bit bigint precision beyond Number.MAX_SAFE_INTEGER", () => {
  const POW53 = 9007199254740992n; // 2^53
  const I64_MAX = 9223372036854775807n;
  const I64_MIN = -9223372036854775808n;
  const U64_MAX = 18446744073709551615n;

  const bigTbl = makeZoneTable("big", [
    makeEntry({
      zone: 0,
      rowStart: 0,
      rowEnd: 100,
      min: I64_MIN,
      minExact: true,
      max: I64_MIN + 1n,
      maxExact: true,
      nullCount: 0,
    }),
    makeEntry({
      zone: 1,
      rowStart: 100,
      rowEnd: 200,
      min: POW53,
      minExact: true,
      max: POW53 + 1n,
      maxExact: true,
      nullCount: 0,
    }),
    makeEntry({
      zone: 2,
      rowStart: 200,
      rowEnd: 300,
      min: I64_MAX,
      minExact: true,
      max: I64_MAX,
      maxExact: true,
      nullCount: 0,
    }),
    makeEntry({
      zone: 3,
      rowStart: 300,
      rowEnd: 400,
      min: U64_MAX - 1n,
      minExact: true,
      max: U64_MAX,
      maxExact: true,
      nullCount: 0,
    }),
  ]);

  // Exact discrimination between 2^53, 2^53 + 1, and 2^53 + 2
  assert.deepEqual(pruneZoneTable(bigTbl, { op: "eq", column: "big", value: POW53 + 1n }), [
    { start: 100, end: 200 },
  ]);
  assert.deepEqual(pruneZoneTable(bigTbl, { op: "eq", column: "big", value: POW53 + 2n }), []);
  assert.deepEqual(pruneZoneTable(bigTbl, { op: "gt", column: "big", value: POW53 }), [
    { start: 100, end: 400 },
  ]);
  assert.deepEqual(pruneZoneTable(bigTbl, { op: "gt", column: "big", value: POW53 + 1n }), [
    { start: 200, end: 400 },
  ]);
  assert.deepEqual(pruneZoneTable(bigTbl, { op: "lt", column: "big", value: POW53 }), [
    { start: 0, end: 100 },
  ]);
  assert.deepEqual(pruneZoneTable(bigTbl, { op: "lt", column: "big", value: POW53 + 1n }), [
    { start: 0, end: 200 },
  ]);

  // i64::MIN / i64::MAX / u64::MAX
  assert.deepEqual(pruneZoneTable(bigTbl, { op: "eq", column: "big", value: I64_MIN }), [
    { start: 0, end: 100 },
  ]);
  assert.deepEqual(pruneZoneTable(bigTbl, { op: "neq", column: "big", value: I64_MAX }), [
    { start: 0, end: 200 },
    { start: 300, end: 400 },
  ]);
  assert.deepEqual(pruneZoneTable(bigTbl, { op: "eq", column: "big", value: U64_MAX }), [
    { start: 300, end: 400 },
  ]);
  assert.deepEqual(pruneZoneTable(bigTbl, { op: "eq", column: "big", value: U64_MAX - 2n }), []);

  // Mixed bigint zone with JS number predicate (exact IEEE-754 comparison)
  assert.deepEqual(pruneZoneTable(bigTbl, { op: "eq", column: "big", value: Number(POW53) }), [
    { start: 100, end: 200 },
  ]);
  assert.deepEqual(pruneZoneTable(bigTbl, { op: "gt", column: "big", value: Number(POW53) }), [
    { start: 100, end: 400 },
  ]);
  assert.deepEqual(pruneZoneTable(bigTbl, { op: "eq", column: "big", value: 9007199254740994 }), []);

  // Fractional number against small bigint zone
  const smallTbl = makeZoneTable("n", [
    makeEntry({
      zone: 0,
      rowStart: 0,
      rowEnd: 10,
      min: 10n,
      minExact: true,
      max: 20n,
      maxExact: true,
      nullCount: 0,
    }),
  ]);
  assert.deepEqual(pruneZoneTable(smallTbl, { op: "lt", column: "n", value: 10.5 }), [
    { start: 0, end: 10 },
  ]);
  assert.deepEqual(pruneZoneTable(smallTbl, { op: "lt", column: "n", value: 9.5 }), []);
  assert.deepEqual(pruneZoneTable(smallTbl, { op: "gt", column: "n", value: 19.5 }), [
    { start: 0, end: 10 },
  ]);
  assert.deepEqual(pruneZoneTable(smallTbl, { op: "gt", column: "n", value: 20.5 }), []);
  assert.deepEqual(pruneZoneTable(smallTbl, { op: "eq", column: "n", value: 15.5 }), [
    { start: 0, end: 10 },
  ]);
  // Incomparable types conservatively survive
  assert.deepEqual(pruneZoneTable(smallTbl, { op: "eq", column: "n", value: "not_a_number" }), [
    { start: 0, end: 10 },
  ]);
});

test("pruneZoneTable soundness: bool ordering", () => {
  const boolTbl = makeZoneTable(
    "b",
    [
      makeEntry({
        zone: 0,
        rowStart: 0,
        rowEnd: 50,
        min: false,
        minExact: true,
        max: false,
        maxExact: true,
        nullCount: 0,
      }),
      makeEntry({
        zone: 1,
        rowStart: 50,
        rowEnd: 100,
        min: true,
        minExact: true,
        max: true,
        maxExact: true,
        nullCount: 0,
      }),
    ],
    { dtype: "bool?", valueType: "bool" },
  );
  assert.deepEqual(pruneZoneTable(boolTbl, { op: "eq", column: "b", value: true }), [
    { start: 50, end: 100 },
  ]);
  assert.deepEqual(pruneZoneTable(boolTbl, { op: "neq", column: "b", value: false }), [
    { start: 50, end: 100 },
  ]);
  assert.deepEqual(pruneZoneTable(boolTbl, { op: "gt", column: "b", value: false }), [
    { start: 50, end: 100 },
  ]);
  assert.deepEqual(pruneZoneTable(boolTbl, { op: "lt", column: "b", value: true }), [
    { start: 0, end: 50 },
  ]);
});

// ============================================================================
// 4. End-to-End WASM Tests
// ============================================================================

const rtPromise = BloodVortexRuntime.instantiate(readFileSync(WASM_PATH));

test("E2E WASM: multi_zone_test.vortex zone decoding, tail-hit, coalescing, pushdown, and dict slicing", async (t) => {
  if (!existsSync(MULTI_ZONE_PATH)) {
    t.skip(`${MULTI_ZONE_PATH} not present`);
    return;
  }

  const rt = await rtPromise;
  const buf = new Uint8Array(readFileSync(MULTI_ZONE_PATH));
  const fullTail = buf;
  const tailMeta = rt.inspectTail(fullTail, buf.length);
  assert.equal(tailMeta.rows, 30000);
  assert.equal(tailMeta.columns.length, 7);

  // 1. Direct planColumnZones + decodeZoneMapChunk + readColumnZoneMaps checks
  const bucketPlan = rt.planColumnZones(fullTail, buf.length, 2);
  assert.equal(bucketPlan.length, 1);
  assert.equal(bucketPlan[0].encoding, "vortex.zoned");
  assert.equal(bucketPlan[0].zoneLen, 8192);
  assert.equal(bucketPlan[0].rowCount, 30000);
  assert.equal(bucketPlan[0].zoneCount, 4);
  assert.equal(bucketPlan[0].logicalStats, true);
  assert.equal(bucketPlan[0].chunks.length, 1);
  const bChunk = bucketPlan[0].chunks[0];
  const decodedBucket = rt.decodeZoneMapChunk(
    fullTail,
    buf.length,
    2,
    bucketPlan[0].zoneMapIndex,
    buf.subarray(bChunk.offset, bChunk.offset + bChunk.len),
    bChunk.zoneOffset,
    bChunk.zoneRows,
  );
  assert.equal(decodedBucket.colName, "bucket_start");
  assert.equal(decodedBucket.valueType, "i64");
  assert.equal(decodedBucket.entries.length, 4);
  assert.equal(decodedBucket.entries[0].min, 1700000000000n);
  assert.equal(decodedBucket.entries[3].max, 1703032400000n);

  // readColumnZoneMaps (single-column helper) + duplicate/empty colIndices on readColumnsZoneMaps
  const singleCounting = makeCountingReader(buf);
  const singleMaps = await rt.readColumnZoneMaps(singleCounting.reader, fullTail, 2);
  assert.equal(singleCounting.calls, 0);
  assert.deepEqual(singleMaps, [decodedBucket]);
  assert.equal((await rt.readColumnsZoneMaps(singleCounting.reader, fullTail, [])).size, 0);
  const dedupMaps = await rt.readColumnsZoneMaps(singleCounting.reader, fullTail, [2, 2, 0]);
  assert.deepEqual(Array.from(dedupMaps.keys()), [2, 0]);

  // Invalid zone slice bounds throw RangeError
  assert.throws(
    () => rt.decodeZoneMapChunk(fullTail, buf.length, 2, 0, buf.subarray(bChunk.offset, bChunk.offset + bChunk.len), -1, 4),
    RangeError,
  );

  // 2. Inspect decoded zone tables across all columns (full tail => 0 readRange calls)
  const fullCounting = makeCountingReader(buf);
  const allMaps = await rt.readColumnsZoneMaps(fullCounting.reader, fullTail, [0, 1, 2, 3, 4, 5, 6]);
  assert.equal(fullCounting.calls, 0);
  assert.equal(fullCounting.totalBytes, 0);

  // col 2 (bucket_start) i64 values must be converted to exact BigInt
  const bucketMaps = allMaps.get(2);
  assert.ok(bucketMaps && bucketMaps.length === 1);
  assert.equal(bucketMaps[0].valueType, "i64");
  assert.equal(bucketMaps[0].entries.length, 4);
  assert.equal(typeof bucketMaps[0].entries[0].min, "bigint");
  assert.equal(bucketMaps[0].entries[0].min, 1700000000000n);
  assert.equal(bucketMaps[0].entries[3].max, 1703032400000n);
  assert.equal(bucketMaps[0].entries[0].minExact, true);
  assert.equal(bucketMaps[0].entries[0].maxExact, true);

  // col 3 (score) f64 with all-null zone 1 and NaN in zone 2
  const scoreMaps = allMaps.get(3);
  assert.ok(scoreMaps && scoreMaps.length === 1);
  assert.equal(scoreMaps[0].isFloat, true);
  assert.equal(scoreMaps[0].entries[1].nullCount, 8192);
  assert.equal(scoreMaps[0].entries[1].min, null);
  assert.equal(scoreMaps[0].entries[2].nanCount, 1);
  assert.equal(scoreMaps[0].entries[3].min, -50);
  assert.equal(scoreMaps[0].entries[3].max, -41);

  // col 4 (long_str) has maxUnknown: true and U+10FFFF min in zone 2
  const longStrMaps = allMaps.get(4);
  assert.ok(longStrMaps && longStrMaps.length === 1);
  assert.equal(longStrMaps[0].entries[2].maxUnknown, true);
  assert.equal(longStrMaps[0].entries[2].max, null);
  assert.equal(longStrMaps[0].entries[2].min?.codePointAt(0), 0x10ffff);

  // col 6 (all_null) has no zone maps
  assert.deepEqual(allMaps.get(6), []);

  // 3. Tail-hit short-circuit with a 9,000-byte tail covering all zone segments (100528..105236)
  const tail9k = buf.subarray(buf.length - 9000);
  const hitCounting = makeCountingReader(buf);
  const hitCoalescing = new CoalescingRangeReader(hitCounting.reader);
  const hitMeta = rt.inspectTail(tail9k, buf.length);
  const hitRanges = await rt.pruneRowRanges(hitCoalescing, tail9k, hitMeta, {
    op: "and",
    predicates: [
      { op: "eq", column: "row_kind", value: "user_hour" },
      { op: "gte", column: "bucket_start", value: 1703000000000n },
    ],
  });
  assert.deepEqual(hitRanges, [{ start: 24576, end: 30000 }]);
  assert.equal(hitCounting.calls, 0, "tail-hit must perform 0 readRange calls");
  assert.equal(hitCounting.totalBytes, 0);

  // 4. Partial-tail coalesced Range GET (tail = last 6,000 bytes => start = 103012)
  //    Cols 0..3 zone segments lie at [100528, 103100) (outside/straddling tailStart=103012),
  //    while cols 4..5 zone segments lie at [103104, 105236) (inside tail => tail-hit!).
  const tail6k = buf.subarray(buf.length - 6000);
  const partialCounting = makeCountingReader(buf);
  const partialCoalescing = new CoalescingRangeReader(partialCounting.reader);
  const partialMaps = await rt.readColumnsZoneMaps(partialCoalescing, tail6k, [0, 1, 2, 3, 4, 5]);
  assert.equal(partialCounting.calls, 1, "all missing non-tail zone chunks must coalesce into 1 GET");
  assert.equal(
    partialCounting.totalBytes,
    103100 - 100528,
    "must only fetch non-tail zone chunks [100528, 103100), skipping tail-hit cols 4..5",
  );
  for (let c = 0; c <= 5; c++) {
    assert.deepEqual(partialMaps.get(c), allMaps.get(c));
  }

  // Plain (non-coalescing) RangeReader with partial tail still tail-hits cols 4..5 and fetches only cols 0..3
  const plainPartial = makeCountingReader(buf);
  const plainMaps = await rt.readColumnsZoneMaps(plainPartial.reader, tail6k, [0, 1, 2, 3, 4, 5]);
  assert.equal(plainPartial.calls, 4);
  assert.equal(plainPartial.totalBytes, 492 + 796 + 304 + 972);
  for (let c = 0; c <= 5; c++) {
    assert.deepEqual(plainMaps.get(c), allMaps.get(c));
  }

  // 4,000-byte tail (start = 105012, all 6 zone segments outside/straddling tail)
  const tail4k = buf.subarray(buf.length - 4000);
  const smallCounting = makeCountingReader(buf);
  const smallCoalescing = new CoalescingRangeReader(smallCounting.reader);
  await rt.readColumnsZoneMaps(smallCoalescing, tail4k, [0, 1, 2, 3, 4, 5]);
  assert.equal(smallCounting.calls, 1, "all 6 zone segments coalesce into 1 Range GET");
  assert.equal(smallCounting.totalBytes, 105236 - 100528);

  // 5. Build ground-truth full 30,000-row scan (unpruned)
  const scanCounting = makeCountingReader(buf);
  const fullRowKind = flattenDictStrChunks(
    await rt.readDictStrColumnRange(scanCounting.reader, fullTail, 0, 0, 30000),
  );
  const fullDimMask = flattenDictStrChunks(
    await rt.readDictStrColumnRange(scanCounting.reader, fullTail, 1, 0, 30000),
  );
  const fullBucket = flattenI64Chunks(
    await rt.readI64ColumnRange(scanCounting.reader, fullTail, 2, 0, 30000),
  );
  const fullLongStr = flattenDictStrChunks(
    await rt.readDictStrColumnRange(scanCounting.reader, fullTail, 4, 0, 30000),
  );
  const fullFlag = flattenBoolChunks(
    await rt.readBoolColumnRange(scanCounting.reader, fullTail, 5, 0, 30000),
  );
  const unprunedBytes = scanCounting.totalBytes;
  assert.equal(fullRowKind.size, 30000);
  assert.equal(fullDimMask.size, 30000);
  assert.equal(fullBucket.size, 30000);
  assert.equal(fullLongStr.size, 30000);
  assert.equal(fullFlag.size, 30000);

  // 6. Verify dict column (`dimension_mask`) slicing on non-contiguous surviving ranges (zones 0 and 3)
  const orPred = {
    op: "or",
    predicates: [
      { op: "eq", column: "row_kind", value: "request_hour" },
      { op: "eq", column: "row_kind", value: "user_hour" },
    ],
  };
  const orCounting = makeCountingReader(buf);
  const orCoalescing = new CoalescingRangeReader(orCounting.reader);
  const orRanges = await rt.pruneRowRanges(orCoalescing, tail9k, hitMeta, orPred);
  assert.deepEqual(orRanges, [
    { start: 0, end: 8192 },
    { start: 24576, end: 30000 },
  ]);
  const prunedDimChunks = await rt.readDictStrColumnRanges(orCoalescing, tail9k, 1, orRanges);
  assert.equal(prunedDimChunks.length, 2);
  assert.equal(prunedDimChunks[0].rowOffset, 0);
  assert.equal(prunedDimChunks[0].rows, 8192);
  assert.equal(prunedDimChunks[1].rowOffset, 24576);
  assert.equal(prunedDimChunks[1].rows, 5424);
  // Coalescing reader fetches dict values + codes ONCE (1 coalesced GET for [488..1036))
  assert.equal(orCounting.calls, 1);

  const prunedDimRows = flattenDictStrChunks(prunedDimChunks);
  assert.equal(prunedDimRows.size, 8192 + 5424);
  for (const [rowIdx, val] of prunedDimRows) {
    assert.equal(val, fullDimMask.get(rowIdx), `dimension_mask mismatch at row ${rowIdx}`);
  }
  assert.equal(prunedDimRows.has(8192), false);
  assert.equal(prunedDimRows.has(16384), false);
  assert.equal(prunedDimRows.has(24575), false);

  // Also verify unsorted/overlapping ranges are normalized by readDictStrColumnRanges
  const messyDimChunks = await rt.readDictStrColumnRanges(orCoalescing, tail9k, 1, [
    { start: 25000, end: 26000 },
    { start: 500, end: 900 },
    { start: 800, end: 1200 },
    { start: 100, end: 100 },
  ]);
  assert.equal(messyDimChunks.length, 2);
  assert.equal(messyDimChunks[0].rowOffset, 500);
  assert.equal(messyDimChunks[0].rows, 700);
  assert.equal(messyDimChunks[1].rowOffset, 25000);
  assert.equal(messyDimChunks[1].rows, 1000);
  const messyDimRows = flattenDictStrChunks(messyDimChunks);
  for (const [r, val] of messyDimRows) {
    assert.equal(val, fullDimMask.get(r));
  }

  // 7. Pure multi-column AND/OR pushdown parity against full 30,000-row scan (no hardcoded zone assumptions)
  const complexPred = {
    op: "or",
    predicates: [
      {
        op: "and",
        predicates: [
          { op: "eq", column: "row_kind", value: "request_hour" },
          { op: "eq", column: "dimension_mask", value: "model_user" },
          { op: "eq", column: "flag", value: false },
          { op: "lt", column: "bucket_start", value: 1700010000000n },
        ],
      },
      {
        op: "and",
        predicates: [
          { op: "eq", column: "row_kind", value: "user_hour" },
          { op: "eq", column: "flag", value: true },
          { op: "gte", column: "long_str", value: "short_a" },
          { op: "lte", column: "long_str", value: "short_z" },
        ],
      },
    ],
  };
  const cxCounting = makeCountingReader(buf);
  const cxCoalescing = new CoalescingRangeReader(cxCounting.reader);
  const cxRanges = await rt.pruneRowRanges(cxCoalescing, tail9k, hitMeta, complexPred);
  assert.deepEqual(cxRanges, [
    { start: 0, end: 8192 },
    { start: 24576, end: 30000 },
  ]);

  const cxRowKind = flattenDictStrChunks(await rt.readDictStrColumnRanges(cxCoalescing, tail9k, 0, cxRanges));
  const cxDim = flattenDictStrChunks(await rt.readDictStrColumnRanges(cxCoalescing, tail9k, 1, cxRanges));
  const cxBucket = flattenI64Chunks(await rt.readI64ColumnRanges(cxCoalescing, tail9k, 2, cxRanges));
  const cxLong = flattenDictStrChunks(await rt.readDictStrColumnRanges(cxCoalescing, tail9k, 4, cxRanges));
  const cxFlag = flattenBoolChunks(await rt.readBoolColumnRanges(cxCoalescing, tail9k, 5, cxRanges));

  function evalComplex(rk, dm, bk, ls, fl) {
    const branchA =
      rk === "request_hour" && dm === "model_user" && fl === false && bk !== null && bk < 1700010000000n;
    const branchB =
      rk === "user_hour" &&
      fl === true &&
      ls !== null &&
      compareUtf8(ls, "short_a") >= 0 &&
      compareUtf8(ls, "short_z") <= 0;
    return branchA || branchB;
  }

  const expectedComplex = [];
  for (let r = 0; r < 30000; r++) {
    if (evalComplex(fullRowKind.get(r), fullDimMask.get(r), fullBucket.get(r), fullLongStr.get(r), fullFlag.get(r))) {
      expectedComplex.push(r);
    }
  }
  const actualComplex = [];
  for (const r of cxRowKind.keys()) {
    if (evalComplex(cxRowKind.get(r), cxDim.get(r), cxBucket.get(r), cxLong.get(r), cxFlag.get(r))) {
      actualComplex.push(r);
    }
  }
  assert.ok(expectedComplex.length > 0);
  assert.deepEqual(actualComplex, expectedComplex);

  // 8. Pushdown with `score < 0` skips reading the 59 KB `score` column and `long_str` (12 KB), reading far fewer bytes!
  const scorePred = {
    op: "and",
    predicates: [
      { op: "lt", column: "score", value: 0 },
      { op: "eq", column: "dimension_mask", value: "model_provider" },
      { op: "eq", column: "flag", value: true },
      { op: "gte", column: "bucket_start", value: 1703000000000n },
    ],
  };
  const pushCounting = makeCountingReader(buf);
  const pushCoalescing = new CoalescingRangeReader(pushCounting.reader);
  const pushRanges = await rt.pruneRowRanges(pushCoalescing, tail9k, hitMeta, scorePred);
  assert.deepEqual(pushRanges, [{ start: 24576, end: 30000 }]);

  const pDim = flattenDictStrChunks(
    await rt.readDictStrColumnRanges(pushCoalescing, tail9k, 1, pushRanges),
  );
  const pBucket = flattenI64Chunks(
    await rt.readI64ColumnRanges(pushCoalescing, tail9k, 2, pushRanges),
  );
  const pFlag = flattenBoolChunks(
    await rt.readBoolColumnRanges(pushCoalescing, tail9k, 5, pushRanges),
  );
  assert.equal(pDim.size, 5424);
  for (const r of pDim.keys()) {
    assert.equal(pDim.get(r), fullDimMask.get(r));
    assert.equal(pBucket.get(r), fullBucket.get(r));
    assert.equal(pFlag.get(r), fullFlag.get(r));
  }
  const unprunedWithScoreBytes = unprunedBytes + 59300;
  assert.ok(
    pushCounting.totalBytes < unprunedWithScoreBytes / 3,
    `expected pruned bytes (${pushCounting.totalBytes}) << unpruned (${unprunedWithScoreBytes})`,
  );

  // 9. Contradictory multi-column AND prunes to empty => 0 data bytes read!
  const emptyCounting = makeCountingReader(buf);
  const emptyCoalescing = new CoalescingRangeReader(emptyCounting.reader);
  const emptyRanges = await rt.pruneRowRanges(emptyCoalescing, tail9k, hitMeta, {
    op: "and",
    predicates: [
      { op: "eq", column: "row_kind", value: "request_hour" },
      { op: "eq", column: "flag", value: true },
    ],
  });
  assert.deepEqual(emptyRanges, []);
  assert.deepEqual(await rt.readI64ColumnRanges(emptyCoalescing, tail9k, 2, emptyRanges), []);
  assert.deepEqual(await rt.readBoolColumnRanges(emptyCoalescing, tail9k, 5, emptyRanges), []);
  assert.deepEqual(await rt.readDictStrColumnRanges(emptyCoalescing, tail9k, 1, emptyRanges), []);
  assert.equal(emptyCounting.calls, 0);
  assert.equal(emptyCounting.totalBytes, 0);

  // 10. 0-row tailMeta short-circuits with 0 I/O
  assert.deepEqual(
    await rt.pruneRowRanges(emptyCoalescing, tail9k, { ...hitMeta, rows: 0 }, { op: "eq", column: "row_kind", value: "user_hour" }),
    [],
  );
  assert.equal(emptyCounting.calls, 0);

  // 11. isNull / isNotNull on `flag` (zone 1 is all-null, zones 0,2,3 have 0 nulls)
  const flagNullRanges = await rt.pruneRowRanges(emptyCoalescing, tail9k, hitMeta, {
    op: "isNull",
    column: "flag",
  });
  assert.deepEqual(flagNullRanges, [{ start: 8192, end: 16384 }]);
  const flagNotNullRanges = await rt.pruneRowRanges(emptyCoalescing, tail9k, hitMeta, {
    op: "isNotNull",
    column: "flag",
  });
  assert.deepEqual(flagNotNullRanges, [
    { start: 0, end: 8192 },
    { start: 16384, end: 30000 },
  ]);
  const prunedFlagNotNull = flattenBoolChunks(
    await rt.readBoolColumnRanges(emptyCoalescing, tail9k, 5, flagNotNullRanges),
  );
  assert.equal(prunedFlagNotNull.size, 30000 - 8192);
  for (const [r, val] of prunedFlagNotNull) {
    assert.notEqual(val, null);
    assert.equal(val, fullFlag.get(r));
  }

  // 12. UTF-8 supplementary char & maxUnknown on real `long_str` column
  const e000Ranges = await rt.pruneRowRanges(emptyCoalescing, tail9k, hitMeta, {
    op: "eq",
    column: "long_str",
    value: "\uE000",
  });
  assert.deepEqual(e000Ranges, []);

  const gtZzzRanges = await rt.pruneRowRanges(emptyCoalescing, tail9k, hitMeta, {
    op: "gt",
    column: "long_str",
    value: "zzzz",
  });
  assert.deepEqual(gtZzzRanges, [{ start: 16384, end: 24576 }]);

  // 13. Unzoned column (`all_null`) and unknown column are handled conservatively
  assert.deepEqual(
    await rt.pruneRowRanges(emptyCoalescing, tail9k, hitMeta, {
      op: "and",
      predicates: [
        { op: "eq", column: "all_null", value: 123n },
        { op: "eq", column: "nonexistent", value: "abc" },
        { op: "eq", column: "row_kind", value: "user_hour" },
      ],
    }),
    [{ start: 24576, end: 30000 }],
  );
  assert.deepEqual(
    await rt.pruneRowRanges(emptyCoalescing, tail9k, hitMeta, {
      op: "or",
      predicates: [
        { op: "eq", column: "all_null", value: 123n },
        { op: "eq", column: "row_kind", value: "user_hour" },
      ],
    }),
    [{ start: 0, end: 30000 }],
  );
});

test("E2E WASM: vortex-canary-v22.vortex zone maps, partial-tail coalescing, and i64 dict slicing", async (t) => {
  if (!existsSync(CANARY_PATH)) {
    t.skip(`${CANARY_PATH} not present`);
    return;
  }

  const rt = await rtPromise;
  const buf = new Uint8Array(readFileSync(CANARY_PATH));
  const tailMeta = rt.inspectTail(buf, buf.length);
  assert.equal(tailMeta.rows, 88);

  // Full-tail hit => 0 readRange calls
  const hitCounting = makeCountingReader(buf);
  const rangesHit = await rt.pruneRowRanges(hitCounting.reader, buf, tailMeta, {
    op: "and",
    predicates: [
      { op: "eq", column: "row_kind", value: "request_hour" },
      { op: "gte", column: "bucket_start", value: 1786356000000n },
      { op: "isNotNull", column: "model" },
    ],
  });
  assert.deepEqual(rangesHit, [{ start: 0, end: 88 }]);
  assert.equal(hitCounting.calls, 0);

  // Out-of-bounds predicate prunes the single zone completely
  const rangesMiss = await rt.pruneRowRanges(hitCounting.reader, buf, tailMeta, {
    op: "gt",
    column: "bucket_start",
    value: 1786359600000n,
  });
  assert.deepEqual(rangesMiss, []);
  assert.equal(hitCounting.calls, 0);

  // Partial tail (20,000 bytes => start 39276): covers footer, excludes zone segments [29920, 30696)
  const tail20k = buf.subarray(buf.length - 20000);
  const meta20k = rt.inspectTail(tail20k, buf.length);
  const partialCounting = makeCountingReader(buf);
  const partialCoalescing = new CoalescingRangeReader(partialCounting.reader);
  const partialRes = await rt.pruneRowRanges(partialCoalescing, tail20k, meta20k, {
    op: "and",
    predicates: [
      { op: "eq", column: "row_kind", value: "user_hour" },
      { op: "eq", column: "dimension_mask", value: "provider" },
      { op: "lte", column: "bucket_start", value: 1786359600000n },
    ],
  });
  assert.deepEqual(partialRes, [{ start: 0, end: 88 }]);
  assert.equal(partialCounting.calls, 1, "3 zone segments must coalesce into 1 Range GET");
  assert.equal(partialCounting.totalBytes, 30696 - 29920);

  // Mixed partial tail (25,000 bytes => start 34276): `latency_ms` zone [34840, 35016) is a tail-hit,
  // while `row_kind`..`bucket_start` [29920, 30696) coalesce into 1 Range GET!
  const tail25k = buf.subarray(buf.length - 25000);
  const meta25k = rt.inspectTail(tail25k, buf.length);
  const mixedCounting = makeCountingReader(buf);
  const mixedCoalescing = new CoalescingRangeReader(mixedCounting.reader);
  const mixedRes = await rt.pruneRowRanges(mixedCoalescing, tail25k, meta25k, {
    op: "and",
    predicates: [
      { op: "eq", column: "row_kind", value: "user_hour" },
      { op: "lte", column: "bucket_start", value: 1786359600000n },
      { op: "isNotNull", column: "latency_ms" },
    ],
  });
  assert.deepEqual(mixedRes, [{ start: 0, end: 88 }]);
  assert.equal(mixedCounting.calls, 1);
  assert.equal(mixedCounting.totalBytes, 30696 - 29920);

  // Verify `i64` `vortex.dict` column (`latency_ms`, col 23) slicing across non-contiguous ranges!
  const latencyIdx = tailMeta.columns.findIndex((c) => c.name === "latency_ms");
  assert.ok(latencyIdx >= 0);
  const latencyPlan = rt.planColumnChunks(buf, buf.length, latencyIdx, 0, 88);
  assert.equal(latencyPlan[0].kind, "dict");

  const fullLatency = flattenI64Chunks(
    await rt.readI64ColumnRange(hitCounting.reader, buf, latencyIdx, 0, 88),
  );
  assert.equal(fullLatency.size, 88);

  const subRanges = [
    { start: 5, end: 20 },
    { start: 50, end: 75 },
  ];
  const dictCounting = makeCountingReader(buf);
  const dictCoalescing = new CoalescingRangeReader(dictCounting.reader);
  const slicedChunks = await rt.readI64ColumnRanges(dictCoalescing, buf, latencyIdx, subRanges);
  assert.equal(slicedChunks.length, 2);
  assert.equal(slicedChunks[0].rowOffset, 5);
  assert.equal(slicedChunks[0].rows, 15);
  assert.equal(slicedChunks[1].rowOffset, 50);
  assert.equal(slicedChunks[1].rows, 25);
  assert.equal(dictCounting.calls, 1, "dict values + codes prefetched in 1 coalesced GET");

  const slicedMap = flattenI64Chunks(slicedChunks);
  assert.equal(slicedMap.size, 40);
  for (const [r, val] of slicedMap) {
    assert.equal(val, fullLatency.get(r), `latency_ms mismatch at row ${r}`);
  }
  assert.equal(slicedMap.has(0), false);
  assert.equal(slicedMap.has(20), false);
  assert.equal(slicedMap.has(49), false);
  assert.equal(slicedMap.has(75), false);
});

test("E2E WASM: zoned_chunked.vortex skips entire data segments and drastically cuts bytes read", async (t) => {
  if (!existsSync(ZONED_CHUNKED_PATH)) {
    t.skip(`${ZONED_CHUNKED_PATH} not present`);
    return;
  }

  const rt = await rtPromise;
  const buf = new Uint8Array(readFileSync(ZONED_CHUNKED_PATH));
  // Tail of last 10,000 bytes covers all zone segments (976912..978984) + footer
  const tail = buf.subarray(buf.length - 10000);
  const meta = rt.inspectTail(tail, buf.length);
  assert.equal(meta.rows, 300000);

  // Prune to tail chunk only: big_id >= 270000n => zones 32..36 => [262144, 300000)
  const prunedCounting = makeCountingReader(buf);
  const prunedCoalescing = new CoalescingRangeReader(prunedCounting.reader);
  const ranges = await rt.pruneRowRanges(prunedCoalescing, tail, meta, {
    op: "gte",
    column: "big_id",
    value: 270000n,
  });
  assert.deepEqual(ranges, [{ start: 262144, end: 300000 }]);
  assert.equal(prunedCounting.calls, 0, "zone maps served from tail");

  // Read rand_val (col 1) only for surviving ranges => skips chunks 0 and 1 (655 KB saved!)
  const prunedRandChunks = await rt.readI64ColumnRanges(prunedCoalescing, tail, 1, ranges);
  const prunedBytes = prunedCounting.totalBytes;

  // Compare against unpruned full read of rand_val
  const fullCounting = makeCountingReader(buf);
  const fullRandChunks = await rt.readI64ColumnRange(fullCounting.reader, tail, 1, 0, 300000);
  const fullBytes = fullCounting.totalBytes;

  assert.ok(
    prunedBytes < fullBytes * 0.2,
    `expected pruned bytes (${prunedBytes}) < 20% of full bytes (${fullBytes})`,
  );

  const fullRand = flattenI64Chunks(fullRandChunks);
  const prunedRand = flattenI64Chunks(prunedRandChunks);
  assert.equal(prunedRand.size, 300000 - 262144);
  for (const [r, val] of prunedRand) {
    assert.equal(val, fullRand.get(r), `rand_val mismatch at row ${r}`);
  }

  // Non-contiguous OR across first and last chunks skips middle chunk 1 (327 KB saved!)
  const orCounting = makeCountingReader(buf);
  const orCoalescing = new CoalescingRangeReader(orCounting.reader);
  const orRanges = await rt.pruneRowRanges(orCoalescing, tail, meta, {
    op: "or",
    predicates: [
      { op: "lt", column: "big_id", value: 5000n },
      { op: "gte", column: "big_id", value: 295000n },
    ],
  });
  assert.deepEqual(orRanges, [
    { start: 0, end: 8192 },
    { start: 294912, end: 300000 },
  ]);
  const orRandChunks = await rt.readI64ColumnRanges(orCoalescing, tail, 1, orRanges);
  assert.equal(orRandChunks.length, 2);
  assert.equal(orRandChunks[0].rowOffset, 0);
  assert.equal(orRandChunks[0].rows, 8192);
  assert.equal(orRandChunks[1].rowOffset, 294912);
  assert.equal(orRandChunks[1].rows, 5088);
  // Gap between chunk 0 (end 328236) and chunk 2 (start 656096) is 327,860 > default 256 KiB maxGap,
  // so CoalescingRangeReader skips middle chunk 1 and issues 2 parallel GETs!
  assert.equal(orCounting.calls, 2);
  assert.ok(orCounting.totalBytes < fullBytes - 300000);

  const orRand = flattenI64Chunks(orRandChunks);
  assert.equal(orRand.size, 8192 + 5088);
  for (const [r, val] of orRand) {
    assert.equal(val, fullRand.get(r));
  }
});
