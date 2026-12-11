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
