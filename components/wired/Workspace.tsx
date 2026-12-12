"use client";

import { isPaidTier } from "@/lib/account/plan";
import * as React from "react";
import { PRICING_URL } from "@/app/siteUrl";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "@/components/SessionProvider";
import { useToast } from "@/components/Toast";
import { apiJSON, deletionErrorText } from "@/lib/core/api";
import {
  CUSTOM_INSTRUCTIONS_MAX_CHARS,
  getCustomInstructionsDoc,
  saveCustomInstructions,
  type UserCustomInstructions,
} from "@/lib/chat/customInstructions";
import {
  createMemoryCategory,
  createMemoryFile,
  deleteMemoryCategory,
  deleteMemoryFile,
  getMemorySettings,
  getMemoryTree,
  needsMemoryLayoutUpdate,
  renameMemoryCategory,
  setMemorySettings,
  updateMemoryFile,
  updateMemoryLayout,
  type MemoryCategory,
  type MemorySettings as MemoryPrefsState,
} from "@/lib/chat/memory";
import { addConnector, connectCatalogConnector, loadConnectors, removeConnector, updateConnector, type UserConnector } from "@/lib/connectors/userConnectors";
import { CONNECTOR_CATALOG, defaultRoute } from "@/lib/connectors/connectors";
import { openSignInWindow } from "@/lib/connectors/mcpOAuth";
import { getToolApprovalMode, setToolApprovalMode, type ToolApprovalMode } from "@/lib/connectors/toolApproval";
import {
  createSkill,
  deleteSkill,
  listKaruiSkills,
  listSkills,
  setKaruiSkillInstalled,
  setSkillEnabled,
  SKILL_COUNT_LIMIT,
  SKILL_LIMITS,
  updateSkill,
  type KaruiSkillState,
  type Skill,
} from "@/lib/chat/skills";
import { offerDraft } from "@/lib/ui/draftRescue";
import { WORKSPACE_TABS, WorkspaceView, type WorkspaceTab } from "@/components/app/WorkspaceView";
import { MemoryFiles } from "@/components/app/settings/Memory";
import { ConnectError, ConnectorsSettings, type ConnectorItem } from "@/components/app/settings/Connectors";
import { SkillsSettings } from "@/components/app/settings/Skills";
import { InstructionsSettings } from "@/components/app/settings/Instructions";

export const WORKSPACE_NAME = "Workspace";
export const WORKSPACE_PATH = "/workspace";

export function workspaceHref(tab: WorkspaceTab): string {
  return `${WORKSPACE_PATH}?tab=${tab}`;
}

function isWorkspaceTab(value: string | null): value is WorkspaceTab {
  return WORKSPACE_TABS.some((t) => t.id === value);
}

// Both start a chat with the request already typed, so "Save when I ask" and the skill writer take it from there.
const CREATE_SKILL_STARTER = "Help me write a skill:";
const REMEMBER_STARTER = "Remember that ";

function startChat(router: ReturnType<typeof useRouter>, draft: string): void {
  offerDraft(draft);
  router.push("/new");
}

function InstructionsSection() {
  const { showSuccess, showError } = useToast();
  const [doc, setDoc] = React.useState<UserCustomInstructions | null>(null);
  const [loadError, setLoadError] = React.useState<string>();
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    getCustomInstructionsDoc()
      .then(setDoc)
      .catch((error: unknown) => setLoadError(error instanceof Error ? error.message : "Couldn't load your instructions."));
  }, []);

  return (
    <InstructionsSettings
      instructions={doc?.content ?? null}
      loadError={loadError}
      max={CUSTOM_INSTRUCTIONS_MAX_CHARS}
      saving={saving}
      onSave={async (text) => {
        if (!doc) return;
        setSaving(true);
        try {
          setDoc(await saveCustomInstructions(text, doc.updatedAt));
          showSuccess("Instructions saved");
        } catch (error) {
          showError(error instanceof Error ? error.message : "Failed to save instructions");
        } finally {
          setSaving(false);
        }
      }}
    />
  );
}

