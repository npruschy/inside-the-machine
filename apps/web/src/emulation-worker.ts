// Emulation worker: the trace lives here; the UI talks to it only through EmulationClient.
import { EmulationService, type EmuRequest } from "./emulation-service";
import type { EmuReply } from "./emulation-client";

const service = new EmulationService();

onmessage = (ev: MessageEvent<{ id: number; req: EmuRequest }>) => {
  const { id, req } = ev.data;
  let reply: EmuReply;
  try {
    reply = { id, ok: true, value: service.handle(req) };
  } catch (e) {
    reply = { id, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  postMessage(reply);
};
