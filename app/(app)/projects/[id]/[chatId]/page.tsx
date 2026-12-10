import { notFound } from "next/navigation";
import { ProjectChat } from "@/components/wired/ProjectPages";
import { UUID } from "@/app/uuid";

export default async function ProjectChatPage({ params }: { params: Promise<{ id: string; chatId: string }> }): Promise<React.JSX.Element> {
  const { id, chatId } = await params;
  if (!UUID.test(chatId)) notFound();
  return <ProjectChat projectId={id} chatId={chatId} />;
}
