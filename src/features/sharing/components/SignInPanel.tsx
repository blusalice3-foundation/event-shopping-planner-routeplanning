import React from "react";
import type { SharingSession } from "../hooks/useSharingSession";
import { SIGN_IN_PRIVACY } from "./privacyTexts";
import {
  buttonClass,
  cardClass,
  ErrorNote,
  noteClass,
  primaryButtonClass,
  PrivacyNotice,
  useAsyncAction,
} from "./sharingUi";

/**
 * The login state and the way in and out (SHR-UX-009). The app asks Google
 * for the account's identity only, so there is no name or address to show:
 * the state is "logged in" or "not logged in".
 */
const SignInPanel: React.FC<{ session: SharingSession }> = ({ session }) => {
  const { client } = session;
  const signOut = useAsyncAction();
  return (
    <section aria-label="ログイン" data-testid="sharing-sign-in">
      {client.signInNotice && (
        <div role="alert" className={cardClass}>
          <p>{client.signInNotice}</p>
          <button
            type="button"
            className={buttonClass}
            onClick={session.dismissNotices}
          >
            閉じる
          </button>
        </div>
      )}
      {client.auth.status === "unknown" && client.connection !== "failed" && (
        <p role="status" className={noteClass}>
          ログインの状態を確かめています…
        </p>
      )}
      {client.auth.status === "signed-out" && (
        <>
          <p className={noteClass} data-testid="sharing-auth-state">
            ログインしていません。
          </p>
          <PrivacyNotice text={SIGN_IN_PRIVACY} />
          <button
            type="button"
            className={primaryButtonClass}
            onClick={session.startSignIn}
          >
            Googleでログイン
          </button>
        </>
      )}
      {client.auth.status === "signed-in" && (
        <div className="flex flex-wrap items-center gap-2">
          <p className={noteClass} data-testid="sharing-auth-state">
            ログイン中です（Google
            アカウントの名前とメールアドレスは、このアプリへ渡されないため表示されません）。
          </p>
          <button
            type="button"
            className={buttonClass}
            disabled={signOut.busy}
            onClick={() => signOut.run(() => session.signOut())}
          >
            ログアウト
          </button>
        </div>
      )}
      <ErrorNote message={signOut.error} />
    </section>
  );
};

export default SignInPanel;
