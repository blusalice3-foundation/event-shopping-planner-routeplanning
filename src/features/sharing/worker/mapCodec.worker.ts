/**
 * Runs the map codec off the main thread (SHR-NFR-012): packing, hashing,
 * expanding and checking a map can take long for a large one.
 */
import {
  handleMapCodecRequest,
  type MapCodecRequest,
} from "./mapCodecProtocol";

self.onmessage = (event: MessageEvent<MapCodecRequest>) => {
  void handleMapCodecRequest(event.data).then((response) => {
    const transfer =
      response.ok && response.kind === "pack"
        ? response.packed.parts.map((part) => part.buffer as ArrayBuffer)
        : [];
    (
      self as unknown as {
        postMessage(message: unknown, transfer: Transferable[]): void;
      }
    ).postMessage(response, transfer);
  });
};
