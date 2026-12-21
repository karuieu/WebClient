import { connectorFetch } from "@/lib/connectors/connectorRelay";
import { parseJSON } from "@/lib/core/json";
import { McpError, type McpServer, type McpTool, SignInRequired } from "@/lib/connectors/mcpClient";

export type MicrosoftConnector = "outlook-mail" | "outlook-calendar" | "onedrive" | "sharepoint" | "teams";

const GRAPH = "https://graph.microsoft.com/v1.0";
const PAGE_SIZE = 20;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_TEXT_CHARS = 8_000;
const DOWNLOAD_LINK = "@microsoft.graph.downloadUrl";
const MAIL_FIELDS = "id,subject,from,receivedDateTime,hasAttachments,webLink";
const FILE_FIELDS = "id,name,webUrl,folder,file,size,lastModifiedDateTime,parentReference,remoteItem";
const TEXT_EXTENSIONS = /\.(txt|md|markdown|csv|tsv|json|xml|log|ya?ml)$/i;
const TEXT_MIME = /^text\/|^application\/(json|xml|yaml|x-yaml)(;|$)/i;

type RecordValue = Record<string, unknown>;
type GraphTool = McpTool & { run: (server: McpServer, args: RecordValue) => Promise<unknown> };
type Query = Record<string, string>;

function record(value: unknown): RecordValue | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as RecordValue) : null;
}

function pick(value: RecordValue, keys: string): RecordValue {
  return Object.fromEntries(
    keys.split(",").filter((key) => value[key] !== undefined).map((key) => [key, value[key]]),
  );
}

function graphError(status: number): McpError {
  if (status === 403) {
    return new McpError(
      "Microsoft didn't allow this read. Check the connector's permissions and your organization's settings.",
    );
  }
  if (status === 404) {
    return new McpError("Microsoft couldn't find that item, or the connected account can't access it.");
  }
  if (status === 429) return new McpError("Microsoft is receiving too many requests. Try again shortly.");
  return new McpError(`Microsoft couldn't complete this read (${status}).`);
}

async function graphGet(
  server: McpServer,
  path: string,
  query: Query = {},
  prefer?: string,
): Promise<RecordValue> {
  const url = new URL(`${GRAPH}${path}`);
  url.search = new URLSearchParams(query).toString();
  const send = (token: string) =>
    connectorFetch(server.route ?? "server", {
      url: url.toString(),
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(prefer ? { Prefer: prefer } : {}),
      },
    });
  if (!server.token) throw new SignInRequired();
  let reply = await send(server.token);
  if (reply.status === 401 && server.refreshToken) {
    const token = await server.refreshToken();
    if (token) reply = await send(token);
  }
  if (reply.status === 401) throw new SignInRequired();
  if (reply.status < 200 || reply.status >= 300) throw graphError(reply.status);
  const value = record(parseJSON(reply.body));
  if (!value) throw new McpError("Microsoft returned an unreadable response. Try again.");
  return value;
}

async function graphList(
  server: McpServer,
  path: string,
  query: Query,
  item: (value: RecordValue) => unknown,
): Promise<unknown> {
  const result = await graphGet(server, path, query);
  if (!Array.isArray(result.value)) throw new McpError("Microsoft returned an unreadable list. Try again.");
  return {
    items: result.value.slice(0, PAGE_SIZE).map(record).filter((value) => value !== null).map(item),
    more_available: result.value.length > PAGE_SIZE || typeof result["@odata.nextLink"] === "string",
  };
}

function tool(
  name: string,
  description: string,
  run: GraphTool["run"],
  required: string[] = [],
  optional: string[] = [],
): GraphTool {
  const properties = Object.fromEntries([...required, ...optional].map((key) => [key, { type: "string" }]));
  return {
    name,
    description,
    run,
    inputSchema: { type: "object", properties, required, additionalProperties: false },
    annotations: { readOnlyHint: true },
  };
}

