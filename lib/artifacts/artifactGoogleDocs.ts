import { isPaidTier } from "@/lib/account/plan";
import type { Artifact } from "@/lib/artifacts/artifacts";
import { googleDocContent, googleDocRequests } from "@/lib/artifacts/googleDocContent";
import { GOOGLE_DOCS_URL, GoogleApiError, googleId, googleRequest } from "@/lib/connectors/googleWorkspace";
import { SignInRequired } from "@/lib/connectors/mcpClient";
import { getUser } from "@/lib/account/session";
import {
  type GoogleDocument,
  loadConnectors,
  saveGoogleDocument,
  serverFor,
} from "@/lib/connectors/userConnectors";

type DocumentBody = { content?: { endIndex?: number }[] };
type DocumentTab = { documentTab?: { body?: DocumentBody }; childTabs?: DocumentTab[] };
type DocumentState = { documentId?: string; revisionId?: string; body?: DocumentBody; tabs?: DocumentTab[] };
type GoogleDocSave = { url: string; updated: boolean };
type BatchUpdateResult = { writeControl?: { requiredRevisionId?: string } };

function googleDocumentUrl(id: string): string {
  return `https://docs.google.com/document/d/${googleId(id)}/edit`;
}

function endOfDocument(state: DocumentState): number {
  const tabs = state.tabs;
  const hasMultipleTabs = tabs && (tabs.length !== 1 || tabs[0].childTabs?.length);
  if (hasMultipleTabs) {
    throw new Error("This Google Doc has multiple tabs. Karui won't replace it.");
  }
  const body = state.tabs?.[0].documentTab?.body ?? state.body;
  const end = body?.content?.at(-1)?.endIndex;
  if (typeof end !== "number" || end < 2) {
    throw new Error("Google didn't return the document's contents. Nothing was replaced.");
  }
  return end;
}

async function saveArtifact(
  id: string,
  artifact: Pick<Artifact, "title" | "type" | "content">,
): Promise<GoogleDocSave> {
  if (!isPaidTier(getUser()?.tier)) throw new Error("Google Docs export comes with Pro.");
  const content = googleDocContent(artifact);

  const connector = (await loadConnectors({ fresh: true })).find((c) => c.api === "docs");
  if (!connector) throw new Error("Connect Google Docs in Workspace, under Connectors, before saving.");
  const server = await serverFor(connector);
  if (!server) throw new SignInRequired();

  let binding: GoogleDocument | undefined = connector.documents?.[id];
  const updated = !!binding;
  if (!binding) {
    const created = await googleRequest(server, GOOGLE_DOCS_URL, { title: artifact.title }) as DocumentState;
    if (!created.documentId) {
      throw new Error("Google didn't return a document ID. Check Google Docs before trying again.");
    }
    binding = { id: googleId(created.documentId), revisionId: created.revisionId };
    // Remember the new document before writing: a retry must not create a second copy after a failed update.
    try {
      await saveGoogleDocument(connector.id, id, binding);
    } catch {
      const url = googleDocumentUrl(binding.id);
      throw new Error(
        `Google created ${url}, but Karui couldn't remember it on this device. Open that document before retrying.`,
      );
    }
  }

  const documentUrl = googleDocumentUrl(binding.id);
  const url = `${GOOGLE_DOCS_URL}/${googleId(binding.id)}`;
  const fields = "revisionId,body(content(endIndex)),tabs(documentTab(body(content(endIndex))),childTabs)";
  const state = await googleRequest(
    server,
    `${url}?includeTabsContent=true&fields=${fields}`,
  ) as DocumentState;
  if (!state.revisionId) throw new Error("Google didn't return a revision ID. Nothing was replaced.");
  if (binding.revisionId && state.revisionId !== binding.revisionId) {
    throw new Error(
      "This Google Doc changed outside Karui. Nothing was replaced. Review the Google copy before continuing.",
    );
  }

  const endIndex = endOfDocument(state);
  if (updated && !binding.revisionId && endIndex > 2) {
    throw new Error(
      "Karui couldn't verify the last saved revision. Nothing was replaced. Review the Google copy.",
    );
  }
  await saveGoogleDocument(connector.id, id, { id: binding.id, revisionId: state.revisionId });

  let result: BatchUpdateResult;
  try {
    result = await googleRequest(server, `${url}:batchUpdate`, {
      requests: googleDocRequests(content, endIndex),
      writeControl: { requiredRevisionId: state.revisionId },
    }) as BatchUpdateResult;
  } catch (error) {
    if (error instanceof GoogleApiError && error.status === 400) {
      throw new Error(
        "Google couldn't apply this version. The document may have changed outside Karui; review its Google copy before retrying.",
      );
    }
    throw error;
  }

  const revisionId = result.writeControl?.requiredRevisionId;
  await saveGoogleDocument(connector.id, id, { id: binding.id, revisionId });
  if (!revisionId) {
    throw new Error(
      `Saved to ${documentUrl}, but Google didn't confirm the revision. Further updates are blocked to protect outside edits.`,
    );
  }
  return { url: documentUrl, updated };
}

export async function saveArtifactToGoogleDocs(
  id: string,
  artifact: Pick<Artifact, "title" | "type" | "content">,
): Promise<GoogleDocSave> {
  const userId = getUser()?.id;
  if (!userId) throw new Error("Sign in before saving to Google Docs.");
  if (!navigator.locks) return saveArtifact(id, artifact);
  return navigator.locks.request(`karui-google-doc:${userId}:${id}`, () => saveArtifact(id, artifact));
}
