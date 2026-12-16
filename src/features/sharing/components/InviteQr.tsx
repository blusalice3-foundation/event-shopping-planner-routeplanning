import React from "react";
import { noteClass, warningClass } from "./sharingUi";

type QrModule = typeof import("../qr/encodeQr");

/**
 * The invite link as a QR code, drawn as SVG from the symbol's modules: no
 * canvas, no `data:` address and no outside service (SHR-DEC-019). The same
 * link is shown as text next to it, so the code is never the only way.
 */
const InviteQr: React.FC<{
  text: string;
  /** For tests: the encoder, instead of the lazily loaded chunk. */
  loadEncoder?: () => Promise<QrModule>;
}> = ({ text, loadEncoder }) => {
  const [drawing, setDrawing] = React.useState<{
    size: number;
    path: string;
  } | null>(null);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    setDrawing(null);
    setFailed(false);
    (loadEncoder ?? (() => import("../qr/encodeQr")))().then(
      (encoder) => {
        if (!live) return;
        const matrix = encoder.encodeQr(text);
        setDrawing({
          size: matrix.length + encoder.QR_QUIET_ZONE * 2,
          path: encoder.qrPath(matrix),
        });
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [loadEncoder, text]);
  if (failed)
    return (
      <p role="alert" className={warningClass}>
        QRコードを表示できませんでした。上のURLを使ってください。
      </p>
    );
  if (!drawing)
    return (
      <p role="status" className={noteClass}>
        QRコードを用意しています…
      </p>
    );
  return (
    <svg
      role="img"
      aria-label="招待のQRコード"
      data-testid="sharing-invite-qr"
      viewBox={`0 0 ${drawing.size} ${drawing.size}`}
      className="mx-auto my-2 h-56 w-56"
      shapeRendering="crispEdges"
    >
      <rect width={drawing.size} height={drawing.size} fill="#ffffff" />
      <path d={drawing.path} fill="#000000" />
    </svg>
  );
};

export default InviteQr;
