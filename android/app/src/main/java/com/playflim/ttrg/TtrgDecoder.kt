package com.playflim.ttrg

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.Inflater
import kotlin.math.abs

object TtrgDecoder {
  private val PNG_SIG = byteArrayOf(
    0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A
  )
  // Guard against malicious/corrupt PNG headers causing OOM (64 MB max inflated frame)
  private const val MAX_INFLATED_BYTES = 64L * 1024L * 1024L

  fun decodeSegmentToTs(bytes: ByteArray): ByteArray {
    // 1. Pure MPEG-TS check
    if (bytes.size >= 376 && bytes[0] == 0x47.toByte() && bytes[188] == 0x47.toByte()) {
      return bytes
    }

    // 2. Validate PNG signature
    if (bytes.size < 8) {
      throw IllegalArgumentException("Segment too small: ${bytes.size} bytes")
    }
    for (i in 0 until 8) {
      if (bytes[i] != PNG_SIG[i]) {
        throw IllegalArgumentException("Invalid PNG/TS segment signature")
      }
    }

    val buf = ByteBuffer.wrap(bytes).order(ByteOrder.BIG_ENDIAN)
    val bytesSizeL = bytes.size.toLong()
    var off = 8
    var width = 0
    var height = 0
    var bitDepth = 8
    var colorType = 2
    var pngEnd = -1
    val idatOut = ByteArrayOutputStream(bytes.size)

    while (off.toLong() + 8L <= bytesSizeL) {
      val len = buf.getInt(off)
      if (len < 0 || off.toLong() + 12L + len.toLong() > bytesSizeL) break
      val t0 = bytes[off + 4].toInt().toChar()
      val t1 = bytes[off + 5].toInt().toChar()
      val t2 = bytes[off + 6].toInt().toChar()
      val t3 = bytes[off + 7].toInt().toChar()

      if (t0 == 'I' && t1 == 'H' && t2 == 'D' && t3 == 'R') {
        if (len < 13) throw IllegalArgumentException("Truncated IHDR chunk")
        width = buf.getInt(off + 8)
        height = buf.getInt(off + 12)
        bitDepth = bytes[off + 16].toInt() and 0xFF
        colorType = bytes[off + 17].toInt() and 0xFF
      } else if (t0 == 'I' && t1 == 'D' && t2 == 'A' && t3 == 'T') {
        idatOut.write(bytes, off + 8, len)
      } else if (t0 == 'I' && t1 == 'E' && t2 == 'N' && t3 == 'D') {
        pngEnd = off + 12 + len
        break
      }
      off += 12 + len
    }

    // Some segments use a 1x1 PNG stub (e.g. bitDepth=1, colorType=3) with raw MPEG-TS appended after IEND.
    if (pngEnd in 8 until bytes.size) {
      val tailLen = bytes.size - pngEnd
      if ((tailLen >= 376 && bytes[pngEnd] == 0x47.toByte() && bytes[pngEnd + 188] == 0x47.toByte()) ||
        (tailLen == 188 && bytes[pngEnd] == 0x47.toByte())
      ) {
        return bytes.copyOfRange(pngEnd, bytes.size)
      }
    }

    if (width <= 0 || height <= 0 || bitDepth != 8 || (colorType != 2 && colorType != 6)) {
      throw IllegalArgumentException(
        "Unsupported PNG: w=$width, h=$height, bitDepth=$bitDepth, colorType=$colorType"
      )
    }

    val bpp = if (colorType == 6) 4 else 3
    val strideL = width.toLong() * bpp.toLong()
    val expectedRawLenL = height.toLong() * (strideL + 1L)
    if (expectedRawLenL <= 0L || expectedRawLenL > MAX_INFLATED_BYTES) {
      throw IllegalArgumentException("PNG dimensions exceed safe limit: ${width}x$height")
    }
    val stride = strideL.toInt()
    val expectedRawLen = expectedRawLenL.toInt()

    // 3. Zlib inflate
    val compressed = idatOut.toByteArray()
    val raw = ByteArray(expectedRawLen)
    val inflater = Inflater()
    try {
      inflater.setInput(compressed)
      var totalRead = 0
      while (totalRead < expectedRawLen && !inflater.finished()) {
        val count = inflater.inflate(raw, totalRead, expectedRawLen - totalRead)
        if (count == 0) {
          if (inflater.needsInput() || inflater.needsDictionary()) break
        }
        totalRead += count
      }
      if (totalRead != expectedRawLen) {
        throw IllegalStateException("Unexpected inflated length: $totalRead != $expectedRawLen")
      }
    } finally {
      inflater.end()
    }

    // 4. Unfilter scanlines (supports all 5 PNG filters 0..4)
    val px = ByteArray(height * stride)
    for (y in 0 until height) {
      val rowStart = y * (stride + 1)
      val f = raw[rowStart].toInt() and 0xFF
      val s = rowStart + 1
      val d = y * stride

      if (f == 0) {
        System.arraycopy(raw, s, px, d, stride)
        continue
      }

      for (x in 0 until stride) {
        val v = raw[s + x].toInt() and 0xFF
        val a = if (x >= bpp) px[d + x - bpp].toInt() and 0xFF else 0
        val u = if (y > 0) px[d - stride + x].toInt() and 0xFF else 0
        val c = if (x >= bpp && y > 0) px[d - stride + x - bpp].toInt() and 0xFF else 0
        val o = when (f) {
          1 -> v + a
          2 -> v + u
          3 -> v + ((a + u) ushr 1)
          4 -> {
            val p = a + u - c
            val pa = abs(p - a)
            val pb = abs(p - u)
            val pc = abs(p - c)
            val pr = if (pa <= pb && pa <= pc) a else if (pb <= pc) u else c
            v + pr
          }
          else -> throw IllegalArgumentException("Unsupported PNG filter: $f")
        }
        px[d + x] = (o and 0xFF).toByte()
      }
    }

    // 5. Verify TTRG header & extract MPEG-TS using Long bounds to avoid Int overflow
    if (px.size < 8 ||
      px[0] != 0x54.toByte() ||
      px[1] != 0x54.toByte() ||
      px[2] != 0x52.toByte() ||
      px[3] != 0x47.toByte()
    ) {
      throw IllegalArgumentException("Missing TTRG header")
    }

    val tsLen = ByteBuffer.wrap(px, 4, 4).order(ByteOrder.BIG_ENDIAN).int
    val tsLenL = tsLen.toLong()
    if (tsLenL <= 0L || tsLenL % 188L != 0L || 8L + tsLenL > px.size.toLong()) {
      throw IllegalArgumentException("Invalid TTRG length: $tsLen (px=${px.size})")
    }

    val ts = px.copyOfRange(8, 8 + tsLen)
    if (ts[0] != 0x47.toByte()) {
      throw IllegalArgumentException("Invalid MPEG-TS sync byte")
    }
    return ts
  }

