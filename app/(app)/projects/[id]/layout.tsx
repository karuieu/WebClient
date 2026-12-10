import { notFound } from "next/navigation";
import { ProjectScreen } from "@/components/wired/ProjectScreen";
import { UUID } from "@/app/uuid";

export default async function ProjectLayout({ params, children }: { params: Promise<{ id: string }>; children: React.ReactNode }): Promise<React.JSX.Element> {
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  // Keep the panel mounted when switching chats within this project.
  return (
    <ProjectScreen key={id} projectId={id}>
      {children}
    </ProjectScreen>
  );
}
