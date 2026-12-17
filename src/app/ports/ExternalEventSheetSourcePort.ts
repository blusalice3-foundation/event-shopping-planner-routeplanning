/**
 * Lets a feature read where the sheet of an event is, and bring a received
 * one into it (sharing: what another device of a room's host kept, so that
 * this device can go on updating the items from the sheet). Like
 * `ExternalItemChangePort`, such a change takes the queue of every other
 * change and nothing that belongs to a user's operation.
 */
export interface ExternalEventSheetSource {
  spreadsheetUrl: string;
  spreadsheetSheetName: string;
  lastImportDate: string;
}

export interface ExternalEventSheetSourcePort {
  /**
   * The saved state of an event; null when there is no such event. Every
   * value is empty for an event that was not made from a sheet.
   */
  readEventSheetSource(eventName: string): ExternalEventSheetSource | null;
  /**
   * Asks for a change of one event. `compute` is called with the event as it
   * is saved at that moment (it may be called more than once) and returns
   * null when nothing is to be changed. Rejects when the change could not be
   * saved; nothing is shown to the user.
   */
  applyEventSheetSource(
    eventName: string,
    compute: (
      current: ExternalEventSheetSource,
    ) => ExternalEventSheetSource | null,
  ): Promise<void>;
}
