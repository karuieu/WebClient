"use client";

import { isPaidTier } from "@/lib/account/plan";
import { useContext, useMemo, useState } from "react";
import { PRICING_URL } from "@/app/siteUrl";
import { useRouter } from "next/navigation";
import { createProject } from "@/lib/projects/projects";
import { projectsChanged } from "@/lib/core/events";
import { useSession } from "@/components/SessionProvider";
import { useToast } from "@/components/Toast";
import { type ProjectCardData, ProjectsView } from "@/components/app/ProjectsView";
import { ProjectFormDialog, ProjectLimitDialog } from "@/components/app/ProjectDialogs";
import { LibraryContext } from "@/components/wired/useLibrary";
import { openProjectOn } from "@/components/wired/ProjectScreen";

export default function ProjectsPage(): React.JSX.Element {
  const router = useRouter();
  const { user } = useSession();
  const { showError } = useToast();
  const { raw, loading, actions } = useContext(LibraryContext);
  const [query, setQuery] = useState("");
  const [dialog, setDialog] = useState<"create" | "limit" | null>(null);
  const [saving, setSaving] = useState(false);

  const cards = useMemo(
    () =>
      [...raw.projects]
        .sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime())
        .map<ProjectCardData>((project) => ({
          id: project.id,
          name: project.name,
          goal: project.goal,
          starred: project.starred,
          updatedAt: project.updated_at,
        })),
    [raw.projects],
  );

  const normalizedQuery = query.trim().toLowerCase();
  const toSidebar = (project: ProjectCardData) => ({ id: project.id, name: project.name });

  return (
    <>
      <ProjectsView
        projects={normalizedQuery
          ? cards.filter((project) => project.name.toLowerCase().includes(normalizedQuery))
          : cards}
        loading={loading}
        query={query}
        onQueryChange={setQuery}
        onNew={() => setDialog(!isPaidTier(user?.tier) && raw.projects.length >= 1 ? "limit" : "create")}
        actions={{
          onStar: (project) => actions?.onToggleStarProject(project.id),
          onEdit: (project) => actions?.onEditProject(toSidebar(project)),
          onDelete: (project) => actions?.onDeleteProject(toSidebar(project)),
        }}
      />
      <ProjectFormDialog
        open={dialog === "create"}
        saving={saving}
        onClose={() => setDialog(null)}
        onSubmit={async (draft) => {
          setSaving(true);
          try {
            const { id } = await createProject(draft.name, draft.goal);
            projectsChanged.emit();
            openProjectOn(id, "library");
            setDialog(null);
            router.push(`/projects/${id}`);
          } catch (error) {
            showError(error instanceof Error ? error.message : "Failed to create project");
          } finally {
            setSaving(false);
          }
        }}
      />
      <ProjectLimitDialog
        open={dialog === "limit"}
        onClose={() => setDialog(null)}
        onUpgrade={() => window.location.assign(PRICING_URL)}
      />
    </>
  );
}
