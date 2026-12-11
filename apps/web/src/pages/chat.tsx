import { PageHeader } from '../components/app-shell.tsx';
import { ChatPanel } from '../components/chat-panel.tsx';

export function ChatPage() {
  return (
    <div className="mx-auto w-full max-w-[880px]">
      <PageHeader title="Assistant" />
      <ChatPanel className="enter-2 min-h-[60svh] md:h-[calc(100svh-14rem)] md:min-h-0" />
    </div>
  );
}
