import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  BloodVortexRuntime,
  CoalescingRangeReader,
  evaluateZonePredicate,
  openHttpVortexRangeReader,
  parseVortexRequiredTailBytes,
} from "../dist/blood-vortex.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WASM_PATH = path.resolve(__dirname, "../dist/blood-vortex.wasm");
const wasmBytes = fs.readFileSync(WASM_PATH);

function makeFileReader(filePath) {
  const fd = fs.openSync(filePath, "r");
  const byteLength = fs.fstatSync(fd).size;
  let reads = 0;
  let bytes = 0;
  const raw = {
    byteLength,
    async readRange(offset, length) {
      reads++;
      bytes += length;
      const buf = Buffer.alloc(length);
      fs.readSync(fd, buf, 0, length, offset);
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    },
  };
  return {
    raw,
    byteLength,
    readTail(maxTail = 600 * 1024) {
      const len = Math.min(maxTail, byteLength);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, byteLength - len);
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    },
    stats() {
      return { reads, bytes };
    },
    close() {
      fs.closeSync(fd);
    },
  };
}

function readWholeFileJson(runtime, buf) {
  const exp = runtime.exports;
  const dec = new TextDecoder("utf-8");
  const inPtr = exp.blood_alloc(buf.length, 16) >>> 0;
  new Uint8Array(exp.memory.buffer, inPtr, buf.length).set(buf);
  let cap = Math.max(256 * 1024, buf.length * 16);
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      const outPtr = exp.blood_alloc(cap, 16) >>> 0;
      try {
        const n = exp.vb_read_json(inPtr, buf.length, outPtr, cap);
        if (n === -2) {
          cap *= 4;
          continue;
        }
        if (n < 0) throw new Error(`vb_read_json failed (${n})`);
        return JSON.parse(dec.decode(new Uint8Array(exp.memory.buffer, outPtr, n)));
      } finally {
        exp.blood_free(outPtr, cap);
      }
    }
    throw new Error("vb_read_json exceeded buffer cap");
  } finally {
    exp.blood_free(inPtr, buf.length);
  }
}

test("WASM runtime instantiates and exports version 1 with zone-map ABI", async () => {
  const runtime = await BloodVortexRuntime.instantiate(wasmBytes);
  assert.equal(runtime.version(), 1);
  assert.equal(typeof runtime.exports.vb_plan_col_zones, "function");
  assert.equal(typeof runtime.exports.vb_decode_zone_map, "function");
});

test("evaluateZonePredicate prunes synchronously from cached zone tables", () => {
  const meta = {
    version: 1,
    rows: 280,
    segments: 10,
    layout: "vortex.struct",
    columns: [
      { name: "row_kind", dtype: "utf8" },
      { name: "dimension_mask", dtype: "utf8" },
    ],
  };
  const zoneMaps = new Map([
    [
      0,
      [
        {
          colIndex: 0,
          colName: "row_kind",
          dtype: "utf8",
          valueType: "str",
          isFloat: false,
          zoneLen: 0,
          rowCount: 280,
          entries: [
            { zone: 0, rowStart: 0, rowEnd: 103, min: "latency_distribution", minExact: true, max: "latency_distribution", maxExact: true, maxUnknown: false, nullCount: 0, nanCount: null, isConstant: null },
            { zone: 1, rowStart: 103, rowEnd: 180, min: "routing_hour", minExact: true, max: "routing_hour", maxExact: true, maxUnknown: false, nullCount: 0, nanCount: null, isConstant: null },
            { zone: 2, rowStart: 180, rowEnd: 280, min: "request_hour", minExact: true, max: "request_hour", maxExact: true, maxUnknown: false, nullCount: 0, nanCount: null, isConstant: null },
          ],
        },
      ],
    ],
    [
      1,
      [
        {
          colIndex: 1,
          colName: "dimension_mask",
          dtype: "utf8",
          valueType: "str",
          isFloat: false,
          zoneLen: 0,
          rowCount: 280,
          entries: [
            { zone: 0, rowStart: 0, rowEnd: 103, min: "model", minExact: true, max: "model", maxExact: true, maxUnknown: false, nullCount: 0, nanCount: null, isConstant: null },
            { zone: 1, rowStart: 103, rowEnd: 180, min: "provider", minExact: true, max: "provider", maxExact: true, maxUnknown: false, nullCount: 0, nanCount: null, isConstant: null },
            { zone: 2, rowStart: 180, rowEnd: 280, min: "model_provider", minExact: true, max: "model_provider", maxExact: true, maxUnknown: false, nullCount: 0, nanCount: null, isConstant: null },
          ],
        },
      ],
    ],
  ]);
  const ranges = evaluateZonePredicate(meta, zoneMaps, {
    op: "and",
    predicates: [
      { op: "eq", column: "row_kind", value: "request_hour" },
      { op: "eq", column: "dimension_mask", value: "model_provider" },
    ],
  });
  assert.deepEqual(ranges, [{ start: 180, end: 280 }]);
});