function SkillsSection({ onCreateWithKarui }: { onCreateWithKarui: () => void }) {
  const { user } = useSession();
  const { showSuccess, showError } = useToast();
  const [skills, setSkills] = React.useState<Skill[] | null>(null);
  const [karuiSkills, setKaruiSkills] = React.useState<KaruiSkillState[] | null>(null);

  React.useEffect(() => {
    listSkills()
      .then(setSkills)
      .catch(() => {
        setSkills([]);
        showError("Failed to load skills");
      });
    listKaruiSkills()
      .then(setKaruiSkills)
      .catch(() => {
        setKaruiSkills([]);
        showError("Failed to load Karui's skills");
      });
  }, [showError]);

  const put = (skill: Skill) =>
    setSkills((all) => [...(all ?? []).filter((s) => s.id !== skill.id), skill].sort((a, b) => a.name.localeCompare(b.name)));

  return (
    <SkillsSettings
      skills={skills}
      karuiSkills={karuiSkills}
      limits={{ ...SKILL_LIMITS, skills: SKILL_COUNT_LIMIT[isPaidTier(user?.tier) ? "pro" : "free"] }}
      onCreate={async (fields) => {
        try {
          put(await createSkill(fields));
          showSuccess("Skill saved");
        } catch (error) {
          showError(error instanceof Error ? error.message : "Failed to save skill");
        }
      }}
      onUpdate={async (id, fields) => {
        try {
          put(await updateSkill(id, fields, skills?.find((s) => s.id === id)?.updatedAt));
          showSuccess("Skill saved");
        } catch (error) {
          showError(error instanceof Error ? error.message : "Failed to save skill");
        }
      }}
      onToggle={async (id, enabled) => {
        try {
          put(await setSkillEnabled(id, enabled));
        } catch {
          showError("Failed to update skill");
        }
      }}
      onDelete={async (id) => {
        try {
          await deleteSkill(id);
          setSkills((all) => (all ?? []).filter((s) => s.id !== id));
        } catch (error) {
          showError(deletionErrorText(error, "Failed to delete skill"));
        }
      }}
      onInstall={async (id, installed) => {
        try {
          await setKaruiSkillInstalled(id, installed);
          setKaruiSkills((all) => (all ?? []).map((s) => (s.id === id ? { ...s, installed } : s)));
          showSuccess(installed ? "Skill added" : "Skill removed");
        } catch (error) {
          showError(error instanceof Error ? error.message : "Failed to update skill");
        }
      }}
      onCreateWithKarui={onCreateWithKarui}
    />
  );
}

function abilitiesOf(c: UserConnector): ConnectorItem["abilities"] {
  return c.tools.map((t) => ({ label: t.title || t.name, changes: !t.readOnly }));
}

// Catalog entries keep their catalog id, so the tile finds the logo; connectors added by address keep their own.
function connectorItems(connectors: UserConnector[], clientIds: Record<string, string>): ConnectorItem[] {
  const catalog = CONNECTOR_CATALOG.map((info): ConnectorItem => {
    const mine = connectors.find((c) => c.catalogId === info.id);
    return {
      ...info,
      url: mine?.url ?? info.url,
      status: !mine ? "available" : mine.signedOut ? "expired" : "connected",
      route: mine?.route ?? defaultRoute(info),
      abilities: mine && info.api !== "docs" ? abilitiesOf(mine) : info.abilities,
      ready: !info.app || !!clientIds[info.app],
    };
  });
  const own = connectors
    .filter((c) => !c.catalogId)
    .map((c): ConnectorItem => ({
      id: c.id,
      name: c.name,
      description: "",
      url: c.url,
      browser: true,
      abilities: abilitiesOf(c),
      status: "connected",
      route: c.route,
      custom: true,
    }));
  return [...catalog, ...own];
}

function ConnectorsSection({ onUpgrade }: { onUpgrade: () => void }) {
  const { user } = useSession();
  const { showError } = useToast();
  const [connectors, setConnectors] = React.useState<UserConnector[] | null>(null);
  const [clientIds, setClientIds] = React.useState<Record<string, string>>({});
  const [approval, setApproval] = React.useState<ToolApprovalMode>(() => getToolApprovalMode());
  const locked = !isPaidTier(user?.tier);

  React.useEffect(() => {
    loadConnectors()
      .then(setConnectors)
      .catch(() => setConnectors([]));
  }, []);

  React.useEffect(() => {
    if (locked) return;
    apiJSON<{ client_ids: Record<string, string> }>("/api/connectors/apps")
      .then((apps) => setClientIds(apps.client_ids))
      .catch(() => {});
  }, [locked]);

  if (!locked && connectors === null) return null;
  const list = connectors ?? [];
  const find = (id: string) => list.find((c) => c.id === id || c.catalogId === id);

  return (
    <ConnectorsSettings
      locked={locked}
      onUpgrade={onUpgrade}
      connectors={connectorItems(list, clientIds)}
      approval={{
        mode: approval,
        onChange: (mode) => {
          setToolApprovalMode(mode);
          setApproval(mode);
        },
      }}
      onAdd={async (c) => {
        await addConnector(c);
        setConnectors(await loadConnectors());
      }}
      onConnect={async (id, route, signal, setup) => {
        const info = CONNECTOR_CATALOG.find((c) => c.id === id);
        if (!info) return;
        const needsPopup = !info.setup || "oauth" in info.setup;
        const popup = needsPopup ? openSignInWindow() : undefined;
        try {
          if (needsPopup && !popup) throw new Error("Your browser blocked the sign-in window. Allow pop-ups for Karui and try again.");
          setConnectors(await connectCatalogConnector({ info, route, signal, setup, popup: popup ?? undefined }));
        } catch (error) {
          throw new ConnectError(error instanceof Error ? error.message : `Couldn't connect ${info.name}.`, info.notice?.href);
        } finally {
          popup?.close();
        }
      }}
      onRoute={(id, route) => {
        const connector = find(id);
        if (!connector) return;
        updateConnector(connector.id, { route })
          .then(setConnectors)
          .catch(() => showError("Couldn't save that change"));
      }}
      onDisconnect={(id) => {
        const connector = find(id);
        if (!connector) return;
        removeConnector(connector.id)
          .then(setConnectors)
          .catch(() => showError("Couldn't remove the connector"));
      }}
    />
  );
}

