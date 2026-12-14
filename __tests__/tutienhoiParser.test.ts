import { decodeSegmentToTs } from '../src/services/tutienhoiParser';

function makeTsPackets(count: number, fillByte = 0xaa): Uint8Array {
  const out = new Uint8Array(count * 188);
  out.fill(fillByte);
  for (let i = 0; i < count; i++) {
    out[i * 188] = 0x47;
  }
  return out;
}

function makeIndexedPngStub(): Uint8Array {
  // Minimal 1x1 indexed-color PNG (bitDepth=1, colorType=3) ending with IEND
  return new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // PNG signature
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, // IHDR length + type
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, // 1x1
    0x01, 0x03, 0x00, 0x00, 0x00, 0x25, 0xdb, 0x56, 0xca, // bitDepth=1, colorType=3 + CRC
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, // IEND length + type
    0xae, 0x42, 0x60, 0x82, // IEND CRC
  ]);
}

describe('decodeSegmentToTs', () => {
  it('returns pure MPEG-TS bytes unchanged', () => {
    const ts = makeTsPackets(2, 0x11);
    const decoded = decodeSegmentToTs(ts);
    expect(decoded).toEqual(ts);
  });

  it('extracts MPEG-TS appended after 1x1 indexed PNG IEND', () => {
    const png = makeIndexedPngStub();
    const ts = makeTsPackets(3, 0x22);
    const combined = new Uint8Array(png.length + ts.length);
    combined.set(png, 0);
    combined.set(ts, png.length);

    const decoded = decodeSegmentToTs(combined);
    expect(decoded.length).toBe(ts.length);
    expect(decoded[0]).toBe(0x47);
    expect(decoded[188]).toBe(0x47);
    expect(decoded).toEqual(ts);
  });

  it('throws on unsupported PNG without appended MPEG-TS', () => {
    const png = makeIndexedPngStub();
    expect(() => decodeSegmentToTs(png)).toThrow('Unsupported PNG');
  });
});