function textArg(args: RecordValue, key: string, optional = false): string {
  const value = args[key];
  if (value === undefined && optional) return "";
  if (typeof value !== "string" || !value.trim() || value.length > 2048) {
    throw new McpError(`Provide a valid ${key}.`);
  }
  return value.trim();
}

function id(args: RecordValue, key: string): string {
  const value = textArg(args, key);
  if (value === "." || value === ".." || !/^[A-Za-z0-9_+.,!=:@-]+$/.test(value)) {
    throw new McpError(`That ${key} isn't a valid Microsoft ID.`);
  }
  return encodeURIComponent(value);
}

function messageText(body: unknown, maxChars: number): string {
  const value = record(body);
  if (typeof value?.content !== "string") return "";
  const content = value.content.slice(0, 128_000);
  if (value.contentType !== "html") return content.slice(0, maxChars);
  const template = document.createElement("template");
  template.innerHTML = content;
  template.content.querySelectorAll("script,style,iframe,object").forEach((node) => node.remove());
  template.content.querySelectorAll("br").forEach((node) => node.replaceWith("\n"));
  template.content.querySelectorAll("p,div,li,tr").forEach((node) => node.append("\n"));
  return (template.content.textContent ?? "").trim().slice(0, maxChars);
}

async function readMessage(server: McpServer, args: RecordValue): Promise<unknown> {
  const message = await graphGet(
    server,
    `/me/messages/${id(args, "message_id")}`,
    { $select: `${MAIL_FIELDS},body,bodyPreview,toRecipients,ccRecipients` },
    'outlook.body-content-type="text"',
  );
  const text = messageText(message.body, MAX_TEXT_CHARS);
  const preview = typeof message.bodyPreview === "string" ? message.bodyPreview : "";
  return {
    ...pick(message, `${MAIL_FIELDS},toRecipients,ccRecipients`),
    text: text || preview,
  };
}

function listEvents(server: McpServer, args: RecordValue): Promise<unknown> {
  const start = textArg(args, "start");
  const end = textArg(args, "end");
  const time = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i;
  if (!time.test(start) || !time.test(end) || !(Date.parse(end) > Date.parse(start))) {
    throw new McpError("Use ISO 8601 dates with time zones and put the end after the start.");
  }
  const fields = "id,subject,start,end,location,isAllDay,isCancelled,webLink";
  return graphList(server, "/me/calendarView", {
    startDateTime: start,
    endDateTime: end,
    $top: String(PAGE_SIZE),
    $orderby: "start/dateTime",
    $select: fields,
  }, (event) => pick(event, fields));
}

function fileItem(value: RecordValue): RecordValue {
  const item = record(value.remoteItem) ?? value;
  return {
    ...pick(item, "id,name,webUrl,size,lastModifiedDateTime"),
    kind: item.folder ? "folder" : "file",
    drive_id: record(item.parentReference)?.driveId,
  };
}

function drivePath(args: RecordValue, required = false): string {
  return required || args.drive_id !== undefined ? `/drives/${id(args, "drive_id")}` : "/me/drive";
}