function MemorySection({ onTalkWithKarui }: { onTalkWithKarui: () => void }) {
  const { showSuccess, showError } = useToast();
  const [prefs, setPrefs] = React.useState<MemoryPrefsState>(() => getMemorySettings());
  const [tree, setTree] = React.useState<MemoryCategory[] | null>(null);
  const [updatingLayout, setUpdatingLayout] = React.useState(false);

  const runLayoutUpdate = async () => {
    setUpdatingLayout(true);
    try {
      await updateMemoryLayout();
      showSuccess("Memory updated");
    } catch (error) {
      showError(error instanceof Error ? error.message : "Couldn't update memory");
    } finally {
      setUpdatingLayout(false);
    }
  };

  React.useEffect(() => {
    getMemoryTree()
      .then(setTree)
      .catch(() => {
        setTree([]);
        showError("Failed to load memory");
      });
    const onUpdated = () => getMemoryTree().then(setTree).catch(() => {});
    window.addEventListener("karui-memory-updated", onUpdated);
    return () => window.removeEventListener("karui-memory-updated", onUpdated);
  }, [showError]);

  const patchFiles = (fn: (c: MemoryCategory) => MemoryCategory) => setTree((t) => (t ?? []).map(fn));

  return (
    <MemoryFiles
      categories={
        tree &&
        tree.map((c) => ({
          id: c.id,
          name: c.name,
          undecryptable: c.undecryptable,
          files: c.files.map((f) => ({ id: f.id, name: f.name, description: f.description, content: f.content, undecryptable: f.undecryptable })),
        }))
      }
      off={!prefs.enabled}
      onTurnOn={() => setPrefs(setMemorySettings({ enabled: true }))}
      onTalkWithKarui={onTalkWithKarui}
      layoutUpdate={updatingLayout || (tree && needsMemoryLayoutUpdate(tree)) ? { running: updatingLayout, onRun: () => void runLayoutUpdate() } : null}
      actions={{
        createCategory: async (name) => {
          try {
            const category = await createMemoryCategory(name.trim());
            setTree((t) => [...(t ?? []), category]);
          } catch {
            showError("Failed to create category");
          }
        },
        renameCategory: async (id, name) => {
          try {
            await renameMemoryCategory(id, name.trim());
            patchFiles((c) => (c.id === id ? { ...c, name: name.trim() } : c));
          } catch {
            showError("Failed to rename category");
          }
        },
        deleteCategory: async (id) => {
          try {
            await deleteMemoryCategory(id);
            setTree((t) => (t ?? []).filter((c) => c.id !== id));
          } catch (error) {
            showError(deletionErrorText(error, "Failed to delete category"));
          }
        },
        createFile: async (categoryId, name, description) => {
          try {
            const file = await createMemoryFile(categoryId, name.trim(), description.trim(), "");
            patchFiles((c) => (c.id === categoryId ? { ...c, files: [...c.files, file] } : c));
            return file.id;
          } catch {
            showError("Failed to create file");
            return null;
          }
        },
        updateFile: async (id, patch) => {
          try {
            const read = tree?.flatMap((c) => c.files).find((f) => f.id === id)?.updatedAt;
            const updated = await updateMemoryFile(id, patch.name.trim(), patch.description.trim(), patch.content, read);
            patchFiles((c) => ({ ...c, files: c.files.map((f) => (f.id === id ? updated : f)) }));
            showSuccess("File saved");
          } catch (error) {
            showError(error instanceof Error ? error.message : "Failed to save file");
          }
        },
        deleteFile: async (id) => {
          try {
            await deleteMemoryFile(id);
            patchFiles((c) => ({ ...c, files: c.files.filter((f) => f.id !== id) }));
          } catch (error) {
            showError(deletionErrorText(error, "Failed to delete file"));
          }
        },
      }}
    />
  );
}

export function WorkspacePage(): React.JSX.Element {
  const router = useRouter();
  const params = useSearchParams();
  const requested = params.get("tab");
  const tab: WorkspaceTab = isWorkspaceTab(requested) ? requested : "skills";

  return (
    <WorkspaceView
      title={WORKSPACE_NAME}
      tab={tab}
      onTab={(t) => router.replace(workspaceHref(t), { scroll: false })}
      sections={{
        skills: <SkillsSection onCreateWithKarui={() => startChat(router, CREATE_SKILL_STARTER)} />,
        connectors: <ConnectorsSection onUpgrade={() => window.location.assign(PRICING_URL)} />,
        memory: <MemorySection onTalkWithKarui={() => startChat(router, REMEMBER_STARTER)} />,
        instructions: <InstructionsSection />,
      }}
    />
  );
}
