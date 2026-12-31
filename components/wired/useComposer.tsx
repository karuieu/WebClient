"use client";

import * as React from "react";
import { PRICING_URL } from "@/app/siteUrl";
import { getProviderSettings } from "@/lib/models/providers";
import { isModelType, MODEL_CATALOG, type ModelType } from "@/lib/models/catalog";
import {
  clampReasoningEffort,
  getReasoningEffort,
  getReasoningLevelsForModel,
  REASONING_EFFORT_LABELS,
  type ReasoningEffort,
  setReasoningEffort,
} from "@/lib/models/reasoning";
import { prewarmProvider } from "@/lib/chat/inference";
import { getMemorySettings } from "@/lib/chat/memory";
import {
  type ChatFile,
  type ChatImage,
  IMAGES_UNSUPPORTED_NOTE,
  MAX_IMAGES_PER_MESSAGE,
  MAX_TEXT_FILES_PER_MESSAGE,
  modelSupportsImages,
} from "@/lib/messages/vision";
import {
  fileAccept,
  isRead,
  pastedTextFile,
  useFileDrop,
  useImageAttachments,
  useTextFileAttachments,
} from "@/lib/ui/attachments";
import { isPaidTier } from "@/lib/account/plan";
import { useSession } from "@/components/SessionProvider";
import { useToast } from "@/components/Toast";
import type { Composer, ComposerAttachment } from "@/components/app/Composer";
import type { ModelOption } from "@/components/app/ModelPicker";
import type { ComposerSkills, SelectedSkill, SkillCatalog } from "@/components/app/ComposerCommands";
import { getSkillsForChat } from "@/lib/chat/skills";
import { projectsChanged, skillsChanged } from "@/lib/core/events";
import { getProject } from "@/lib/projects/projects";
import { skillCommandName, type SkillReference } from "@/lib/messages/skillInvocation";
import { readMentions, writeMentions } from "@/lib/messages/mentions";
import { splitQuote } from "@/lib/messages/quote";
import type { ArtifactReference } from "@/lib/messages/artifactReference";
import { useArtifactMentions } from "@/components/wired/useArtifactMentions";
import { formatBytes, textSize } from "@/lib/ui/formatBytes";
import { python } from "@/lib/code/python";

const PREWARM_INTERVAL_MS = 10_000;

type SkillState = {
  scope: string | null;
  catalog: SkillCatalog;
  selected: SelectedSkill | null;
};

function efforts(id: string) {
  return getReasoningLevelsForModel(id).map((level) => ({ value: level, label: REASONING_EFFORT_LABELS[level] }));
}

function buildModelOptions(): ModelOption[] {
  return Object.entries(MODEL_CATALOG).map(([id, { name, tier, description }]) => ({
    id,
    name,
    tier,
    description,
    efforts: efforts(id),
    ...(tier === "light" ? {} : { pro: true }),
    ...(tier === "more" ? { more: true } : {}),
  }));
}

