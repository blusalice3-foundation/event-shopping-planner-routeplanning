import React from "react";
import type { SharingBridgeState } from "../bridge/sharingBridge";
import type { SharingClientState } from "../hooks/useSharingBridgeState";

export type SharingAccountRowProps = {
  readonly bridge: SharingBridgeState;
  readonly client: SharingClientState;
  /** Opens the sharing panel (the login, with its explanation, is there). */
  readonly onOpen: () => void;
  readonly onSignOut: () => void;
};

const buttonClass =
  "min-h-11 rounded-lg bg-slate-200 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-300 dark:bg-slate-600 dark:text-slate-200 dark:hover:bg-slate-500";

/**
 * The line above the event list: whether the user is logged in for sharing,
 * the events shared from this device, and the way to the sharing panel
 * (SHR-UX-009). It is rendered only while the feature gate is open.
 *
 * Until the part that talks to the server has been loaded the login state
 * is not known, and the line says so instead of guessing.
 */
const SharingAccountRow: React.FC<SharingAccountRowProps> = ({
  bridge,
  client,
  onOpen,
  onSignOut,
}) => {
  if (bridge.status === "off") return null;
  const shared = (bridge.runtime?.links ?? [])
    .filter((link) => link.state === "linked")
    .map((link) => link.eventName);
  const state =
    client.auth.status === "signed-in"
      ? "ログイン中"
      : client.auth.status === "signed-out"
        ? "ログインしていません"
        : client.connection === "loading"
          ? "ログインの状態を確かめています…"
          : "ログインの状態は、共有を開くと確かめます";
  return (
    <div
      className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
      data-testid="sharing-account-row"
    >
      <span className="font-bold">共有</span>
      <span data-testid="sharing-account-row-state">{state}</span>
      {shared.length > 0 && (
        <span data-testid="sharing-account-row-rooms">
          共有中: {shared.join("、")}
        </span>
      )}
      <span className="ml-auto flex flex-wrap gap-2">
        {client.auth.status === "signed-in" && (
          <button type="button" className={buttonClass} onClick={onSignOut}>
            ログアウト
          </button>
        )}
        <button type="button" className={buttonClass} onClick={onOpen}>
          {client.auth.status === "signed-out"
            ? "Googleでログイン"
            : "共有を開く"}
        </button>
      </span>
    </div>
  );
};

export default SharingAccountRow;
