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

export class BloodVortexRuntime {
  readonly exports: BloodVortexExports;
  private readonly decoder = new TextDecoder("utf-8");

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

  inspectTail(tail: Uint8Array, fileLength: number): VortexTailMetadata {
    return this.withAlloc(tail.length, 16, (tailPtr) => {
      new Uint8Array(this.exports.memory.buffer, tailPtr, tail.length).set(tail);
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
      this.exports.blood_free(ptr, allocLen);
    }
  }

  private async withAllocAsync<T>(
    byteLen: number,
    align: number,
    fn: (ptr: number) => Promise<T>,
  ): Promise<T> {
    if (!Number.isSafeInteger(byteLen) || byteLen < 0) {
      throw new RangeError(`Invalid WASM allocation size: ${byteLen}`);
    }
    const allocLen = Math.max(byteLen, 1);
    const ptr = this.exports.blood_alloc(allocLen, align) >>> 0;
    if (!ptr) {
      throw new Error(`blood-vortex WASM allocation failed (${allocLen} bytes)`);
    }
    try {
      return await fn(ptr);
    } finally {
      this.exports.blood_free(ptr, allocLen);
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

  planColumnChunks(
    tail: Uint8Array,
    fileLength: number,
    colIdx: number,
    rowStart: number,
    rowEnd: number,
  ): VortexChunkPlanItem[] {
    if (
      !Number.isSafeInteger(rowStart) ||
      !Number.isSafeInteger(rowEnd) ||
      rowStart < 0 ||
      rowStart > rowEnd
    ) {
      throw new RangeError(`Invalid row range [${rowStart}, ${rowEnd})`);
    }
    if (rowStart === rowEnd) return [];

    return this.withAlloc(tail.length, 16, (tailPtr) => {
      new Uint8Array(this.exports.memory.buffer, tailPtr, tail.length).set(tail);
      let cap = INITIAL_PLAN_CAP;
      for (let attempt = 0; attempt < MAX_GROWTH_ATTEMPTS; attempt++) {
        const res = this.withAlloc(cap, 16, (planPtr) => {
          const n = this.exports.vb_plan_col_chunks(
            tailPtr,
            tail.length,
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
    });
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

  async readI64ColumnRange(
    reader: RangeReader,
    tail: Uint8Array,
    colIdx: number,
    rowStart: number,
    rowEnd: number,
  ): Promise<VortexI64Chunk[]> {
    const plan = this.planColumnChunks(tail, reader.byteLength, colIdx, rowStart, rowEnd);
    return this.withAllocAsync(tail.length, 16, async (tailPtr) => {
      new Uint8Array(this.exports.memory.buffer, tailPtr, tail.length).set(tail);
      const chunks: VortexI64Chunk[] = [];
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
            tail.length,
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
          // Decode full dictionary values preserving exact positional indexing
          const dictValues: bigint[] = [];
          const dictValid: number[] = [];
          for (const vItem of item.values) {
            assertSafeRange(vItem.offset, vItem.len, reader.byteLength);
            const vSeg = await reader.readRange(vItem.offset, vItem.len);
            const decoded = this.decodeFlatI64(
              tailPtr,
              tail.length,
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
          for (const cItem of item.codes) {
            assertSafeRange(cItem.offset, cItem.len, reader.byteLength);
            const cSeg = await reader.readRange(cItem.offset, cItem.len);
            const codes = this.decodeDictCodes(
              tailPtr,
              tail.length,
              reader.byteLength,
              item.codesPtype,
              cSeg,
              cItem.rows,
            );
            const values = new BigInt64Array(codes.length);
            const valid = new Uint8Array(codes.length);
            for (let i = 0; i < codes.length; i++) {
              const code = codes[i];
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
            chunks.push({ rowOffset: cItem.rowOffset, rows: codes.length, values, valid });
          }
        } else {
          throw new Error(`Unsupported chunk plan kind in readI64ColumnRange`);
        }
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

  async readBoolColumnRange(
    reader: RangeReader,
    tail: Uint8Array,
    colIdx: number,
    rowStart: number,
    rowEnd: number,
  ): Promise<VortexBoolChunk[]> {
    const plan = this.planColumnChunks(tail, reader.byteLength, colIdx, rowStart, rowEnd);
    return this.withAllocAsync(tail.length, 16, async (tailPtr) => {
      new Uint8Array(this.exports.memory.buffer, tailPtr, tail.length).set(tail);
      const chunks: VortexBoolChunk[] = [];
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
            tail.length,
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
          const dictValues: number[] = [];
          const dictValid: number[] = [];
          for (const vItem of item.values) {
            assertSafeRange(vItem.offset, vItem.len, reader.byteLength);
            const vSeg = await reader.readRange(vItem.offset, vItem.len);
            const decoded = this.decodeFlatBool(
              tailPtr,
              tail.length,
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
          for (const cItem of item.codes) {
            assertSafeRange(cItem.offset, cItem.len, reader.byteLength);
            const cSeg = await reader.readRange(cItem.offset, cItem.len);
            const codes = this.decodeDictCodes(
              tailPtr,
              tail.length,
              reader.byteLength,
              item.codesPtype,
              cSeg,
              cItem.rows,
            );
            const values = new Uint8Array(codes.length);
            const valid = new Uint8Array(codes.length);
            for (let i = 0; i < codes.length; i++) {
              const code = codes[i];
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
            chunks.push({ rowOffset: cItem.rowOffset, rows: codes.length, values, valid });
          }
        } else {
          throw new Error("Unsupported chunk plan kind in readBoolColumnRange");
        }
      }
      return chunks;
    });
  }

  async streamDictStrColumnRange(
    reader: RangeReader,
    tail: Uint8Array,
    colIdx: number,
    rowStart: number,
    rowEnd: number,
    onChunk: (chunk: VortexDictStrChunk) => void,
  ): Promise<void> {
    const plan = this.planColumnChunks(tail, reader.byteLength, colIdx, rowStart, rowEnd);
    await this.withAllocAsync(tail.length, 16, async (tailPtr) => {
      new Uint8Array(this.exports.memory.buffer, tailPtr, tail.length).set(tail);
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
            tail.length,
            reader.byteLength,
            colIdx,
            seg,
            item.rows,
            sliceStart,
            sliceLen,
          );
          onChunk({ rowOffset: item.rowOffset + sliceStart, rows: sliceLen, ...decoded });
        } else if (item.kind === "dict") {
          const dict: (string | null)[] = [];
          for (const vItem of item.values) {
            assertSafeRange(vItem.offset, vItem.len, reader.byteLength);
            const vSeg = await reader.readRange(vItem.offset, vItem.len);
            const part = this.decodeFlatStrRaw(
              tailPtr,
              tail.length,
              reader.byteLength,
              colIdx,
              vSeg,
              vItem.rows,
            );
            for (const s of part) dict.push(s);
          }
          for (const cItem of item.codes) {
            assertSafeRange(cItem.offset, cItem.len, reader.byteLength);
            const cSeg = await reader.readRange(cItem.offset, cItem.len);
            const codes = this.decodeDictCodes(
              tailPtr,
              tail.length,
              reader.byteLength,
              item.codesPtype,
              cSeg,
              cItem.rows,
            );
            onChunk({ rowOffset: cItem.rowOffset, rows: codes.length, codes, dict });
          }
        } else {
          throw new Error(`Unsupported chunk plan kind in streamDictStrColumnRange`);
        }
      }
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

/**
 * ETag-pinned HTTP Range reader for presigned R2 `.vortex` GET capability URLs.
 *
 * Uses a single suffix Range GET (never HEAD, which SigV4 GET signatures and R2
 * CORS reject) to fetch the file tail, total length, and ETag, and requires HTTP
 * 206 + matching Content-Range + ETag on all reads.
 */
export async function openHttpVortexRangeReader(
  url: string,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  tailBytesHint = 600 * 1024,
): Promise<{ reader: RangeReader; tail: Uint8Array; etag: string }> {
  if (!Number.isSafeInteger(tailBytesHint) || tailBytesHint < 12) {
    throw new RangeError(`Invalid tailBytesHint: ${tailBytesHint}`);
  }
  const initial = await fetchImpl(url, {
    method: "GET",
    headers: { Range: `bytes=-${tailBytesHint}` },
  });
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
  const tail = new Uint8Array(await initial.arrayBuffer());
  if (tail.byteLength !== end - start + 1) {
    throw new Error(
      `Vortex tail length mismatch: expected ${end - start + 1}, got ${tail.byteLength}`,
    );
  }

  const reader: RangeReader = {
    byteLength,
    async readRange(offset: number, length: number): Promise<Uint8Array> {
      assertSafeRange(offset, length, byteLength);
      const wantEnd = offset + length - 1;
      const res = await fetchImpl(url, {
        method: "GET",
        headers: {
          Range: `bytes=${offset}-${wantEnd}`,
          "If-Match": etag,
        },
      });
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
      if (body.byteLength !== length) {
        throw new Error(
          `Vortex Range body length mismatch: expected ${length}, got ${body.byteLength}`,
        );
      }
      return body;
    },
  };

  return { reader, tail, etag };
}
