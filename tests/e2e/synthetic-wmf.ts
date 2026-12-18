/**
 * A wholly synthetic 24-bit WMF for the embedded-picture tests.
 *
 * One META_DIBSTRETCHBLT of a top-down 24bpp DIB, 16x16: four quadrants in
 * unmistakable colours (red top-left, green top-right, blue bottom-left, white
 * bottom-right) plus a black marker column at the left edge. Orientation is
 * readable from the picture itself: if the player draws it flipped or transposed
 * the corner colours land in the wrong places.
 *
 * No private artwork, no bytes from any real drawing.
 */

export const SYNTHETIC_WMF_SIZE = 16;

/** BGRA rows, bottom-up, as a WMF DIB expects. */
function dibRows(): Buffer {
  const n = SYNTHETIC_WMF_SIZE;
  const rowBytes = n * 3 + ((4 - ((n * 3) % 4)) % 4); // 4-byte aligned
  const rows: Buffer[] = [];
  // A DIB is bottom-up, so row 0 of the buffer is the BOTTOM line of the picture.
  for (let y = 0; y < n; y++) {
    const pictureY = n - 1 - y; // picture row, top = 0
    const row = Buffer.alloc(rowBytes);
    for (let x = 0; x < n; x++) {
      let r = 0, g = 0, b = 0;
      const top = pictureY < n / 2;
      const left = x < n / 2;
      if (top && left) { r = 255; g = 0; b = 0; }        // red top-left
      else if (top && !left) { r = 0; g = 255; b = 0; }  // green top-right
      else if (!top && left) { r = 0; g = 0; b = 255; }  // blue bottom-left
      else { r = 255; g = 255; b = 255; }                // white bottom-right
      if (x === 0) { r = 0; g = 0; b = 0; }              // black marker on the left edge
      row[x * 3 + 0] = b; // B
      row[x * 3 + 1] = g; // G
      row[x * 3 + 2] = r; // R
    }
    rows.push(row);
  }
  return Buffer.concat(rows);
}

function bitmapInfoHeader(width: number, height: number, rowBytes: number): Buffer {
  const h = Buffer.alloc(40);
  h.writeUInt32LE(40, 0);          // biSize
  h.writeInt32LE(width, 4);        // biWidth
  h.writeInt32LE(height, 8);       // biHeight (positive: bottom-up)
  h.writeUInt16LE(1, 12);          // biPlanes
  h.writeUInt16LE(24, 14);         // biBitCount
  h.writeUInt32LE(0, 16);          // biCompression = BI_RGB
  h.writeUInt32LE(rowBytes * height, 20);
  h.writeInt32LE(2835, 24);
  h.writeInt32LE(2835, 28);
  return h;
}

/** The WMF: placeable-less standard metafile, one DIBSTRETCHBLT record. */
export function syntheticWmf(): Buffer {
  const n = SYNTHETIC_WMF_SIZE;
  const rowBytes = n * 3 + ((4 - ((n * 3) % 4)) % 4);
  const header = bitmapInfoHeader(n, n, rowBytes);
  const pixels = dibRows();
  // META_DIBSTRETCHBLT parameter words: raster op, height src, width src,
  // ysrc, xsrc, height dest, width dest, ydest, xdest, then the DIB.
  // Parameter order a DIBSTRETCHBLT record actually carries: destY, destX,
  // destH, destW, the 32-bit raster operation, then srcHeight, srcWidth, srcY,
  // srcX, and the DIB last.
  const params = Buffer.alloc(8 * 2 + 4);
  params.writeInt16LE(0, 0);           // dest y
  params.writeInt16LE(0, 2);           // dest x
  params.writeInt16LE(n, 4);           // dest height
  params.writeInt16LE(n, 6);           // dest width
  params.writeUInt32LE(0x00cc0020, 8); // SRCCOPY
  params.writeInt16LE(n, 12);          // src height
  params.writeInt16LE(n, 14);          // src width
  params.writeInt16LE(0, 16);          // src y
  params.writeInt16LE(0, 18);          // src x
  const body = Buffer.concat([params, header, pixels]);
  // A record's size counts its own 3-word header (size + function).
  const record = Buffer.alloc(6 + body.length);
  record.writeUInt32LE((6 + body.length) / 2, 0);
  record.writeUInt16LE(0x0b41, 4);          // META_DIBSTRETCHBLT
  body.copy(record, 6);

  // META_EOF: header only, three words.
  const eof = Buffer.alloc(6);
  eof.writeUInt32LE(3, 0);
  eof.writeUInt16LE(0x0000, 4);

  // Standard (non-placeable) WMF header: type 1 = memory metafile, header
  // words 9, version 0x0300, size in words, objects, max record, members.
  const payload = Buffer.concat([record, eof]);
  const hdr = Buffer.alloc(18);
  hdr.writeUInt16LE(1, 0);                          // type: memory
  hdr.writeUInt16LE(9, 2);                          // header words
  hdr.writeUInt16LE(0x0300, 4);                     // version
  hdr.writeUInt32LE((18 + payload.length) / 2, 6);  // size in words
  hdr.writeUInt16LE(0, 10);                         // objects
  hdr.writeUInt32LE((6 + body.length) / 2, 12);     // max record size in words
  hdr.writeUInt16LE(0, 16);                         // members
  return Buffer.concat([hdr, payload]);
}

/** Where each quadrant's colour must land, as [x, y] in picture pixels. */
export const SYNTHETIC_QUADRANTS = {
  topLeft: { x: 6, y: 2, rgb: [255, 0, 0] },
  topRight: { x: 13, y: 2, rgb: [0, 255, 0] },
  bottomLeft: { x: 6, y: 13, rgb: [0, 0, 255] },
  bottomRight: { x: 13, y: 13, rgb: [255, 255, 255] },
  marker: { x: 0, y: 8, rgb: [0, 0, 0] },
} as const;