test("openHttpVortexRangeReader forwards AbortSignal and stops on abort", async () => {
  const controller = new AbortController();
  const seenSignals = [];
  const fakeBody = new Uint8Array(64);
  const mockFetch = async (_input, init) => {
    seenSignals.push(init?.signal ?? null);
    return new Response(fakeBody, {
      status: 206,
      headers: {
        ETag: '"etag-sig"',
        "Content-Range": `bytes 0-${fakeBody.byteLength - 1}/${fakeBody.byteLength}`,
      },
    });
  };
  const opened = await openHttpVortexRangeReader(
    "https://example.test/v22.vortex",
    mockFetch,
    64,
    1024,
    controller.signal,
  );
  assert.equal(seenSignals[0], controller.signal);

  const reason = new Error("cancelled by caller");
  controller.abort(reason);
  await assert.rejects(
    () => opened.reader.readRange(0, 8),
    (err) => err === reason,
  );
  assert.equal(seenSignals.length, 1);

  await assert.rejects(
    () =>
      openHttpVortexRangeReader(
        "https://example.test/v22.vortex",
        mockFetch,
        64,
        1024,
        controller.signal,
      ),
    (err) => err === reason,
  );
  assert.equal(seenSignals.length, 1);
});

test("parseVortexRequiredTailBytes and openHttpVortexRangeReader auto-grow prefix when footer exceeds initial tail hint", async (t) => {
  assert.equal(parseVortexRequiredTailBytes(new Uint8Array(4), 4), null);
  assert.equal(parseVortexRequiredTailBytes(new Uint8Array(16), 16), null);

  const filePath = "/tmp/vortex-canary-v22.vortex";
  if (!fs.existsSync(filePath)) {
    t.skip("optional /tmp/vortex-canary-v22.vortex fixture not present");
    return;
  }
  const fileBuf = new Uint8Array(fs.readFileSync(filePath));
  const tinyTail = fileBuf.subarray(fileBuf.byteLength - 512);
  const reqTail = parseVortexRequiredTailBytes(tinyTail, fileBuf.byteLength);
  assert.ok(reqTail !== null && reqTail > 512 && reqTail < fileBuf.byteLength);

  const seenRanges = [];
  const mockFetch = async (_input, init) => {
    const h = new Headers(init?.headers);
    const range = h.get("Range") ?? "";
    seenRanges.push(range);
    if (range.startsWith("bytes=-")) {
      const want = Math.min(Number(range.slice(7)), fileBuf.byteLength);
      const s = fileBuf.byteLength - want;
      return new Response(fileBuf.subarray(s), {
        status: 206,
        headers: {
          ETag: '"etag-grow"',
          "Content-Range": `bytes ${s}-${fileBuf.byteLength - 1}/${fileBuf.byteLength}`,
        },
      });
    }
    const m = /^bytes=(\d+)-(\d+)$/u.exec(range);
    assert.ok(m);
    const s = Number(m[1]);
    const e = Number(m[2]);
    assert.equal(h.get("If-Match"), '"etag-grow"');
    return new Response(fileBuf.subarray(s, e + 1), {
      status: 206,
      headers: {
        ETag: '"etag-grow"',
        "Content-Range": `bytes ${s}-${e}/${fileBuf.byteLength}`,
      },
    });
  };

  const opened = await openHttpVortexRangeReader("https://example.test/v22.vortex", mockFetch, 512);
  assert.equal(opened.tail.byteLength, reqTail);
  assert.equal(seenRanges.length, 2);
  const runtime = await BloodVortexRuntime.instantiate(wasmBytes);
  const meta = runtime.inspectTail(opened.tail, opened.reader.byteLength);
  assert.equal(meta.rows, 88);
  assert.equal(meta.columns.length, 63);
});

