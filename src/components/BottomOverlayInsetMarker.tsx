import React, { useEffect, useId, useRef } from "react";
import {
  clearBottomOverlayInsetAttribute,
  setBottomOverlayInsetAttribute,
} from "../styles/runtimeLayoutAttributes";

// 保存状態の表示（画面の右下）が占める範囲の目安。
const BADGE_ZONE_WIDTH_PX = 260;
const BADGE_ZONE_HEIGHT_PX = 64;

/**
 * シートや下端バーの操作ボタンの行に置く目印。
 * その行が画面の右下に来ている間だけ、行の高さを知らせて、
 * 保存状態の表示を行の上へずらす。画面には何も出さない。
 * sheet を付けると、狭い画面ではその間「保存済み」の表示を隠す
 * （下からのシートでは、ずらした表示が中のボタンに重なるため）。
 */
export const BottomOverlayInsetMarker: React.FC<{ sheet?: boolean }> = ({
  sheet = false,
}) => {
  const markerRef = useRef<HTMLSpanElement>(null);
  const ownerId = useId();

  useEffect(() => {
    const target = markerRef.current?.parentElement;
    if (!target) return;

    const update = () => {
      const rect = target.getBoundingClientRect();
      const coversBadge =
        rect.height > 0 &&
        rect.top < window.innerHeight &&
        rect.bottom > window.innerHeight - BADGE_ZONE_HEIGHT_PX &&
        rect.right > window.innerWidth - BADGE_ZONE_WIDTH_PX;
      setBottomOverlayInsetAttribute(
        ownerId,
        coversBadge ? window.innerHeight - rect.top : 0,
        sheet,
      );
    };

    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(target);
    window.addEventListener("resize", update);
    update();

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
      clearBottomOverlayInsetAttribute(ownerId);
    };
  }, [ownerId, sheet]);

  return <span ref={markerRef} hidden />;
};
