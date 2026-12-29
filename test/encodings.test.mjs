import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  BloodVortexRuntime,
  CoalescingRangeReader,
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