export function useComposer({
  onSubmit,
  fixedModel,
  skillsEnabled = false,
  artifactsEnabled = skillsEnabled,
  projectId,
}: {
  onSubmit: () => void;
  fixedModel?: boolean;
  skillsEnabled?: boolean;
  artifactsEnabled?: boolean;
  projectId?: string | null;
}): {
  props: React.ComponentProps<typeof Composer>;
  text: string;
  message: string;
  skill: Required<SkillReference> | undefined;
  artifacts: Required<ArtifactReference>[] | undefined;
  setText: (value: string) => void;
  restore: (
    content: string,
    reference?: SkillReference,
    artifacts?: ArtifactReference[],
    images?: ChatImage[],
    files?: ChatFile[],
  ) => void;
  model: ModelType;
  setModel: (id: string) => void;
  webSearch: boolean;
  setWebSearch: React.Dispatch<React.SetStateAction<boolean>>;
  memoryAvailable: boolean;
  syncMemoryAvailable: () => void;
  images: ChatImage[];
  files: ChatFile[];
  busy: boolean;
  isEmpty: boolean;
  reset: () => void;
  drop: ReturnType<typeof useFileDrop>;
} {
  const { showError, showInfo } = useToast();
  const artifactMentions = useArtifactMentions(artifactsEnabled);
  const setArtifacts = artifactMentions.setSelected;
  const [text, setTextValue] = React.useState("");
  const scope = skillsEnabled ? projectId ?? "" : null;
  const [skillState, setSkillState] = React.useState<SkillState>({
    scope: null,
    catalog: { status: "loading" },
    selected: null,
  });
  const [skillVersion, setSkillVersion] = React.useState(0);
  const reloadSkills = React.useCallback(() => setSkillVersion((version) => version + 1), []);
  const activeSkills = skillState.scope === scope ? skillState : null;
  const skillStateRef = React.useRef(activeSkills);
  skillStateRef.current = activeSkills;
  const selectedSkill = activeSkills?.selected ?? null;
  const setText = React.useCallback((value: string) => {
    setTextValue(value);
    setSkillState((state) => ({ ...state, selected: null }));
    setArtifacts([]);
  }, [setArtifacts]);
  const imgs = useImageAttachments(showError, true, showInfo);
  const docs = useTextFileAttachments(showError, showInfo);
  const { setImages } = imgs;
  const { setFiles } = docs;
  const restore = React.useCallback(
    (
      content: string,
      reference?: SkillReference,
      artifacts: ArtifactReference[] = [],
      images: ChatImage[] = [],
      files: ChatFile[] = [],
    ) => {
      const catalog = skillStateRef.current?.catalog;
      const skill = reference && catalog?.status === "ready"
        ? catalog.items.find((item) => item.id === reference.id && item.source === reference.source)
        : undefined;
      const base = content.length - splitQuote(content).text.length;
      const read = readMentions(content, [
        {
          at: skill && reference?.at !== undefined ? base + reference.at : -1,
          label: skill ? skillCommandName(skill.name) : "",
        },
        ...artifacts.map(({ at, title }) => ({ at: at === undefined ? -1 : base + at, label: `@${title}` })),
      ]);
      const [skillAt, ...artifactAts] = read.offsets;
      setTextValue(read.text);
      setSkillState((state) => ({
        ...state,
        selected: skill && skillAt !== null ? { skill, at: skillAt } : null,
      }));
      setArtifacts(artifacts.flatMap(({ chatId, path, title, type }, i) => {
        const at = artifactAts[i];
        return at === null ? [] : [{ artifact: { chatId, path, title, type }, at }];
      }));
      setImages(images);
      setFiles(files);
    },
    [setArtifacts, setImages, setFiles],
  );

  React.useEffect(() => {
    if (scope === null) return;
    let cancelled = false;
    setSkillState((state) => ({
      scope,
      catalog: { status: "loading" },
      selected: state.scope === scope ? state.selected : null,
    }));
    const loadCatalog = async () => {
      try {
        const allowed = projectId ? (await getProject(projectId)).settings.skillIds : undefined;
        const items = await getSkillsForChat(allowed, "required");
        if (!cancelled) setSkillState((state) => ({ ...state, scope, catalog: { status: "ready", items } }));
      } catch {
        if (!cancelled) {
          setSkillState((state) => ({
            ...state,
            scope,
            catalog: { status: "error", onRetry: reloadSkills },
          }));
        }
      }
    };
    void loadCatalog();
    return () => {
      cancelled = true;
    };
  }, [scope, projectId, skillVersion, reloadSkills]);

  React.useEffect(() => {
    if (!skillsEnabled) return;
    const stops = [skillsChanged.listen(reloadSkills), projectsChanged.listen(reloadSkills)];
    return () => stops.forEach((stop) => stop());
  }, [skillsEnabled, reloadSkills]);
  const paid = isPaidTier(useSession().user?.tier);
  const [chosenModel, setModel] = React.useState<ModelType>("fast");
  // A chat keeps its model after the plan ends, and Free can no longer send to it.
  const model = paid || MODEL_CATALOG[chosenModel].tier === "light" ? chosenModel : "fast";
  const pickModel = React.useCallback((id: string) => {
    if (isModelType(id)) setModel(id);
  }, []);
  const [effort, setEffort] = React.useState<ReasoningEffort | null>(null);
  const [webSearch, setWebSearch] = React.useState(false);
  const [memoryAvailable, setMemoryAvailable] = React.useState(false);
  const [options, setOptions] = React.useState<ModelOption[]>([]);

  const addAny = React.useCallback(
    (list: FileList | File[]) => {
      imgs.addFiles(list);
      docs.addFiles(list);
    },
    [imgs, docs],
  );
  const drop = useFileDrop(addAny);

  React.useLayoutEffect(() => {
    setEffort(getReasoningEffort());
    setWebSearch(getProviderSettings().autoWebSearch);
    setMemoryAvailable(getMemorySettings().enabled);
    setOptions(buildModelOptions());
  }, []);

  const files = docs.entries.filter(isRead).map((entry): ChatFile => {
    const { name } = entry;
    if ("content" in entry) return { name, content: entry.content };
    return { name, size: entry.size, about: entry.about, data: entry.data };
  });
  const attachments: ComposerAttachment[] = [
    ...imgs.images.map((img, i) => ({
      id: `img-${i}`,
      kind: "image" as const,
      name: img.name,
      src: img.data,
    })),
    ...docs.entries.map((entry): ComposerAttachment => {
      const { id, name } = entry;
      if (!isRead(entry)) {
        const { progress } = entry;
        return { id, kind: "reading", name, progress: progress && progress < 1 ? Math.floor(progress * 100) : undefined };
      }
      return "content" in entry
        ? { id, kind: "file", name, content: entry.content, meta: textSize(entry.content) }
        : { id, kind: "file", name, content: entry.about, meta: formatBytes(entry.size), isDescription: true };
    }),
  ];

  // The gateway replaces a model's host every few minutes, so it is checked again while the user writes, not
  // once they send. Nothing is fetched while the last check still holds.
  const prewarmed = React.useRef({ model: "", at: 0 });
  React.useEffect(() => {
    const { model: last, at } = prewarmed.current;
    if (last === model && Date.now() - at < PREWARM_INTERVAL_MS) return;
    prewarmed.current = { model, at: Date.now() };
    prewarmProvider(model);
  }, [model, text, imgs.images]);

  const busy = imgs.isProcessing || files.length < docs.entries.length;
  const imagesOn = modelSupportsImages(model);
  const activeEffort = clampReasoningEffort(model, effort);
  const selectedSkillMissing = Boolean(
    selectedSkill &&
    activeSkills?.catalog.status === "ready" &&
    !activeSkills.catalog.items.some(
      (item) => item.id === selectedSkill.skill.id && item.source === selectedSkill.skill.source
    ),
  );

  const fileKinds = python() ? "text, PDF or Excel" : "text or PDF";

  const props: React.ComponentProps<typeof Composer> = {
    value: text,
    onChange: setText,
    onSubmit: () => {
      if (busy) return;
      if (imgs.images.length > 0 && !imagesOn) {
        showError(IMAGES_UNSUPPORTED_NOTE);
        return;
      }
      if (imgs.images.length + files.filter((file) => "data" in file).length > MAX_IMAGES_PER_MESSAGE) {
        showError(`You can send up to ${MAX_IMAGES_PER_MESSAGE} images and large tables together. Remove some.`);
        return;
      }
      onSubmit();
    },
    skills: scope === null ? undefined : {
      catalog: activeSkills?.catalog ?? { status: "loading" },
      selected: selectedSkill,
      onSelect: (selected) => setSkillState((state) => ({ ...state, selected })),
      error: selectedSkillMissing
        ? "This skill is no longer available in this chat. Remove it or choose another."
        : undefined,
    } satisfies ComposerSkills,
    artifacts: artifactMentions.props,
    attachments,
    accept: imagesOn ? `image/*,${fileAccept()}` : fileAccept(),
    fileAccept: fileAccept(),
    imagesEnabled: imagesOn,
    attachNote: imagesOn
      ? `Up to ${MAX_IMAGES_PER_MESSAGE} images and ${MAX_TEXT_FILES_PER_MESSAGE} ${fileKinds} files per message`
      : `Up to ${MAX_TEXT_FILES_PER_MESSAGE} ${fileKinds} files per message. This model can't read images.`,
    onAttach: addAny,
    onRemoveAttachment: (id) => {
      if (id.startsWith("img-")) imgs.removeImage(Number(id.slice("img-".length)));
      else docs.removeFile(id);
    },
    onPaste: (event) => {
      const clipboardFiles = Array.from(event.clipboardData?.files ?? []);
      const pasted = clipboardFiles.length === 0 && docs.entries.length < MAX_TEXT_FILES_PER_MESSAGE
        ? pastedTextFile(event.clipboardData.getData("text/plain"))
        : undefined;
      if (clipboardFiles.length || pasted) {
        event.preventDefault();
        addAny(pasted ? [pasted] : clipboardFiles);
      }
    },
    webSearch: { on: webSearch, onToggle: () => setWebSearch((enabled) => !enabled) },
    model: {
      options,
      value: model,
      onChange: pickModel,
      effort: activeEffort,
      onEffortChange: (nextEffort) => {
        setEffort(nextEffort);
        setReasoningEffort(nextEffort);
      },
      moreLocked: !paid,
      onUpgrade: () => window.location.assign(PRICING_URL),
      fixed: fixedModel,
    },
  };

  const selectedArtifacts = artifactMentions.selected;
  const written = writeMentions(text, [
    ...(selectedSkill ? [{ at: selectedSkill.at, label: skillCommandName(selectedSkill.skill.name) }] : []),
    ...selectedArtifacts.map(({ artifact, at }) => ({ at, label: `@${artifact.title}` })),
  ]);
  const artifactOffsets = written.offsets.slice(selectedSkill ? 1 : 0);
  const messageSkill = selectedSkill
    ? { id: selectedSkill.skill.id, source: selectedSkill.skill.source, at: written.offsets[0] }
    : undefined;
  const messageArtifacts = selectedArtifacts.length
    ? selectedArtifacts.map(({ artifact: { chatId, path, title, type } }, i) => ({
      chatId,
      path,
      title,
      type,
      at: artifactOffsets[i],
    }))
    : undefined;
  const isEmpty = !text.trim() && !selectedSkill && !selectedArtifacts.length &&
    imgs.images.length === 0 && files.length === 0;

  return {
    props,
    text,
    message: written.text,
    skill: messageSkill,
    artifacts: messageArtifacts,
    setText,
    restore,
    model,
    setModel: pickModel,
    webSearch,
    setWebSearch,
    memoryAvailable,
    syncMemoryAvailable: () => setMemoryAvailable(getMemorySettings().enabled),
    images: imgs.images,
    files,
    busy,
    isEmpty,
    reset: () => {
      setText("");
      setImages([]);
      setFiles([]);
    },
    drop,
  };
}
