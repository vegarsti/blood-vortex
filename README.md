# blood-vortex

A standalone, zero-dependency [Vortex](https://vortex.dev/) v1 columnar file reader and streaming writer written in [Blood](https://blood-lang.org/), compiling to native code and a freestanding **~166 KB gzipped** `wasm32-unknown-unknown` module with zero host imports.

> **Experimental:** [Blood](https://github.com/anomalyco/blood) is early pre-alpha (`v0.0.25`) and this is an experimental port. Expect rough edges and breaking changes.

## Why?

- **Tiny browser/edge WASM bundle:** Compiles to ~482 KB raw (~166 KB gzipped) with SIMD128 enabled, full Zstd + trained-dictionary decompression via Blood's `std.compress.zstd`, and pure-Blood Pcodec (`vortex.pco`) decompression for `VortexWriteOptions.compact()` files.
- **Sans-I/O Range API + `zones_0` predicate pushdown:** Designed for lazy HTTP Range reads against object storage (S3/R2) without loading multi-hundred-MB `.vortex` files into memory. Includes zone-map pruning (`vortex.zoned`, `vortex.zoned.v2`, `vortex.stats`), ETag pinning (`If-Match`), and byte-range coalescing (`CoalescingRangeReader`).
- **Zero external dependencies:** Hand-written zero-copy FlatBuffers reader/builder and minimal Protobuf wire codec in Blood.

---

## Ported features

### Container & wire format (`src/fb.blood`, `src/fb_write.blood`, `src/format.blood`)
- [x] `VTXF` magic & 8-byte EOF marker validation (version `1`)
- [x] `Postscript` & `PostscriptSegment` (including `PostscriptMetadata` user-defined KV segments in the writer)
- [x] `Footer` (`array_specs`, `layout_specs`, 16-byte fixed `SegmentSpec` struct vector)
- [x] `SerializedArray` framing (`[padding][buffer 0]...[FlatBuffer Array][u32 fb_len]`) & 8-byte `Buffer` struct table
- [x] Zero-copy FlatBuffers reader + back-to-front FlatBuffers builder
- [x] Minimal Protobuf wire reader/writer (varint, zigzag `sint64`, length-delimited, `ScalarValue`, `PatchesMetadata`)
- [x] Sans-I/O tail-only metadata parsing (`parse_vortex_meta_from_tail`) + fast decode context (`parse_decode_context_from_tail` skipping the `Layout` tree & `SegmentSpec` table on segment decode)

### Data types (`DType`)
- [x] `Null`
- [x] `Bool` (nullable & non-nullable)
- [x] `Primitive`: `u8`, `u16`, `u32`, `u64`, `i8`, `i16`, `i32`, `i64`, `f32`, `f64`
- [x] `Utf8`, `Binary`
- [x] `Struct` (top-level columnar tables)
- [x] `Extension` (`vortex.timestamp` with nanosecond/microsecond/millisecond/second time units)
- [ ] `f16`, `Decimal`, `List`, `FixedSizeList`, `FixedSizeBinary`, `Map`, `Union`, `Variant`

### Layouts & Zone-Map Pruning (`src/decode.blood`, `src/zones.blood`, `src/main.blood`)
- [x] `vortex.struct`
- [x] `vortex.flat`
- [x] `vortex.zoned` / `vortex.zoned.v2` / `vortex.stats` (reads `data` child **and** decodes `zones_0` / `zones_i` statistics tables — `vortex.min`, `vortex.max`, `vortex.bounded_min`, `vortex.bounded_max { bound, unknown }`, `vortex.null_count`, `vortex.nan_count`, legacy `min_is_truncated` / `max_is_truncated` — for sound multi-column predicate pushdown)
- [x] `vortex.dict` (layout-level dictionary with chunked codes & sub-range slicing)
- [x] `vortex.chunked`

### Array encodings (`src/decode.blood`, `src/pco.blood`)
| Encoding | Status | Notes |
| --- | --- | --- |
| `vortex.primitive` | Ported | All integer & `f32`/`f64` PTypes + validity child |
| `vortex.bool` | Ported | Bit-packed + `BoolMetadata.offset` + validity child |
| `vortex.bytebool` | Ported | 1-byte-per-bool + validity child |
| `vortex.null` | Ported | All-null array |
| `vortex.varbin` | Ported | Offsets child + bytes buffer + validity child |
| `vortex.varbinview` | Ported | 16-byte Arrow views (inline ≤12B + out-of-line data buffers) |
| `vortex.fsst` | Ported | Current 3-buffer format (symbol table + `0xFF` escape) |
| `vortex.onpair` | Ported | Dictionary bytes + offsets + codes + row offsets |
| `vortex.zstd` | Ported | Multi-frame UTF-8/binary + trained dictionaries (`std.compress.zstd`) |
| `vortex.zstd_buffers` | Ported | Buffer-level Zstd wrapper + lifted validity child |
| `vortex.dict` | Ported | Array-level dictionary gather + combined validity |
| `vortex.chunked` | Ported | Array-level chunked concatenation |
| `vortex.shared` | Ported | Transparent wrapper |
| `vortex.constant` | Ported | Protobuf `ScalarValue` (including `ListValue` structs) + O(`slice_len`) fast path |
| `vortex.sequence` | Ported | `base + i * multiplier` |
| `vortex.runend` | Ported | Run-end decoding with `offset` slicing |
| `vortex.sparse` | Ported | Fill value + `PatchesMetadata` overrides |
| `vortex.masked` | Ported | Child array + validity mask intersection |
| `vortex.ext` / `vortex.timestamp` | Ported | Unwraps storage dtype |
| `vortex.datetimeparts` | Ported | `days`, `seconds`, `subseconds` reconstruction |
| `vortex.zigzag` | Ported | Signed integer zigzag decoding (`i8`/`i16`/`i32`/`i64`) |
| `fastlanes.bitpacked` (v1 & v2) | Ported | 1024-element FastLanes transpose (`u8`/`u16`/`u32`/`u64`) + patches (v1 & v2) |
| `fastlanes.for` (v1 & v2) | Ported | Global & per-chunk Frame-of-Reference |
| `fastlanes.delta` | Ported | FastLanes per-lane delta + untranspose + offset + validity |
| `fastlanes.rle` | Ported | FastLanes 1024-element chunked RLE + offset + validity |
| `vortex.alp` | Ported | Adaptive Lossless Floating-Point (`f32`/`f64`) + exception patches |
| `vortex.alprd` | Ported | ALP Real-Double + packed repeated dict + exception patches |
| `vortex.pco` | Ported | Pure-Blood Pcodec (`v0..v4.1`, `Classic`/`IntMult`/`FloatMult`/`FloatQuant`/`Dict`, `NoOp`/`Consecutive`/`Lookback`/`Conv1`) |
| `vortex.struct` | Ported | Struct array decoding with optional validity child (used in `zones` segments) |
| LZ4-compressed `Buffer` | Not yet | Reserved `Compression::LZ4` enum in `array.fbs` |

### Streaming writer (`src/writer.blood`)
- [x] Spec-compliant Vortex v1 file writer (`VortexWriter.new` for in-memory buffers and `VortexFileWriter.create` for streaming disk output over `std.sys.AtomicFile` with bounded segment flushing → `write_chunk` or zero-copy packed column writers `write_col_*` + `commit_chunk` → `finish`)
- [x] Emits `vortex.constant` (nulls, booleans, ints, strings, direct constant timestamps), `vortex.sparse` (mostly-null numeric & string columns), `vortex.runend` (including nullable runs), `fastlanes.for` + `fastlanes.bitpacked` (with outlier patches), `vortex.dict` (`u8` ≤256 & `u16` ≤65,535 codes, with optional `vortex.runend` / bitpacked codes & `vortex.zstd` values), `vortex.zstd` (high-cardinality UTF-8), `vortex.varbinview` (16-byte aligned views), `vortex.primitive`, `vortex.bool` (+ validity children), `vortex.timestamp[ms]` / `vortex.timestamp[ms, tz=UTC]` Extensions, and `PostscriptMetadata`
- [x] Validated round-trip against official `vx inspect` and Python `vortex-data` (`vortex.open().to_arrow()`)
- [x] `vortex.zoned` (`zones_0`) per-zone min/max/bounded-min/bounded-max/null-count statistics emission (`DEFAULT_ZONE_LEN = 8192`, configurable via `VortexWriter.with_zone_len`), validated against both `blood-vortex` pruning and official Rust `vortex-data` pushdown
- [ ] FSST / ALP writer encoders

### WebAssembly & TypeScript sans-I/O Range API (`src/main.blood`, `js/blood-vortex.ts`)
- [x] Exports: `vb_version`, `vb_inspect`, `vb_inspect_tail`, `vb_read_json`, `vb_read_col_i64`, `vb_read_col_i64_valid`, `vb_read_col_f64`, `vb_read_col_dict_str`, `vb_projection_bytes`, `vb_decode_projection`, `vb_plan_col_chunks`, `vb_plan_col_zones`, `vb_decode_zone_map`, `vb_decode_flat_i64_valid`, `vb_decode_flat_bool_valid`, `vb_decode_flat_dict_str`, `vb_decode_flat_str_raw`, `vb_decode_dict_codes_u32`
- [x] Sans-I/O `zones_0` predicate pushdown: `planColumnZones`, `readColumnZoneMaps`, `readColumnsZoneMaps` (tail-hit short-circuit + single coalesced Range GET), `pruneRowRanges` (UTF-8 byte-order string bounds, exact 64-bit `BigInt` bounds, NaN/null/`maxUnknown`-safe), and multi-range column readers (`readI64ColumnRanges`, `readBoolColumnRanges`, `readDictStrColumnRanges`)
- [x] Slice-aware flat & dict decoders (`slice_start`, `slice_len`) so reading a small row range from a 20M-row `vortex.constant` or `vortex.dict` segment stays tightly bounded
- [x] `BloodVortexRuntime`: checked WASM allocation lifecycle + bounded output-buffer growth on `-2`
- [x] `openHttpVortexRangeReader`: suffix Range GET (compatible with SigV4 GET-only presigned URLs), strict HTTP 206 + `Content-Range` + `ETag`/`If-Match` pinning, Postscript-guided tail auto-growth, and optional `AbortSignal` forwarding
- [x] `CoalescingRangeReader`: merges nearby byte ranges (default 256 KiB gap, 4 MiB max span) with bounded LRU/FIFO span cache (default 32 MiB)

---

## Building & testing

Requires [Blood](https://blood-lang.org/) (`v0.0.25+`), and `clang` + `wasm-ld` (e.g. `brew install llvm lld` on macOS) for WebAssembly builds.

```sh
# Native unit tests, type check, and linter
blood check
blood lint
blood test

# Build freestanding WebAssembly module + TypeScript wrapper
npm run build
# Outputs: dist/blood-vortex.wasm, dist/blood-vortex.js, dist/blood-vortex.d.ts
```

## TypeScript / Browser usage

```ts
import {
  BloodVortexRuntime,
  CoalescingRangeReader,
  openHttpVortexRangeReader,
} from "blood-vortex";
import wasmUrl from "blood-vortex/wasm?url";

const wasmBytes = await fetch(wasmUrl).then((r) => r.arrayBuffer());
const runtime = await BloodVortexRuntime.instantiate(wasmBytes);

const { reader: rawReader, tail } = await openHttpVortexRangeReader(signedVortexUrl);
const reader = new CoalescingRangeReader(rawReader);

const meta = runtime.inspectTail(tail, reader.byteLength);
const ranges = await runtime.pruneRowRanges(reader, tail, meta, {
  op: "and",
  predicates: [
    { op: "eq", column: "row_kind", value: "request_hour" },
    { op: "gte", column: "bucket_start", value: 1700000000000n },
  ],
});
const chunks = await runtime.readI64ColumnRanges(reader, tail, 0, ranges);
```

## Native Blood usage

Add `blood_vortex` as a pinned git dependency in `package.blood`:

```blood
deps: [
    Dep {
        name: "blood_vortex"
        git: "https://github.com/vegarsti/blood-vortex"
        rev: "<commit-sha-or-tag>"
    }
]
```

## License

Apache-2.0
