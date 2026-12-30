/**
 * The pairing page Handoff opens (`pair.html#port=…&token=…`): hands the
 * token to the service worker, then drops it from the address bar. Only
 * this extension's own pages can open it; no site can read it.
 */
import { showStatus } from "./status.ts";

const params = new URLSearchParams(location.hash.slice(1));
history.replaceState(null, "", location.pathname);
const port = Number(params.get("port"));
const token = params.get("token") ?? "";

const pair = async () => {
  if (!(port && token)) {
    showStatus(
      { connected: false, paired: false },
      "Open Handoff › Settings › Web browser and click Connect your browser."
    );
    return;
  }
  const answer = (await chrome.runtime.sendMessage({
    type: "pair",
    port,
    token,
  })) as { connected: boolean; failed?: boolean; paired: boolean };
  showStatus(
    answer,
    answer.failed
      ? "Handoff didn't answer. Open Handoff › Settings › Web browser and click Connect your browser again."
      : undefined
  );
};

pair().catch(() => {
  showStatus({ connected: false, paired: false });
});
