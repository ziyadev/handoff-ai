/** What the pairing page and the popup say about the connection. */
export const showStatus = (
  status: { connected: boolean; paired: boolean },
  hint?: string
): void => {
  const state = document.querySelector<HTMLElement>("#state");
  const detail = document.querySelector<HTMLElement>("#detail");
  if (!(state && detail)) {
    return;
  }
  state.dataset.ok = String(status.connected);
  if (status.connected) {
    state.textContent = "Connected to Handoff";
    detail.textContent =
      "Your agents use this browser now. Each task's tabs open in their own tab group; Handoff asks you first before paying, posting or sending.";
    return;
  }
  state.textContent = status.paired
    ? "Handoff isn't running"
    : "Not connected to Handoff";
  detail.textContent =
    hint ??
    (status.paired
      ? "Open the Handoff app; this connects again by itself."
      : "Open Handoff › Settings › Web browser and click Connect your browser.");
};
