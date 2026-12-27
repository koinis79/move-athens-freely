/** Fired on window when chat read/unread state changes, so AdminSidebar can
 *  refresh its "Chats" badge without waiting for its 60 s poll. */
export const CHATS_CHANGED_EVENT = "admin:chats-changed";

export const notifyChatsChanged = () => window.dispatchEvent(new Event(CHATS_CHANGED_EVENT));
