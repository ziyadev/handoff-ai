import { useCallback, useMemo } from "react";
import { toSessionSheetData } from "#/components/sessions/session-parts.tsx";
import { useSessionTranscript } from "#/components/thread/use-thread-state.ts";
import { ConversationPanel } from "#/components/workspace/conversation-column.tsx";
import { WorkspaceHeader } from "#/components/workspace/workspace-header.tsx";
import type { SessionSummary } from "#/lib/sessions.ts";
import {
  useSessionActions,
  useSessionAuthors,
  useThreadSessionList,
} from "#/lib/sessions.ts";
import type { ThreadId } from "#/lib/threads.ts";
import { participantIdMapper } from "#/lib/threads.ts";

const SAME_AUTHOR = participantIdMapper(undefined);

interface SessionWorkspaceProps {
  session: SessionSummary;
  threadId: ThreadId | undefined;
}

/**
 * Session Workspace (`/sessions/$sessionId`): header plus the live
 * conversation (transcript and drive composer) centred at a readable width.
 */
export const SessionWorkspace = ({
  session,
  threadId,
}: SessionWorkspaceProps) => {
  const siblings = useThreadSessionList(threadId);
  const { items } = useSessionTranscript(session.id, SAME_AUTHOR);
  const authors = useSessionAuthors(session);

  const nameOf = useCallback(() => session.agent, [session.agent]);
  const actions = useSessionActions(nameOf);
  const { id } = session;
  const onTakeOver = useCallback(() => actions.takeOver(id), [actions, id]);
  const onHandBack = useCallback(() => actions.handBack(id), [actions, id]);
  const onStop = useCallback(() => actions.stop(id), [actions, id]);
  const onSuspend = useCallback(() => actions.suspend(id), [actions, id]);
  const onResume = useCallback(() => actions.resume(id), [actions, id]);
  const onSend = useCallback(
    (text: string) => actions.send(id, text),
    [actions, id]
  );

  const sheetData = useMemo(
    () => toSessionSheetData(session, items, authors),
    [authors, items, session]
  );

  return (
    <div className="flex h-full min-h-0 flex-col max-sm:pb-12">
      <WorkspaceHeader
        onHandBack={onHandBack}
        onResume={onResume}
        onStop={onStop}
        onSuspend={onSuspend}
        onTakeOver={onTakeOver}
        session={session}
        siblings={siblings}
      />
      <div className="mx-auto flex min-h-0 w-full max-w-[820px] flex-1 flex-col">
        <ConversationPanel
          onHandBack={onHandBack}
          onSend={onSend}
          onTakeOver={onTakeOver}
          sheetData={sheetData}
        />
      </div>
    </div>
  );
};
