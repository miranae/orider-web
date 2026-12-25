/** .bbw(zlib 로 감싼 배경 파일)의 머리말과 배열을 푼다. */
const MAX_INFLATED_BYTES = 128 * 1024 * 1024;
const MAX_ARRAYS = 256;
const MAX_COLUMNS = 64;
const MAX_VALUES = 32 * 1024 * 1024;

/** 앞에서부터 필요한 만큼만 zlib 로 푼다. */
async function inflate(bytes: ArrayBuffer) {
  const stream = new DecompressionStream("deflate");
  const writer = stream.writable.getWriter();
  // 다 읽기 전에 멈추면 쓰기 쪽이 거절되므로 무시한다.
  void writer.write(new Uint8Array(bytes)).catch(() => {});
  void writer.close().catch(() => {});
  const reader = stream.readable.getReader();
  let data = new Uint8Array(0);
  return {
    async take(length: number) {
      if (length > MAX_INFLATED_BYTES) throw new Error("압축을 푼 크기가 128 MiB를 넘습니다.");
      const chunks = [data];
      let size = data.length;
      while (size < length) {
        const { value, done } = await reader.read().catch(() => {
          throw new Error("zlib 로 풀 수 없는 파일입니다.");
        });
        if (done) throw new Error(".bbw 파일이 잘렸습니다.");
        chunks.push(value);
        size += value.length;
      }
      data = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) {
        data.set(chunk, offset);
        offset += chunk.length;
      }
      return data.subarray(0, length);
    },
    cancel: () => void reader.cancel().catch(() => {}),
  };
}

async function readHeader(source: Awaited<ReturnType<typeof inflate>>) {
  const start = await source.take(8);
  if (new TextDecoder().decode(start.subarray(0, 4)) !== "BBW1") throw new Error("BBW1 매직 값이 없습니다.");
  const payloadStart = 8 + new DataView(start.buffer, start.byteOffset).getUint32(4, true);
  const text = new TextDecoder().decode((await source.take(payloadStart)).subarray(8));
  let header: Record<string, unknown> | null;
  try {
    header = JSON.parse(text);
  } catch {
    throw new Error("배경 머리말을 읽을 수 없습니다.");
  }
  if (header?.format !== 1) throw new Error("지원하지 않는 배경 형식입니다.");
  return { header, payloadStart };
}

export type BackdropColumn = { dtype: string; rows: number; columns: number; /** 머리말에 적힌 차원 수 */ ndim: number; values: Int32Array | Float32Array };

const ELEMENT_BYTES: Record<string, number> = { "|u1": 1, "<u2": 2, "<i2": 2, "<i4": 4, "<f4": 4 };

/** 머리말과 모든 배열을 푼다. 배열은 행 안 바이트 자리별로 저장돼 있어 행 우선 순서로 되돌린다. */
export async function readBackdropArrays(bytes: ArrayBuffer) {
  const source = await inflate(bytes);
  try {
    const { header, payloadStart } = await readHeader(source);
    const entries = header.arrays;
    if (!Array.isArray(entries) || entries.length > MAX_ARRAYS) throw new Error("배경 배열 머리말이 없습니다.");
    let end = payloadStart;
    const layout = entries.map((entry: unknown) => {
      const [name, dtype, shape] = Array.isArray(entry) ? entry as [unknown, unknown, unknown] : [];
      const size = ELEMENT_BYTES[String(dtype)];
      const [rows, columns = 1] = Array.isArray(shape) ? shape as number[] : [];
      if (typeof name !== "string" || !size || !Number.isInteger(rows) || rows! < 0 || !Number.isInteger(columns) || columns < 1 ||
          columns > MAX_COLUMNS || rows! * columns > MAX_VALUES) {
        throw new Error(`배경 배열 머리말이 잘못되었습니다 (${String(name)}).`);
      }
      const start = end;
      end += rows! * columns * size;
      return { name, dtype: String(dtype), size, rows: rows!, columns, ndim: (shape as number[]).length, start };
    });
    const data = await source.take(end);
    const arrays = new Map<string, BackdropColumn>();
    for (const { name, dtype, size, rows, columns, ndim, start } of layout) {
      const values = new Int32Array(rows * columns);
      for (let column = 0; column < columns; column += 1) {
        for (let byte = 0; byte < size; byte += 1) {
          const from = start + (column * size + byte) * rows;
          for (let row = 0; row < rows; row += 1) values[row * columns + column]! |= data[from + row]! << (byte * 8);
        }
      }
      if (dtype === "<i2") for (let i = 0; i < values.length; i += 1) values[i] = values[i]! << 16 >> 16;
      arrays.set(name, { dtype, rows, columns, ndim, values: dtype === "<f4" ? new Float32Array(values.buffer) : values });
    }
    return { header, arrays };
  } finally {
    source.cancel();
  }
}
