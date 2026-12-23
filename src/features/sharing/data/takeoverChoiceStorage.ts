/**
 * The device's store for the two choices of the takeover screen: the method
 * chosen last (RTO-ASM-13) and whether the postponed and the late visits are
 * gone to after the others (SHR-DEC-228). Both are settings of the device,
 * kept in localStorage so that they are there the next time, in any tab.
 *
 * Besides `signInHandoffStorage.ts`, this is the only file of the sharing
 * module that names that store (config/architecture-policy.json,
 * SHR-DEC-233). Only those two choices go through it: no credential, no
 * invite, and nothing of a room.
 */
import type { TakeoverChoiceStorage } from "../domain/takeoverPlan";

/** Null where the browser has no store, or refuses to hand it over. */
export const browserTakeoverChoiceStorage =
  (): TakeoverChoiceStorage | null => {
    try {
      return typeof window === "undefined" ? null : window.localStorage;
    } catch {
      return null;
    }
  };
