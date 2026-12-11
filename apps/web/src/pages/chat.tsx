import { Card, CardContent } from '@harness/ui/components/card';

import { PageHeader } from '../components/app-shell.tsx';
import { ChatPanel } from '../components/chat-panel.tsx';

export function ChatPage() {
  return (
    <>
      <PageHeader
        title="Assistant"
        description="Ask about Cardano protocols, yields and balances. Answers cite how fresh their data is."
      />
      <Card className="h-[calc(100svh-12rem)]">
        <CardContent className="flex h-full min-h-0 flex-col">
          <ChatPanel className="flex-1" />
        </CardContent>
      </Card>
    </>
  );
}
