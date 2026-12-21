import React from "react";
import {
  buildSharingDiagnostics,
  formatSharingDiagnostics,
} from "../domain/diagnostics";
import { SHARING_PROTOCOL_VERSION } from "../domain/roomDocuments";
import type { SharingSession } from "../hooks/useSharingSession";
import { APP_BUILD_ID } from "../sharingBuildConfig";
import { buttonClass, headingClass, noteClass } from "./sharingUi";

type Shown = {
  readonly text: string;
  /** Null: not copied, and not tried. */
  readonly copied: "done" | "failed" | null;
};

export type SharingDiagnosticsSectionProps = {
  readonly session: SharingSession;
  readonly now?: () => number;
  /** Puts text on the clipboard; rejects where the browser does not allow it. */
  readonly copyText?: (text: string) => Promise<void>;
};

const copyToClipboard = (text: string): Promise<void> =>
  navigator.clipboard
    ? navigator.clipboard.writeText(text)
    : Promise.reject(new Error("clipboard unavailable"));

/**
 * The diagnostics of sharing (SHR-NFR-005): made when the user asks, shown as
 * text, and copied only when the user says so. Nothing is sent anywhere. What
 * the text holds is decided in `domain/diagnostics.ts`.
 */
const SharingDiagnosticsSection: React.FC<SharingDiagnosticsSectionProps> = ({
  session,
  now = Date.now,
  copyText = copyToClipboard,
}) => {
  const [shown, setShown] = React.useState<Shown | null>(null);
  const [busy, setBusy] = React.useState(false);
  const outputRef = React.useRef<HTMLPreElement>(null);
  const { bridge, client, outboxRecords, syncSource } = session;

  const show = (): void => {
    if (busy) return;
    setBusy(true);
    const links = bridge.runtime?.links ?? [];
    void Promise.all(
      links.map(async (link) => {
        // A room whose outbox cannot be read is reported as such.
        const stored = await outboxRecords(link.roomId).catch(() => null);
        return [link.roomId, stored] as const;
      }),
    ).then((entries) => {
      const outboxes = new Map<string, readonly unknown[]>();
      for (const [roomId, stored] of entries)
        if (stored) outboxes.set(roomId, stored);
      setShown({
        text: formatSharingDiagnostics(
          buildSharingDiagnostics({
            now: now(),
            appBuildId: APP_BUILD_ID,
            protocolVersion: SHARING_PROTOCOL_VERSION,
            bridgeStatus: bridge.status,
            database: bridge.runtime?.database ?? null,
            tabRole: bridge.runtime?.lock.role ?? null,
            connection: client.connection,
            authStatus: client.auth.status,
            links,
            // Read when the text is made: the section is not drawn again
            // each time the sync state changes.
            rooms: syncSource.getSyncState().rooms,
            outboxes,
          }),
        ),
        copied: null,
      });
      setBusy(false);
    });
  };

  // The text takes the place of nothing, but it opens below the button; the
  // focus goes to it, so that a keyboard user is at what was asked for.
  const shownText = shown?.text ?? null;
  React.useEffect(() => {
    if (shownText !== null) outputRef.current?.focus({ preventScroll: false });
  }, [shownText]);

  const copy = (): void => {
    if (!shown) return;
    const { text } = shown;
    copyText(text).then(
      () => setShown({ text, copied: "done" }),
      () => setShown({ text, copied: "failed" }),
    );
  };

  return (
    <section data-testid="sharing-diagnostics">
      <h3 className={headingClass}>診断情報</h3>
      <p className={noteClass}>
        共有がうまく動かないときに、状態を確かめるための情報です。版、状態、件数、時刻、エラーの種類だけを表示します。アカウントの情報、ニックネーム、イベントやアイテムの内容、招待のURLは含みません。表示するだけで、どこへも送りません。
      </p>
      {/* Not `disabled` while it is made: a disabled button gives up the
          keyboard focus. A second press is ignored instead. */}
      <button
        type="button"
        className={buttonClass}
        aria-disabled={busy}
        onClick={show}
        data-testid="sharing-diagnostics-show"
      >
        {shown ? "診断情報を作り直す" : "診断情報を表示"}
      </button>
      {shown && (
        <>
          <pre
            ref={outputRef}
            tabIndex={0}
            aria-label="診断情報"
            className="my-2 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded border border-slate-300 bg-slate-50 p-2 text-xs text-slate-900 dark:border-slate-500 dark:bg-slate-900 dark:text-slate-100"
            data-testid="sharing-diagnostics-text"
          >
            {shown.text}
          </pre>
          <button
            type="button"
            className={buttonClass}
            onClick={copy}
            data-testid="sharing-diagnostics-copy"
          >
            診断情報をコピー
          </button>
          <p role="status" className={noteClass}>
            {shown.copied === "done" && "コピーしました。"}
            {shown.copied === "failed" &&
              "コピーできませんでした。上の文字を選んでコピーしてください。"}
          </p>
        </>
      )}
    </section>
  );
};

export default SharingDiagnosticsSection;
