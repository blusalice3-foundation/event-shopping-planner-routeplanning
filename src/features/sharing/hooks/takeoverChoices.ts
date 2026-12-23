/**
 * The two choices of the takeover screen, as kept on this device (design
 * 20.6). The screens read and keep them through here: they do not import
 * `data`.
 */
import { browserTakeoverChoiceStorage } from "../data/takeoverChoiceStorage";
import type { TakeoverMethod } from "../domain/takeoverOrder";
import {
  readTakeoverLater,
  readTakeoverMethod,
  writeTakeoverLater,
  writeTakeoverMethod,
} from "../domain/takeoverPlan";

/** The method chosen last; method A where nothing readable is kept. */
export const keptTakeoverMethod = (): TakeoverMethod =>
  readTakeoverMethod(browserTakeoverChoiceStorage());

/** False when it could not be kept; the screen goes on all the same. */
export const keepTakeoverMethod = (value: TakeoverMethod): boolean =>
  writeTakeoverMethod(value, browserTakeoverChoiceStorage());

/** Whether the later phases come after the others; yes where nothing is kept. */
export const keptTakeoverLater = (): boolean =>
  readTakeoverLater(browserTakeoverChoiceStorage());

/** False when it could not be kept; the screen goes on all the same. */
export const keepTakeoverLater = (value: boolean): boolean =>
  writeTakeoverLater(value, browserTakeoverChoiceStorage());
