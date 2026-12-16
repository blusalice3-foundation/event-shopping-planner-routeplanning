import ConsistencyUpgradeGate from "./components/ConsistencyUpgradeGate";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { SpaceNavigatorProvider } from "./features/space-navigation/SpaceNavigatorContext";
import { SpaceNavigatorHost } from "./features/space-navigation/components/SpaceNavigatorHost";
import { installPersistenceReleaseAMetricsBackend } from "./utils/persistenceReleaseAMetricsBackend";
import { appRuntime } from "./app/composition/appRuntime";
import { installRoleUpdateBlockerBridge } from "./pwa/updateBlockerRegistry";
import { captureSharingLaunchFromBrowser } from "./features/sharing/data/sharingLaunch";

import { installRuntimeLayoutCompatibility } from "./styles/runtimeLayoutCompatibility";

// 共有のログインの戻りと招待のURLは、秘密をURLの「#」以降で受け取る。画面を描く前に読み取り、
// アドレスバーと履歴から消す。共有が無効な版では、アドレスを読まず、変えない。
if (import.meta.env.VITE_SHARING_ENABLED === "true")
  captureSharingLaunchFromBrowser();

installRuntimeLayoutCompatibility();
installPersistenceReleaseAMetricsBackend();
installRoleUpdateBlockerBridge();

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <ConsistencyUpgradeGate>
      <SpaceNavigatorProvider
        settingsPersistence={appRuntime.persistenceCommands}
      >
        <App />
        <SpaceNavigatorHost />
      </SpaceNavigatorProvider>
    </ConsistencyUpgradeGate>
  </React.StrictMode>,
);
