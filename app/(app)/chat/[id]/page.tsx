import { notFound } from "next/navigation";
import { ChatScreen } from "@/components/wired/ChatScreen";
import { UUID } from "@/app/uuid";

export default async function ChatDetailPage({ params }: { params: Promise<{ id: string }> }): Promise<React.JSX.Element> {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  return <ChatScreen key={id} chatId={id} />;
}
