import { notFound } from "next/navigation";
import { ProjectNewChat } from "@/components/wired/ProjectPages";

interface ProjectPageProps {
  params: Promise<{ id: string }>;
}

export default async function ProjectPage({ params }: ProjectPageProps): Promise<React.JSX.Element> {
  const { id } = await params;
  if (!id) notFound();
  return <ProjectNewChat projectId={id} />;
}
