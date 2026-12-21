import type { MicrosoftConnector } from "@/lib/connectors/microsoftGraph";

export type ConnectorRoute = "browser" | "server";

export type ConnectorCategory = "everyday" | "development" | "business";

type ConnectorAbility = { label: string; changes?: boolean };

export type ConnectorApp = "github" | "google" | "asana" | "hubspot" | "slack" | "microsoft" | "dropbox";

const GOOGLE_APIS = ["gmail", "drive", "docs"] as const;
export type GoogleConnector = (typeof GOOGLE_APIS)[number];
export type ConnectorApi = GoogleConnector | MicrosoftConnector;
export type ConnectorSetup = { address: string; token: string } | { clientId: string; clientSecret: string };

export function isGoogleConnector(api: ConnectorApi): api is GoogleConnector {
  return GOOGLE_APIS.some((googleApi) => googleApi === api);
}

export type ConnectorInfo = {
  id: string;
  name: string;
  description: string;
  url: string;
  browser: boolean;
  app?: ConnectorApp;
  oauthInEnclave?: true;
  api?: ConnectorApi;
  scopes?: string;
  registration?: "dynamic";
  setup?: { urlPlaceholder: string; tokenLabel: string } | { oauth: true };
  notice?: { text: string; href: string };
  category?: ConnectorCategory;
  pitch?: string;
  abilities: ConnectorAbility[];
};

export const CONNECTOR_CATEGORIES: { id: ConnectorCategory; label: string }[] = [
  { id: "everyday", label: "Everyday" },
  { id: "development", label: "Development" },
  { id: "business", label: "Business" },
];

