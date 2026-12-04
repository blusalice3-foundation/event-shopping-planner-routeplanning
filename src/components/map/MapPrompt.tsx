import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";
import { useModalFocusBoundary } from "../../hooks/useModalFocusBoundary";

// マップ関連の画面で、ブラウザ標準の alert / confirm の代わりに使う
// アプリ内の通知と確認ダイアログ。

export type MapPromptConfirmOptions = {
  readonly title: string;
  readonly message?: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly danger?: boolean;
};

export type MapPromptTone = "error" | "success";

type ConfirmRequest = MapPromptConfirmOptions & {
  readonly id: number;
  readonly resolve: (accepted: boolean) => void;
};

type Notice = {
  readonly id: number;
  readonly message: string;
  readonly tone: MapPromptTone;
};

export type MapPrompt = {
  readonly confirm: (options: MapPromptConfirmOptions) => Promise<boolean>;
  readonly notify: (message: string, tone?: MapPromptTone) => void;
  readonly clearNotice: () => void;
  readonly element: ReactNode;
};

const NOTICE_DURATION_MS = 8000;

const stopPropagation = (event: SyntheticEvent) => event.stopPropagation();

function ConfirmDialog({
  request,
  onSettle,
}: {
  readonly request: ConfirmRequest;
  readonly onSettle: (accepted: boolean) => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const messageId = useId();
  useModalFocusBoundary({ isOpen: true, dialogRef });
  useEffect(() => {
    cancelRef.current?.focus({ preventScroll: true });
  }, []);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onSettle(false);
      return;
    }
    if (event.key !== "Tab") return;
    const buttons = Array.from(
      dialogRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [],
    );
    if (buttons.length === 0) return;
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.shiftKey
      ? index <= 0
        ? buttons.length - 1
        : index - 1
      : index === buttons.length - 1
        ? 0
        : index + 1;
    event.preventDefault();
    event.stopPropagation();
    buttons[next].focus();
  };

  return (
    <div
      role="presentation"
      data-testid="map-prompt-confirm-layer"
      className="fixed inset-0 z-[10001] flex items-end justify-center bg-slate-950/60 p-3 sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onSettle(false);
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={request.message ? messageId : undefined}
        onKeyDown={handleKeyDown}
        className="w-full max-w-[420px] rounded-2xl border border-slate-200 bg-white p-4 text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
      >
        <h2 id={titleId} className="text-[17px] font-bold leading-snug">
          {request.title}
        </h2>
        {request.message && (
          <p
            id={messageId}
            className="mt-2 max-h-[40vh] overflow-y-auto whitespace-pre-line break-words text-sm leading-relaxed text-slate-600 dark:text-slate-300"
          >
            {request.message}
          </p>
        )}
        <div className="mt-4 flex gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={() => onSettle(false)}
            className="min-h-11 flex-1 touch-manipulation select-none rounded-[10px] border border-slate-300 bg-white px-3 text-[15px] font-bold text-slate-700 transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {request.cancelLabel ?? "キャンセル"}
          </button>
          <button
            type="button"
            onClick={() => onSettle(true)}
            className={`min-h-11 flex-1 touch-manipulation select-none rounded-[10px] px-3 text-[15px] font-bold text-white transition-colors [-webkit-tap-highlight-color:transparent] ${
              request.danger
                ? "bg-red-600 hover:bg-red-700"
                : "bg-blue-600 hover:bg-blue-700"
            }`}
          >
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function useMapPrompt(): MapPrompt {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const sequence = useRef(0);
  const pending = useRef<ConfirmRequest | null>(null);

  const settle = useCallback((accepted: boolean) => {
    const current = pending.current;
    if (!current) return;
    pending.current = null;
    setRequest(null);
    current.resolve(accepted);
  }, []);

  const confirm = useCallback(
    (options: MapPromptConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        // 確認中に別の確認を重ねた場合、先の確認は取り消しとして扱う。
        pending.current?.resolve(false);
        sequence.current += 1;
        const next = { ...options, id: sequence.current, resolve };
        pending.current = next;
        setNotice(null);
        setRequest(next);
      }),
    [],
  );

  const notify = useCallback(
    (message: string, tone: MapPromptTone = "error") => {
      sequence.current += 1;
      setNotice({ id: sequence.current, message, tone });
    },
    [],
  );
  const clearNotice = useCallback(() => setNotice(null), []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(
      () => setNotice((current) => (current === notice ? null : current)),
      NOTICE_DURATION_MS,
    );
    return () => window.clearTimeout(timer);
  }, [notice]);

  // 画面を閉じたときは、答えを待っている確認を取り消す。
  useEffect(
    () => () => {
      pending.current?.resolve(false);
      pending.current = null;
    },
    [],
  );

  const element = useMemo(() => {
    if (typeof document === "undefined" || (!request && !notice)) return null;
    return createPortal(
      // ポータル内の操作が、呼び出し元の画面（背景を押すと閉じる画面など）へ
      // 伝わらないようにする。
      <div
        className="contents"
        onClick={stopPropagation}
        onMouseDown={stopPropagation}
        onPointerDown={stopPropagation}
        onKeyDown={stopPropagation}
      >
        {notice && (
          <div
            data-testid="map-prompt-notice"
            className="pointer-events-none fixed inset-x-0 top-[calc(env(safe-area-inset-top)+0.75rem)] z-[10002] flex justify-center px-3"
          >
            <div
              key={notice.id}
              role={notice.tone === "error" ? "alert" : "status"}
              className={`pointer-events-auto flex w-full max-w-[460px] items-start gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold shadow-xl ${
                notice.tone === "error"
                  ? "border-red-300 bg-red-50 text-red-900 dark:border-red-700 dark:bg-red-950 dark:text-red-100"
                  : "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-100"
              }`}
            >
              <p className="min-w-0 flex-1 whitespace-pre-line break-words leading-relaxed">
                {notice.message}
              </p>
              <button
                type="button"
                onClick={clearNotice}
                aria-label="通知を閉じる"
                className="-my-1 -mr-1.5 flex h-9 w-9 flex-none touch-manipulation select-none items-center justify-center rounded-full transition-colors [-webkit-tap-highlight-color:transparent] hover:bg-black/10 dark:hover:bg-white/10"
              >
                <svg
                  aria-hidden="true"
                  className="pointer-events-none h-4 w-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  viewBox="0 0 24 24"
                >
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
          </div>
        )}
        {request && (
          <ConfirmDialog key={request.id} request={request} onSettle={settle} />
        )}
      </div>,
      document.body,
    );
  }, [clearNotice, notice, request, settle]);

  return useMemo(
    () => ({ confirm, notify, clearNotice, element }),
    [clearNotice, confirm, element, notify],
  );
}
