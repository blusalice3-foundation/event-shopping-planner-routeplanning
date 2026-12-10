import React from "react";

export type SharingStatusProps = {
  /** The shared event that is read-only in this tab. */
  readonly eventName: string;
  /**
   * Another tab changed the event's room link (a rename, a delete) while this
   * tab showed it. Only a reload brings this tab up to date.
   */
  readonly reloadNeeded?: boolean;
};

/**
 * Shown above a shared event in a tab that does not hold the sharing lock.
 * Such a tab neither sends nor receives, so what it shows can be out of date.
 */
const SharingStatus: React.FC<SharingStatusProps> = ({
  eventName,
  reloadNeeded = false,
}) =>
  reloadNeeded ? (
    <p
      role="status"
      data-testid="sharing-reload-notice"
      className="border-b border-amber-300 bg-amber-50 px-3 py-2 text-xs text-slate-900"
    >
      <strong className="font-bold">再読み込みが必要</strong>
      ：別のタブで「{eventName}
      」の共有の結び付けが変わりました（名前の変更、削除など）。
      このタブの表示は古いため、編集できません。このタブを再読み込みしてください。
    </p>
  ) : (
    <p
      role="status"
      data-testid="sharing-read-only-notice"
      className="border-b border-sky-300 bg-sky-50 px-3 py-2 text-xs text-slate-900"
    >
      <strong className="font-bold">別のタブで共有中</strong>
      ：このタブでは「{eventName}
      」を編集できません。表示が古い可能性があります。
      最新の内容は、共有を担当しているタブで確認するか、このタブを再読み込みしてください。
    </p>
  );

export default SharingStatus;
