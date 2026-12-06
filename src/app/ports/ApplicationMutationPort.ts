import type { MutationIntent } from "../commands/applicationMutationCoordinator";
import type {
  PersistenceSnapshot,
  ApplicationBackupFile,
} from "./PersistenceCommandPort";
export interface ApplicationMutationPort {
  requestMutation(
    intent: Omit<MutationIntent, "id">,
  ): Promise<PersistenceSnapshot>;
  readExportSnapshot(): Promise<PersistenceSnapshot>;
  /**
   * The same accepted values for the export options. Day maps may be shared
   * with the application state (they are replaced, never written into);
   * everything else is a private copy. Without it, readExportSnapshot is used.
   */
  readExportOptionsSnapshot?(): Promise<PersistenceSnapshot>;
  createBackupFile?(): Promise<ApplicationBackupFile>;
}
