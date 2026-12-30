/** The toolbar popup: whether Handoff is connected. */
import { showStatus } from "./status.ts";

chrome.runtime
  .sendMessage({ type: "status" })
  .then((status) => {
    showStatus(status as { connected: boolean; paired: boolean });
  })
  .catch(() => {
    showStatus({ connected: false, paired: false });
  });
