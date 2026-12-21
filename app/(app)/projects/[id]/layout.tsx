import { notFound } from "next/navigation";
import { ProjectScreen } from "@/components/wired/ProjectScreen";
import { UUID } from "@/app/uuid";

interface ProjectLayoutProps {
  params: Promise<{ id: string }>;
  children: React.ReactNode;
}

export default async function ProjectLayout({
  params,
  children,
}: ProjectLayoutProps): Promise<React.JSX.Element> {
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  return (
    <ProjectScreen key={id} projectId={id}>
      {children}
    </ProjectScreen>
  );
}