// 'browser' means the service answers CORS preflight from the relay origin, so the browser can call it
// directly. 'app' means sign-in needs Karui's registered OAuth app, so the code is exchanged in Karui's
// enclave, which holds the secret.
export const CONNECTOR_CATALOG: readonly ConnectorInfo[] = [
  {
    id: "gmail",
    name: "Gmail",
    description: "Messages, threads and drafts",
    url: "https://gmail.googleapis.com/gmail/v1/users/me",
    browser: true,
    app: "google",
    api: "gmail",
    scopes: "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.compose",
    category: "everyday",
    abilities: [{ label: "Search and read messages and threads" }, { label: "Create drafts", changes: true }],
  },
  {
    id: "google-drive",
    name: "Google Drive",
    description: "Find files and read their text",
    url: "https://www.googleapis.com/drive/v3",
    browser: true,
    app: "google",
    api: "drive",
    scopes: "https://www.googleapis.com/auth/drive.readonly",
    category: "everyday",
    abilities: [{ label: "Search files and folders" }, { label: "Read text files and Google Docs" }],
  },
  {
    id: "google-docs",
    name: "Google Docs",
    description: "Save Karui documents to Google Docs",
    url: "https://docs.googleapis.com/v1/documents",
    browser: true,
    app: "google",
    api: "docs",
    scopes: "https://www.googleapis.com/auth/drive.file",
    category: "everyday",
    abilities: [
      { label: "Read documents created by Karui" },
      { label: "Save an artifact as a Google Doc", changes: true },
      { label: "Update its Google copy after your approval", changes: true },
    ],
  },
  {
    id: "slack",
    name: "Slack",
    description: "Messages, channels and threads",
    url: "https://mcp.slack.com/mcp",
    browser: false,
    app: "slack",
    scopes: "search:read.public search:read.private search:read.im search:read.mpim search:read.files channels:history groups:history im:history mpim:history channels:read groups:read im:read mpim:read chat:write",
    notice: {
      text: "Your workspace admin may need to approve Karui. Slack MCP access requires a published Marketplace app or an internal app.",
      href: "https://docs.slack.dev/ai/slack-mcp-server/",
    },
    category: "business",
    abilities: [
      { label: "Search messages and read threads" },
      { label: "Send messages after your approval", changes: true },
    ],
  },
  {
    id: "google-calendar",
    name: "Google Calendar",
    description: "Events, free time and invitations",
    url: "https://calendarmcp.googleapis.com/mcp/v1",
    browser: false,
    app: "google",
    scopes: "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly",
    category: "everyday",
    pitch: "Ask about your week, then plan around it.",
    abilities: [
      { label: "See your events and free time" },
      { label: "Find a time that works" },
      { label: "Create and move events", changes: true },
      { label: "Reply to invitations", changes: true },
    ],
  },
  {
    id: "notion",
    name: "Notion",
    description: "Pages, notes and databases",
    url: "https://mcp.notion.com/mcp",
    browser: false,
    category: "everyday",
    pitch: "Your notes, one question away.",
    abilities: [
      { label: "Search your pages and databases" },
      { label: "Read a page" },
      { label: "Create and edit pages", changes: true },
    ],
  },
  {
    id: "github",
    name: "GitHub",
    description: "Code, issues and pull requests",
    url: "https://api.githubcopilot.com/mcp/",
    browser: true,
    app: "github",
    scopes: "repo read:org read:user",
    category: "development",
    abilities: [
      { label: "Browse repositories and code" },
      { label: "Read issues and pull requests" },
      { label: "Open issues and leave comments", changes: true },
    ],
  },
  {
    id: "linear",
    name: "Linear",
    description: "Issues, projects and cycles",
    url: "https://mcp.linear.app/mcp",
    browser: true,
    category: "development",
    abilities: [
      { label: "Find issues and projects" },
      { label: "Read comments and status" },
      { label: "Create and update issues", changes: true },
    ],
  },
  {
    id: "atlassian",
    name: "Jira & Confluence",
    description: "Tickets and team pages",
    url: "https://mcp.atlassian.com/v1/mcp",
    browser: true,
    notice: {
      text: "Your Atlassian admin has to allow karui.eu first, in the Rovo MCP server domain settings.",
      href: "https://support.atlassian.com/security-and-access-policies/docs/available-atlassian-rovo-mcp-server-domains/",
    },
    category: "development",
    abilities: [
      { label: "Search tickets and pages" },
      { label: "Read a ticket or page" },
      { label: "Create tickets and pages", changes: true },
    ],
  },
  {
    id: "asana",
    name: "Asana",
    description: "Tasks and projects",
    url: "https://mcp.asana.com/v2/mcp",
    browser: false,
    app: "asana",
    category: "everyday",
    abilities: [
      { label: "See your tasks and projects" },
      { label: "Create and complete tasks", changes: true },
    ],
  },
  {
    id: "zapier",
    name: "Zapier",
    description: "Actions across thousands of apps",
    url: "https://mcp.zapier.com/api/mcp/mcp",
    browser: false,
    category: "everyday",
    abilities: [
      { label: "See the actions you set up" },
      { label: "Run an action in another app", changes: true },
    ],
  },
  {
    id: "sentry",
    name: "Sentry",
    description: "Errors and performance issues",
    url: "https://mcp.sentry.dev/mcp",
    browser: false,
    category: "development",
    abilities: [
      { label: "Look up errors and stack traces" },
      { label: "See how often an issue happens" },
      { label: "Resolve or assign issues", changes: true },
    ],
  },
  {
    id: "stripe",
    name: "Stripe",
    description: "Payments, customers and invoices",
    url: "https://mcp.stripe.com",
    browser: false,
    category: "business",
    abilities: [
      { label: "Look up customers and payments" },
      { label: "Read invoices and subscriptions" },
      { label: "Issue refunds and invoices", changes: true },
    ],
  },
  {
    id: "hubspot",
    name: "HubSpot",
    description: "Contacts, companies and deals",
    url: "https://mcp.hubspot.com",
    browser: false,
    app: "hubspot",
    category: "business",
    abilities: [
      { label: "Look up contacts, companies and deals" },
      { label: "Read notes and activity" },
      { label: "Update records", changes: true },
    ],
  },
  {
    id: "todoist",
    name: "Todoist",
    description: "Personal tasks, projects and due dates",
    url: "https://ai.todoist.net/mcp",
    browser: false,
    scopes: "data:read",
    category: "everyday",
    abilities: [{ label: "Find tasks and projects" }, { label: "See upcoming due dates and priorities" }],
  },
  {
    id: "trello",
    name: "Trello",
    description: "Boards, lists and cards",
    url: "https://mcp.trello.com/v1",
    browser: true,
    notice: {
      text: "Your Atlassian admin may need to allow karui.eu in the MCP server settings. Each connection gives access to one workspace.",
      href: "https://support.atlassian.com/trello/docs/troubleshoot-trello-mcp-connection-errors/",
    },
    category: "everyday",
    abilities: [
      { label: "See boards, lists and cards" },
      { label: "Create and update cards", changes: true },
    ],
  },
  {
    id: "airtable",
    name: "Airtable",
    description: "Bases, tables and records",
    url: "https://mcp.airtable.com/mcp",
    browser: false,
    registration: "dynamic",
    category: "business",
    abilities: [
      { label: "Find records in connected bases" },
      { label: "Create and update records", changes: true },
    ],
  },
  {
    id: "miro",
    name: "Miro",
    description: "Whiteboards, workshop notes and diagrams",
    url: "https://mcp.miro.com/",
    browser: true,
    notice: {
      text: "Your Miro admin may need to enable MCP on Enterprise plans. Choose the team with the boards you want to use when you sign in.",
      href: "https://developers.miro.com/docs/miro-mcp-server-frequently-asked-questions",
    },
    category: "business",
    abilities: [
      { label: "Read and summarize boards" },
      { label: "Create diagrams and update board content", changes: true },
    ],
  },
  {
    id: "clickup",
    name: "ClickUp",
    description: "Tasks, projects and workspace documents",
    url: "https://mcp.clickup.com/mcp",
    browser: true,
    category: "business",
    abilities: [{ label: "Find tasks and documents" }, { label: "Create and update tasks", changes: true }],
  },
  {
    id: "gitlab",
    name: "GitLab",
    description: "Repositories, merge requests and pipelines",
    url: "https://gitlab.com/api/v4/mcp",
    browser: true,
    oauthInEnclave: true,
    notice: {
      text: "A GitLab group owner must enable the MCP server for your top-level group. For a self-managed instance, use Add own with its MCP address.",
      href: "https://docs.gitlab.com/user/model_context_protocol/mcp_server/",
    },
    category: "development",
    abilities: [
      { label: "Read merge requests, issues and repository files" },
      { label: "Inspect pipelines and jobs" },
    ],
  },
  {
    id: "readwise",
    name: "Readwise",
    description: "Highlights and saved Reader articles",
    url: "https://mcp2.readwise.io/mcp",
    browser: false,
    scopes: "openid read",
    category: "everyday",
    abilities: [{ label: "Find highlights and saved articles" }, { label: "Read saved documents" }],
  },
  {
    id: "vercel",
    name: "Vercel",
    description: "Projects, deployments and logs",
    url: "https://mcp.vercel.com/",
    browser: false,
    category: "development",
    abilities: [
      { label: "List projects and see deployment status" },
      { label: "Read build and runtime logs" },
    ],
  },
  {
    id: "dropbox",
    name: "Dropbox",
    description: "Files and folders",
    url: "https://mcp.dropbox.com/mcp",
    browser: false,
    app: "dropbox",
    scopes: "account_info.read files.metadata.read files.content.read",
    notice: {
      text: "Dropbox's MCP server is in beta. Your Dropbox admin may need to allow Karui to connect.",
      href: "https://help.dropbox.com/integrations/connect-dropbox-mcp-server",
    },
    category: "everyday",
    abilities: [{ label: "Search files and browse folders" }, { label: "Read text from supported files" }],
  },
  {
    id: "monday",
    name: "monday.com",
    description: "Workspaces, boards and work items",
    url: "https://mcp.monday.com/mcp",
    browser: false,
    notice: {
      text: "Your monday.com admin needs to approve Karui as a dynamic connector before you can sign in.",
      href: "https://developer.monday.com/api-reference/docs/mcp-dynamic-client-registration",
    },
    category: "business",
    abilities: [
      { label: "Read workspaces, boards and items" },
      { label: "Create and update items", changes: true },
    ],
  },
  {
    id: "box",
    name: "Box",
    description: "Files and folders in your organization's Box account",
    url: "https://mcp.box.com/",
    browser: false,
    setup: { oauth: true },
    notice: {
      text: "Your Box admin must create credentials for a Custom Box MCP Server and register Karui's redirect URL.",
      href: "https://support.box.com/hc/en-us/articles/43847256139923-Managing-Box-MCP-Servers",
    },
    category: "business",
    abilities: [{ label: "Search files and read supported documents" }],
  },
  {
    id: "nextcloud",
    name: "Nextcloud",
    description: "Files and calendars on your own Nextcloud instance",
    url: "https://nextcloud.com/",
    browser: false,
    setup: {
      urlPlaceholder: "https://cloud.example.com/index.php/apps/app_api/proxy/context_agent/mcp/",
      tokenLabel: "App password",
    },
    notice: {
      text: "Enable Context Agent on your Nextcloud instance and create an app password. The MCP address must be reachable over HTTPS.",
      href: "https://docs.nextcloud.com/server/stable/admin_manual/ai/app_context_agent.html#using-nextcloud-mcp-server",
    },
    category: "everyday",
    abilities: [{ label: "Find files and calendar events exposed by Context Agent" }],
  },
  {
    id: "n8n",
    name: "n8n",
    description: "Workflows on your own n8n instance",
    url: "https://n8n.io/",
    browser: false,
    setup: {
      urlPlaceholder: "https://automation.example.com/mcp-server/http",
      tokenLabel: "MCP access token",
    },
    notice: {
      text: "Enable instance-level MCP in n8n, then copy the server address and access token from its API key tab. Enable each workflow you want Karui to run.",
      href: "https://docs.n8n.io/connect/connect-to-n8n-mcp-server#using-access-token",
    },
    category: "development",
    abilities: [{ label: "Find available workflows" }, { label: "Run enabled workflows", changes: true }],
  },
  {
    id: "vikunja",
    name: "Vikunja",
    description: "Tasks and projects on your own Vikunja instance",
    url: "https://vikunja.io/",
    browser: false,
    setup: { urlPlaceholder: "https://tasks.example.com/api/v2/mcp", tokenLabel: "MCP token" },
    notice: {
      text: "Open Settings → MCP in Vikunja 2.7 or later to create a token and copy your server address. You can choose a read-only token.",
      href: "https://vikunja.io/help/mcp/",
    },
    category: "everyday",
    abilities: [
      { label: "Find tasks and projects" },
      { label: "Create and update tasks if your token allows it", changes: true },
    ],
  },
  {
    id: "outlook-mail",
    name: "Outlook Mail",
    description: "Email from your Microsoft account",
    url: "https://graph.microsoft.com/v1.0/me/messages",
    browser: true,
    app: "microsoft",
    api: "outlook-mail",
    scopes: "Mail.Read",
    category: "everyday",
    abilities: [{ label: "Search and read messages" }],
  },
  {
    id: "outlook-calendar",
    name: "Outlook Calendar",
    description: "Meetings and events from your Microsoft account",
    url: "https://graph.microsoft.com/v1.0/me/calendarView",
    browser: true,
    app: "microsoft",
    api: "outlook-calendar",
    scopes: "Calendars.ReadBasic",
    category: "everyday",
    abilities: [{ label: "See upcoming meetings and calendar events" }],
  },
  {
    id: "onedrive",
    name: "OneDrive",
    description: "Personal and work files in Microsoft OneDrive",
    url: "https://graph.microsoft.com/v1.0/me/drive",
    browser: true,
    app: "microsoft",
    api: "onedrive",
    scopes: "Files.Read",
    category: "everyday",
    abilities: [{ label: "Search files and browse folders" }, { label: "Read small text files" }],
  },
  {
    id: "sharepoint",
    name: "SharePoint",
    description: "Sites and document libraries from your organization",
    url: "https://graph.microsoft.com/v1.0/sites",
    browser: true,
    app: "microsoft",
    api: "sharepoint",
    scopes: "Sites.Read.All",
    notice: {
      text: "Sign in with a work or school account. Your organization's Microsoft Entra policy may require admin approval.",
      href: "https://learn.microsoft.com/en-us/entra/identity-platform/user-admin-consent-overview",
    },
    category: "business",
    abilities: [{ label: "Find sites and browse document libraries" }, { label: "Read small text files" }],
  },
  {
    id: "teams",
    name: "Microsoft Teams",
    description: "Teams, channels and channel messages",
    url: "https://graph.microsoft.com/v1.0/me/joinedTeams",
    browser: true,
    app: "microsoft",
    api: "teams",
    scopes: "Team.ReadBasic.All Channel.ReadBasic.All ChannelMessage.Read.All",
    notice: {
      text: "Sign in with a work or school account. Your Microsoft Entra admin needs to approve access to channel messages.",
      href: "https://learn.microsoft.com/en-us/graph/api/channel-list-messages?view=graph-rest-1.0",
    },
    category: "business",
    abilities: [
      { label: "List joined teams and their channels" },
      { label: "Read channel posts and replies" },
    ],
  },
];

export function defaultRoute(connector: Pick<ConnectorInfo, "browser">): ConnectorRoute {
  return connector.browser ? "browser" : "server";
}

export function categoryLabel(category: ConnectorCategory | undefined): string {
  return CONNECTOR_CATEGORIES.find((c) => c.id === category)?.label ?? "Your own";
}