  fun readFirstPts(ts: ByteArray): Long? {
    var i = 0
    while (i + 188 <= ts.size) {
      if (ts[i] == 0x47.toByte()) {
        val payloadStart = (ts[i + 1].toInt() and 0x40) != 0
        if (payloadStart) {
          val adaptControl = (ts[i + 3].toInt() ushr 4) and 0x03
          var offset = i + 4
          if (adaptControl == 2 || adaptControl == 3) {
            val adaptLen = ts[offset].toInt() and 0xFF
            offset += 1 + adaptLen
          }
          if (offset + 14 <= i + 188) {
            if (ts[offset] == 0x00.toByte() &&
              ts[offset + 1] == 0x00.toByte() &&
              ts[offset + 2] == 0x01.toByte()
            ) {
              val streamId = ts[offset + 3].toInt() and 0xFF
              if ((streamId in 0xC0..0xDF) || (streamId in 0xE0..0xEF)) {
                val ptsDtsFlags = (ts[offset + 7].toInt() ushr 6) and 0x03
                if (ptsDtsFlags >= 2) {
                  val b9 = (ts[offset + 9].toLong() and 0xFFL)
                  val b10 = (ts[offset + 10].toLong() and 0xFFL)
                  val b11 = (ts[offset + 11].toLong() and 0xFFL)
                  val b12 = (ts[offset + 12].toLong() and 0xFFL)
                  val b13 = (ts[offset + 13].toLong() and 0xFFL)

                  val pts =
                    ((b9 and 0x0EL) shl 29) or
                    (b10 shl 22) or
                    ((b11 and 0xFEL) shl 14) or
                    (b12 shl 7) or
                    ((b13 and 0xFEL) ushr 1)
                  return pts
                }
              }
            }
          }
        }
      }
      i += 188
    }
    return null
  }
}
