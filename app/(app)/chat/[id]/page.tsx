import { notFound } from "next/navigation";
import { ChatScreen } from "@/components/wired/ChatScreen";
import { UUID } from "@/app/uuid";

interface ChatDetailPageProps {
  params: Promise<{ id: string }>;
}

export default async function ChatDetailPage({ params }: ChatDetailPageProps): Promise<React.JSX.Element> {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  return <ChatScreen key={id} chatId={id} />;
}
