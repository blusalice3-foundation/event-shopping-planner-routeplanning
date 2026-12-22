/**
 * Works out the order of a takeover off the main thread (design 20.6): the
 * distances of a large map and the exchanges of a long list take a moment,
 * and the screen stays usable meanwhile.
 */
import {
  handleTakeoverOrderRequest,
  type TakeoverOrderRequest,
} from "./takeoverOrderProtocol";

self.onmessage = (event: MessageEvent<TakeoverOrderRequest>) => {
  (self as unknown as { postMessage(message: unknown): void }).postMessage(
    handleTakeoverOrderRequest(event.data),
  );
};
