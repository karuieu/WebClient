"use client";

import * as React from "react";
import { PRICING_URL } from "@/app/siteUrl";
import { useRouter } from "next/navigation";
import { copyYouIntoProject, getMemorySettings, hasYouFolder } from "@/lib/chat/memory";
import {
  getProject,
  type LibraryListing,
  listProjectFiles,
  type Project,
  type ProjectSettings as Settings,
  updateProject,
} from "@/lib/projects/projects";
import { loadConnectors, type UserConnector } from "@/lib/connectors/userConnectors";
import { listSkills, type Skill } from "@/lib/chat/skills";
import { useSession } from "@/components/SessionProvider";
import { useToast } from "@/components/Toast";
import { host } from "@/components/app/settings/ConnectorParts";
import { workspaceHref } from "@/components/wired/Workspace";
import {
  ProjectSettings,
  type ProjectSettingsTab,
  type YouMode,
} from "@/components/app/project/ProjectSettings";

const NAME_MAX = 120;
const GOAL_MAX = 2000;

type ProjectSettingsHostProps = {
  projectId: string | null;
  tab: ProjectSettingsTab;
  onTab: (t: ProjectSettingsTab) => void;
  onClose: () => void;
  onDelete: (project: Project) => void;
};

export function ProjectSettingsHost({
  projectId,
  tab,
  onTab,
  onClose,
  onDelete,
}: ProjectSettingsHostProps): React.JSX.Element {
  const router = useRouter();
  const { user } = useSession();
  const { showError, showSuccess } = useToast();
  const [project, setProject] = React.useState<Project | null>(null);
  const [listing, setListing] = React.useState<LibraryListing | null>(null);
  const [connectors, setConnectors] = React.useState<UserConnector[]>([]);
  const [skills, setSkills] = React.useState<Skill[]>([]);
  const [youAvailable, setYouAvailable] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [copying, setCopying] = React.useState(false);

  React.useEffect(() => {
    if (!projectId) return;
    let live = true;
    setProject(null);
    setListing(null);
    getProject(projectId)
      .then((project) => {
        if (live) setProject(project);
      })
      .catch(() => {
        if (!live) return;
        showError("Failed to load project settings");
        onClose();
      });
    listProjectFiles(projectId)
      .then((files) => {
        if (live) setListing(files);
      })
      .catch(() => {});
    loadConnectors()
      .then((connectors) => {
        if (live) setConnectors(connectors);
      })
      .catch(() => {});
    listSkills()
      .then((skills) => {
        if (live) setSkills(skills);
      })
      .catch(() => {});
    hasYouFolder().then((available) => {
      if (live) setYouAvailable(available);
    });
    return () => {
      live = false;
    };
  }, [projectId, onClose, showError]);

  // The dialog may show another project by the time a save ends.
  const showSaved = (saved: Project) => setProject((shown) => (shown?.id === saved.id ? saved : shown));

  const saveSettings = async (patch: Partial<Settings>, current = project): Promise<boolean> => {
    if (!current) return false;
    const settings = { ...current.settings, ...patch };
    showSaved({ ...current, settings });
    try {
      showSaved(await updateProject(current.id, { settings }));
      return true;
    } catch {
      showSaved(current);
      showError("Couldn't save project settings");
      return false;
    }
  };

  const saveProject = async (name: string, goal: string) => {
    if (!project) return;
    setSaving(true);
    try {
      showSaved(await updateProject(project.id, { name, goal }));
      showSuccess("Project saved");
    } catch {
      showError("Couldn't save the project");
    } finally {
      setSaving(false);
    }
  };

  const copyYou = async () => {
    if (!project) return;
    setCopying(true);
    try {
      const copy = await copyYouIntoProject(project.id, project.settings);
      // Read again, because other settings may have changed while the files were copied.
      const saved = await saveSettings({ you: "copy", ...copy }, await getProject(project.id));
      if (saved) showSuccess("Copied into the project's memory");
    } catch (error) {
      showError(error instanceof Error ? error.message : "Couldn't copy your memory");
    } finally {
      setCopying(false);
    }
  };

  const toggled = (
    ids: string[],
    id: string,
    on: boolean,
  ) => (on ? [...ids.filter((x) => x !== id), id] : ids.filter((x) => x !== id));
  const openWorkspace = (tab: "connectors" | "skills") => {
    onClose();
    router.push(workspaceHref(tab));
  };
  const shown = project ?? { name: "", goal: "", settings: null };
  const settings = project?.settings;
  const isFree = (user?.tier ?? "free") === "free";

  return (
    <ProjectSettings
      open={!!projectId}
      tab={tab}
      onTab={onTab}
      onClose={onClose}
      project={{ name: shown.name, goal: shown.goal }}
      nameMax={NAME_MAX}
      goalMax={GOAL_MAX}
      saving={saving}
      onSave={saveProject}
      storage={listing &&
        {
          project: {
            used: listing.project.used,
            limit: listing.project.limit,
            files: listing.files.length,
            maxFiles: listing.maxFiles,
          },
          account: listing.account,
        }}
      memory={{
        on: settings?.memory ?? true,
        onToggle: (on) => saveSettings({ memory: on }),
        you: settings?.you ?? "off",
        onYou: (mode: YouMode) => {
          if (mode === "copy" && !settings?.youCopiedAt) void copyYou();
          else void saveSettings({ you: mode });
        },
        copiedAt: settings?.youCopiedAt,
        copying,
        onCopyAgain: () => void copyYou(),
        youAvailable,
        mainMemoryOff: !getMemorySettings().enabled,
      }}
      connectors={{
        locked: isFree,
        items: connectors.map((c) => ({ id: c.id, name: c.name, host: host(c.url), logo: c.catalogId })),
        enabled: settings?.connectorIds ?? [],
        onToggle: (id, on) =>
          void saveSettings({ connectorIds: toggled(settings?.connectorIds ?? [], id, on) }),
        onOpenConnectors: () => openWorkspace("connectors"),
        onUpgrade: () => {
          onClose();
          window.location.assign(PRICING_URL);
        },
      }}
      skills={{
        items: skills.map(({ id, name, description }) => ({ id, name, description })),
        enabled: settings?.skillIds ?? [],
        onToggle: (id, on) => void saveSettings({ skillIds: toggled(settings?.skillIds ?? [], id, on) }),
        onOpenSkills: () => openWorkspace("skills"),
      }}
      onDelete={() => project && onDelete(project)}
    />
  );
}
