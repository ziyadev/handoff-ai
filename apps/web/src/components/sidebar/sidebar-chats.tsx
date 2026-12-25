import { ChatList } from "#/components/chat/chat-list.tsx";
import { SidebarGroup } from "#/components/ui/sidebar.tsx";

/**
 * The sidebar's Chats section (New chat and the recent conversations with
 * the orchestrator, by day), right under the primary rows. Hidden when the
 * sidebar is collapsed to icons.
 */
export const SidebarChats = () => (
  <SidebarGroup className="py-0 group-data-[collapsible=icon]:hidden">
    <ChatList />
  </SidebarGroup>
);
