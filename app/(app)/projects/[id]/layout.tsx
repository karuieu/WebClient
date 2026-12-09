import { notFound } from "next/navigation";
import { ProjectScreen } from "@/components/wired/ProjectScreen";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
