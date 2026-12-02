import { notFound } from "next/navigation";
import { ProjectNewChat } from "@/components/wired/ProjectPages";

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }): Promise<React.JSX.Element> {
  const { id } = await params;
  if (!id) notFound();
  return <ProjectNewChat projectId={id} />;
}
