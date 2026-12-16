/**
 * The QR symbol of an invite link (SHR-DEC-019). The symbol is computed on
 * the device; the link is never sent to a service that draws codes. This
 * file is loaded only when an invite is shown (a dynamic import), so the
 * encoder is not part of the startup bundle.
 */
import { encode } from "uqr";

/** The symbol's modules by row, without a quiet zone. `true` is dark. */
export function encodeQr(text: string): boolean[][] {
  return encode(text, { ecc: "M", border: 0 }).data;
}

/** The width of the quiet zone the standard asks for, in modules. */
export const QR_QUIET_ZONE = 4;

/** One SVG path that covers every dark module, offset by the quiet zone. */
export function qrPath(matrix: readonly (readonly boolean[])[]): string {
  let path = "";
  matrix.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      if (!row[x]) {
        x += 1;
        continue;
      }
      let run = 1;
      while (row[x + run]) run += 1;
      path += `M${x + QR_QUIET_ZONE} ${y + QR_QUIET_ZONE}h${run}v1h-${run}z`;
      x += run;
    }
  });
  return path;
}