function searchFiles(server: McpServer, args: RecordValue, sharePoint = false): Promise<unknown> {
  const search = encodeURIComponent(textArg(args, "query").replace(/'/g, "''")).replace(/'/g, "%27");
  return graphList(server, `${drivePath(args, sharePoint)}/root/search(q='${search}')`, {
    $select: FILE_FIELDS,
    $top: String(PAGE_SIZE),
  }, fileItem);
}

function listFolder(server: McpServer, args: RecordValue, sharePoint = false): Promise<unknown> {
  const folder = args.folder_id === undefined ? "/root" : `/items/${id(args, "folder_id")}`;
  return graphList(server, `${drivePath(args, sharePoint)}${folder}/children`, {
    $select: FILE_FIELDS,
    $top: String(PAGE_SIZE),
  }, fileItem);
}

function isDownloadHost(domain: string): boolean {
  return (
    domain.endsWith(".sharepoint.com") ||
    domain.endsWith(".1drv.com") ||
    domain === "api.onedrive.com" ||
    domain === "onedrive.live.com"
  );
}

function downloadAddress(value: unknown): string {
  let url: URL | undefined;
  if (typeof value === "string") {
    try {
      url = new URL(value);
    } catch {}
  }
  if (
    !url || url.protocol !== "https:" || url.port || url.username || url.password ||
    !isDownloadHost(url.hostname)
  ) {
    throw new McpError("Microsoft didn't provide a supported file download address.");
  }
  return url.toString();
}

async function readFile(server: McpServer, args: RecordValue, sharePoint = false): Promise<unknown> {
  const file = await graphGet(server, `${drivePath(args, sharePoint)}/items/${id(args, "file_id")}`, {
    $select: `id,name,webUrl,size,file,${DOWNLOAD_LINK}`,
  });
  const mime = record(file.file)?.mimeType;
  const isText = typeof mime === "string" && TEXT_MIME.test(mime);
  const hasTextExtension = typeof file.name === "string" && TEXT_EXTENSIONS.test(file.name);
  if (!file.file || (!isText && !hasTextExtension)) {
    throw new McpError("This connector reads text files. Use the file link to open other file types.");
  }
  if (typeof file.size !== "number" || file.size > MAX_FILE_BYTES) {
    throw new McpError(
      "This connector reads text files up to 256 KB. Use the file link to open a larger file.",
    );
  }
  const reply = await connectorFetch(server.route ?? "server", {
    url: downloadAddress(file[DOWNLOAD_LINK]),
    method: "GET",
    headers: {},
  });
  if (reply.status < 200 || reply.status >= 300) throw graphError(reply.status);
  return {
    ...pick(file, "id,name,webUrl"),
    text: reply.body.slice(0, MAX_TEXT_CHARS),
    truncated: reply.body.length > MAX_TEXT_CHARS,
  };
}

function channelPosts(args: RecordValue): string {
  return `/teams/${id(args, "team_id")}/channels/${id(args, "channel_id")}/messages`;
}

function channelMessage(value: RecordValue): RecordValue {
  return {
    ...pick(value, "id,subject,createdDateTime,webUrl"),
    author: record(record(value.from)?.user)?.displayName,
    text: messageText(value.body, 1000),
  };
}

const TOOLS: Record<MicrosoftConnector, GraphTool[]> = {
  "outlook-mail": [
    tool(
      "search_messages",
      "Find up to 20 Outlook messages. Omit the query for recent mail; use read_message for content.",
      (server, args) => {
        const query = textArg(args, "query", true);
        return graphList(server, "/me/messages", {
          $select: MAIL_FIELDS,
          $top: String(PAGE_SIZE),
          ...(query ? { $search: JSON.stringify(query) } : { $orderby: "receivedDateTime desc" }),
        }, (message) => pick(message, MAIL_FIELDS));
      },
      [],
      ["query"],
    ),
    tool(
      "read_message",
      "Read an Outlook message and its recipient details. File attachments are omitted.",
      readMessage,
      ["message_id"],
    ),
  ],
  "outlook-calendar": [
    tool(
      "list_events",
      "See up to 20 events from the default Outlook calendar in a time range. Include a time zone in each ISO 8601 date.",
      listEvents,
      ["start", "end"],
    ),
  ],
  onedrive: [
    tool(
      "search_files",
      "Search OneDrive for up to 20 files and folders. Returns IDs and links.",
      searchFiles,
      ["query"],
    ),
    tool(
      "list_folder",
      "List up to 20 OneDrive items in a folder. Omit the folder ID for the root, or pass the IDs returned by search.",
      listFolder,
      [],
      ["folder_id", "drive_id"],
    ),
    tool(
      "read_file",
      "Read a small OneDrive text file. Use the file and drive IDs returned by search or list_folder.",
      readFile,
      ["file_id"],
      ["drive_id"],
    ),
  ],
  sharepoint: [
    tool(
      "search_sites",
      "Search accessible SharePoint sites by name. Returns up to 20 site IDs and links.",
      (server, args) =>
        graphList(
          server,
          "/sites",
          { search: textArg(args, "query") },
          (site) => pick(site, "id,displayName,webUrl"),
        ),
      ["query"],
    ),
    tool(
      "list_libraries",
      "List up to 20 document libraries for a SharePoint site.",
      (server, args) =>
        graphList(server, `/sites/${id(args, "site_id")}/drives`, {
          $select: "id,name,webUrl",
          $top: String(PAGE_SIZE),
        }, (drive) => pick(drive, "id,name,webUrl")),
      ["site_id"],
    ),
    tool(
      "search_files",
      "Search up to 20 files and folders inside a SharePoint document library.",
      (server, args) => searchFiles(server, args, true),
      ["drive_id", "query"],
    ),
    tool(
      "list_folder",
      "List up to 20 files and folders in a SharePoint document library. Omit the folder ID for the root.",
      (server, args) => listFolder(server, args, true),
      ["drive_id"],
      ["folder_id"],
    ),
    tool(
      "read_file",
      "Read a small SharePoint text file.",
      (server, args) => readFile(server, args, true),
      ["drive_id", "file_id"],
    ),
  ],
  teams: [
    tool(
      "list_teams",
      "List up to 20 Microsoft Teams the signed-in user has joined.",
      (server) =>
        graphList(
          server,
          "/me/joinedTeams",
          {},
          (team) => pick(team, "id,displayName,description,isArchived"),
        ),
    ),
    tool(
      "list_channels",
      "List up to 20 visible channels in a team.",
      (server, args) =>
        graphList(server, `/teams/${id(args, "team_id")}/channels`, {
          $select: "id,displayName,description,webUrl",
        }, (channel) => pick(channel, "id,displayName,description,webUrl")),
      ["team_id"],
    ),
    tool(
      "read_channel_posts",
      "Read up to 20 recent posts in a Teams channel. Use read_post_replies for replies.",
      (server, args) => graphList(server, channelPosts(args), { $top: String(PAGE_SIZE) }, channelMessage),
      ["team_id", "channel_id"],
    ),
    tool(
      "read_post_replies",
      "Read up to 20 replies to a Teams channel post.",
      (server, args) =>
        graphList(
          server,
          `${channelPosts(args)}/${id(args, "post_id")}/replies`,
          { $top: String(PAGE_SIZE) },
          channelMessage,
        ),
      ["team_id", "channel_id", "post_id"],
    ),
  ],
};

const CONNECTION_PROBES: Record<MicrosoftConnector, [string, Query]> = {
  "outlook-mail": ["/me/messages", { $top: "1", $select: "id" }],
  "outlook-calendar": ["/me/calendars", { $top: "1", $select: "id" }],
  onedrive: ["/me/drive", { $select: "id" }],
  sharepoint: ["/sites", { search: "home" }],
  teams: ["/me/joinedTeams", {}],
};

export function microsoftTools(api: MicrosoftConnector): McpTool[] {
  return TOOLS[api].map(({ name, description, inputSchema, annotations }) => ({
    name,
    description,
    inputSchema,
    annotations,
  }));
}

export async function verifyMicrosoftConnection(server: McpServer, api: MicrosoftConnector): Promise<void> {
  await graphGet(server, ...CONNECTION_PROBES[api]);
}

export async function callMicrosoftTool(
  server: McpServer,
  api: MicrosoftConnector,
  request: { name: string; args: RecordValue },
): Promise<{ text: string; isError: boolean }> {
  const tool = TOOLS[api].find(({ name }) => name === request.name);
  if (!tool) throw new McpError("That tool isn't available for this Microsoft connector.");
  return { text: JSON.stringify(await tool.run(server, request.args)), isError: false };
}