test("E2E WASM: hardening_default.vortex (ALP patches, bitpacked patches, ALPRD patches)", async (t) => {
  const filePath = "/tmp/hardening_default.vortex";
  const expPath = filePath + ".expected.json";
  if (!fs.existsSync(filePath) || !fs.existsSync(expPath)) {
    t.skip("optional /tmp/hardening_default.vortex fixture not present");
    return;
  }
  const runtime = await BloodVortexRuntime.instantiate(wasmBytes);
  const got = readWholeFileJson(runtime, fs.readFileSync(filePath));
  const expected = JSON.parse(fs.readFileSync(expPath, "utf8"));
  assert.equal(got.rows, 2048);
  for (const [col, expVals] of Object.entries(expected)) {
    const gotVals = got.columns[col];
    assert.ok(Array.isArray(gotVals), `col ${col} failed: ${JSON.stringify(gotVals)}`);
    assert.equal(gotVals.length, expVals.length);
    for (let i = 0; i < expVals.length; i++) {
      if (typeof expVals[i] === "number" && !Number.isInteger(expVals[i])) {
        assert.ok(Math.abs(gotVals[i] - expVals[i]) <= 1e-12, `${col}[${i}] mismatch`);
      } else {
        assert.equal(gotVals[i], expVals[i], `${col}[${i}] mismatch`);
      }
    }
  }
});

test("E2E WASM: hardening_compact.vortex & pco_stress.vortex (Pco Classic/IntMult/FloatMult/FloatQuant/Lookback/Consecutive + zigzag + ALP patches)", async (t) => {
  const pairs = [
    ["/tmp/hardening_compact.vortex", "/tmp/hardening_compact.vortex.expected.json"],
    ["/tmp/pco_stress.vortex", "/tmp/pco_stress.expected.json"],
  ];
  const present = pairs.filter(([a, b]) => fs.existsSync(a) && fs.existsSync(b));
  if (present.length === 0) {
    t.skip("optional /tmp compact Pco fixtures not present");
    return;
  }
  const runtime = await BloodVortexRuntime.instantiate(wasmBytes);
  for (const [filePath, expPath] of present) {
    const got = readWholeFileJson(runtime, fs.readFileSync(filePath));
    const expected = JSON.parse(fs.readFileSync(expPath, "utf8"));
    assert.equal(got.rows, 2048);
    for (const [col, expVals] of Object.entries(expected)) {
      const gotVals = got.columns[col];
      assert.ok(Array.isArray(gotVals), `${filePath} col ${col} failed: ${JSON.stringify(gotVals)}`);
      assert.equal(gotVals.length, expVals.length);
      for (let i = 0; i < expVals.length; i++) {
        if (expVals[i] === null) {
          assert.equal(gotVals[i], null, `${col}[${i}] expected null`);
        } else if (typeof expVals[i] === "number" && !Number.isInteger(expVals[i])) {
          const tol = col.endsWith("f32") ? 1e-5 : 1e-9;
          assert.ok(Math.abs(gotVals[i] - expVals[i]) <= tol, `${col}[${i}] mismatch`);
        } else if (typeof expVals[i] === "number" && Math.abs(expVals[i]) > Number.MAX_SAFE_INTEGER) {
          assert.ok(Math.abs(gotVals[i] - expVals[i]) <= 2048, `${col}[${i}] approx mismatch`);
        } else {
          assert.equal(gotVals[i], expVals[i], `${col}[${i}] mismatch`);
        }
      }
    }
  }
});

test("E2E WASM: prod-cube.compact.vortex decodes all 63 column zone maps and prunes 21.7M rows", async (t) => {
  const filePath = "/tmp/prod-cube.compact.vortex";
  if (!fs.existsSync(filePath)) {
    t.skip("optional /tmp/prod-cube.compact.vortex fixture not present");
    return;
  }
  const runtime = await BloodVortexRuntime.instantiate(wasmBytes);
  const fh = makeFileReader(filePath);
  try {
    const tail = fh.readTail(600 * 1024);
    const reader = new CoalescingRangeReader(fh.raw);
    const meta = runtime.inspectTail(tail, fh.byteLength);
    assert.equal(meta.columns.length, 63);

    const ranges = await runtime.pruneRowRanges(reader, tail, meta, {
      op: "and",
      predicates: [
        { op: "eq", column: "row_kind", value: "request_hour" },
        { op: "eq", column: "dimension_mask", value: "model_provider" },
      ],
    });
    const surviving = ranges.reduce((s, r) => s + (r.end - r.start), 0);
    assert.ok(surviving > 0 && surviving < meta.rows * 0.05);

    const bsIdx = meta.columns.findIndex((c) => c.name === "bucket_start");
    const reqIdx = meta.columns.findIndex((c) => c.name === "requests");
    const [bsChunks, reqChunks] = await Promise.all([
      runtime.readI64ColumnRanges(reader, tail, bsIdx, ranges),
      runtime.readI64ColumnRanges(reader, tail, reqIdx, ranges),
    ]);
    assert.equal(
      bsChunks.reduce((s, c) => s + c.rows, 0),
      surviving,
    );
    assert.equal(
      reqChunks.reduce((s, c) => s + c.rows, 0),
      surviving,
    );
  } finally {
    fh.close();
  }
});
