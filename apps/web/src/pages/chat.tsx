import { PageHeader } from '../components/app-shell.tsx';
import { ChatPanel } from '../components/chat-panel.tsx';

export function ChatPage() {
  return (
    <div className="mx-auto w-full max-w-[880px]">
      <PageHeader title="Assistant" />
      <ChatPanel className="enter-2 h-[calc(100dvh-12.5rem)] min-h-80 md:h-[calc(100dvh-14rem)]" />
    </div>
  );
}
