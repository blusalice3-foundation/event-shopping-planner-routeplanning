import React, { useLayoutEffect, useRef, useSyncExternalStore } from "react";

/**
 * 画面の枠（ヘッダー、フッター）の中に用意した、小さな表示を差し込むための空き。
 * 枠の側は空の要素を置くだけで、何を差し込むかを知らない。差し込む側は、
 * `useStatusSlots` で空きの要素を受け取り、portal で中へ描く。
 */
/**
 * `headerPanel` は、ヘッダーのすぐ下へ開くパネルを差し込む場所。ヘッダーに付いているので、
 * ヘッダーが画面のいちばん上に無い間（上に別の行がある間）も、ヘッダーの下に出る。
 */
export type StatusSlotName = "header" | "headerPanel" | "footer";

export interface StatusSlots {
  readonly header: HTMLElement | null;
  readonly headerPanel: HTMLElement | null;
  /** フッターの空き。別のバーがフッターを覆っている間は null。 */
  readonly footer: HTMLElement | null;
}

const NO_SLOTS: StatusSlots = Object.freeze({
  header: null,
  headerPanel: null,
  footer: null,
});

const elements: Record<StatusSlotName, HTMLElement[]> = {
  header: [],
  headerPanel: [],
  footer: [],
};
let footerCovers = 0;
let snapshot: StatusSlots = NO_SLOTS;
const listeners = new Set<() => void>();

const publish = (): void => {
  const header = elements.header.at(-1) ?? null;
  const headerPanel = elements.headerPanel.at(-1) ?? null;
  const footer = footerCovers > 0 ? null : (elements.footer.at(-1) ?? null);
  if (
    snapshot.header === header &&
    snapshot.headerPanel === headerPanel &&
    snapshot.footer === footer
  )
    return;
  snapshot = { header, headerPanel, footer };
  for (const listener of [...listeners]) listener();
};

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const read = (): StatusSlots => snapshot;

/** いま画面にある空き。空きが現れたり消えたりすると、読んだ側が描き直される。 */
export const useStatusSlots = (): StatusSlots =>
  useSyncExternalStore(subscribe, read, read);

/**
 * 空きを1つ置く。中へ何も差し込まれていない間は、場所を取らない。
 */
export function StatusSlot({
  name,
  className = "",
}: {
  name: StatusSlotName;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    elements[name].push(element);
    publish();
    return () => {
      elements[name] = elements[name].filter((entry) => entry !== element);
      publish();
    };
  }, [name]);
  return (
    <span
      ref={ref}
      data-status-slot={name}
      className={`empty:hidden ${className}`}
    />
  );
}

/** フッターを覆うバーが置く印。出ている間、フッターの空きは使えない。 */
export function StatusSlotFooterCover() {
  useLayoutEffect(() => {
    footerCovers += 1;
    publish();
    return () => {
      footerCovers -= 1;
      publish();
    };
  }, []);
  return null;
}
