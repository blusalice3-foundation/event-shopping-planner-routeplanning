import React from "react";
import { describeSharingFailure } from "../domain/serverErrors";
import type { PrivacyText } from "./privacyTexts";

export const buttonClass =
  "min-h-11 rounded-lg bg-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-300 disabled:opacity-50 dark:bg-slate-600 dark:text-slate-200 dark:hover:bg-slate-500";
export const primaryButtonClass =
  "min-h-11 rounded-lg bg-blue-600 px-4 py-2 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-50";
export const dangerButtonClass =
  "min-h-11 rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50";
export const noteClass = "my-2 text-sm text-slate-700 dark:text-slate-200";
export const warningClass =
  "my-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-slate-900";
export const cardClass =
  "my-2 rounded border border-slate-200 px-3 py-2 text-sm dark:border-slate-600";
export const headingClass = "mt-4 text-sm font-bold";
export const inputClass =
  "min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 dark:border-slate-500 dark:bg-slate-700 dark:text-slate-100";

export function PrivacyNotice({ text }: { text: PrivacyText }) {
  return (
    <div className={cardClass} data-testid="sharing-privacy-notice">
      <p className="font-bold">{text.lead}</p>
      <ul className="my-1 list-disc pl-5">
        {text.points.map((point) => (
          <li key={point} className="my-1">
            {point}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className={warningClass}>
      {message}
    </p>
  );
}

/**
 * A question that takes the place of the button that asked it. That button
 * is gone from the page, so the focus would be left on nothing. It goes to
 * the answer that changes nothing ("やめる"): a key held down a moment too
 * long then answers no, and the question is read out as that button's
 * description. The question is also brought into view, since it can open
 * below the edge of a small screen.
 */
export function ConfirmGroup({
  label,
  text,
  note,
  confirmLabel,
  confirmClassName = primaryButtonClass,
  busy,
  onConfirm,
  onCancel,
  className = cardClass,
  other,
}: {
  label: string;
  text: string;
  /** More about what the answer does, below the question; none when empty. */
  note?: string;
  confirmLabel: string;
  confirmClassName?: string;
  busy: boolean;
  onConfirm(): void;
  onCancel(): void;
  className?: string;
  /** One more answer, between the two: another way than the one asked about. */
  other?: { label: string; onClick(): void; testId?: string };
}) {
  const groupRef = React.useRef<HTMLDivElement>(null);
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const textId = React.useId();
  const noteId = React.useId();
  const describedBy = note ? `${textId} ${noteId}` : textId;
  React.useLayoutEffect(() => {
    cancelRef.current?.focus({ preventScroll: true });
    // jsdom has no scrollIntoView.
    groupRef.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <div
      ref={groupRef}
      role="group"
      aria-label={label}
      aria-describedby={describedBy}
      className={className}
    >
      <p id={textId} className="my-1 font-bold">
        {text}
      </p>
      {note ? (
        <p id={noteId} className="my-1" data-testid="sharing-confirm-note">
          {note}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={confirmClassName}
          disabled={busy}
          onClick={onConfirm}
        >
          {confirmLabel}
        </button>
        {other ? (
          <button
            type="button"
            className={primaryButtonClass}
            disabled={busy}
            data-testid={other.testId}
            onClick={other.onClick}
          >
            {other.label}
          </button>
        ) : null}
        <button
          ref={cancelRef}
          type="button"
          className={buttonClass}
          disabled={busy}
          aria-describedby={describedBy}
          onClick={onCancel}
        >
          やめる
        </button>
      </div>
    </div>
  );
}

/**
 * When a question closes, the focus goes back to the button that asked it:
 * the one inside `container` whose `data-confirm-trigger` is the question's
 * name. Only when the focus was left on nothing; a focus the user has moved
 * is not taken away.
 */
export function useReturnFocus(
  open: string | null,
  container: React.RefObject<HTMLElement | null>,
): void {
  const previous = React.useRef<string | null>(null);
  React.useLayoutEffect(() => {
    const was = previous.current;
    previous.current = open;
    if (open !== null || was === null) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    Array.from(
      container.current?.querySelectorAll<HTMLElement>(
        "[data-confirm-trigger]",
      ) ?? [],
    )
      .find((element) => element.dataset.confirmTrigger === was)
      ?.focus();
  }, [container, open]);
}

export interface AsyncAction {
  busy: boolean;
  error: string | null;
  /** Runs one operation at a time and keeps its failure for display. */
  run(work: () => Promise<void>): void;
  clearError(): void;
}

export function useAsyncAction(): AsyncAction {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const run = React.useCallback((work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    work().then(
      () => {
        if (mounted.current) setBusy(false);
      },
      (reason: unknown) => {
        if (!mounted.current) return;
        setBusy(false);
        setError(describeSharingFailure(reason));
      },
    );
  }, []);
  const clearError = React.useCallback(() => setError(null), []);
  return { busy, error, run, clearError };
}

export type Loaded<T> =
  | { status: "loading" }
  | { status: "ready"; value: T }
  | { status: "failed"; error: unknown };

/** Loads a value when `key` changes; `reload` loads it again. */
export function useLoaded<T>(
  load: (() => Promise<T>) | null,
  key: string,
): { state: Loaded<T>; reload(): void } {
  const [state, setState] = React.useState<Loaded<T>>({ status: "loading" });
  const [attempt, setAttempt] = React.useState(0);
  const loadRef = React.useRef(load);
  loadRef.current = load;
  React.useEffect(() => {
    const current = loadRef.current;
    if (!current) return;
    let live = true;
    setState({ status: "loading" });
    current().then(
      (value) => {
        if (live) setState({ status: "ready", value });
      },
      (error: unknown) => {
        if (live) setState({ status: "failed", error });
      },
    );
    return () => {
      live = false;
    };
  }, [key, attempt]);
  const reload = React.useCallback(() => setAttempt((value) => value + 1), []);
  return { state, reload };
}
