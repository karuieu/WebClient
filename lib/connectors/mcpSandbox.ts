const RELAY_URL =
  process.env.NEXT_PUBLIC_MCP_SANDBOX_ORIGIN ||
  (process.env.NODE_ENV === "production" ? "https://mcp.karui.eu" : "http://127.0.0.1:3000");
const RELAY_ORIGIN = new URL(RELAY_URL).origin;

const LOAD_TIMEOUT_MS = 15000;

export type RelayRequest = {
  url: string;
  method?: "GET" | "POST" | "DELETE";
  headers: Record<string, string>;
  body?: string;
};

export type RelayResponse = {
  status: number;
  contentType: string;
  sessionId: string;
  wwwAuthenticate: string;
  body: string;
};

type RelayReply = (RelayResponse & { id: string }) | { id: string; error: string };

const pending = new Map<string, (reply: RelayReply) => void>();
let portPromise: Promise<MessagePort> | null = null;

// Connectors can be on any server, so their traffic goes through a hidden frame on a separate origin and the app's
// own connect-src stays closed. That doesn't contain a script injected into the app: the relay forwards whatever the
// app's window asks for, so such a script could send data out through it.
function openRelay(): Promise<MessagePort> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.hidden = true;
    frame.tabIndex = -1;
    frame.setAttribute("aria-hidden", "true");
    frame.src = `${RELAY_ORIGIN}/mcp-sandbox.html`;

    const fail = () => {
      frame.remove();
      reject(new Error("Karui couldn't start its connector relay. Reload the page and try again."));
    };
    const timer = setTimeout(fail, LOAD_TIMEOUT_MS);

    frame.addEventListener("load", () => {
      const channel = new MessageChannel();
      channel.port1.onmessage = (event: MessageEvent) => {
        if ((event.data as { type?: string } | null)?.type !== "ready") return;
        clearTimeout(timer);
        channel.port1.onmessage = (e: MessageEvent<RelayReply>) => {
          const resolveReply = pending.get(e.data?.id);
          if (!resolveReply) return;
          pending.delete(e.data.id);
          resolveReply(e.data);
        };
        resolve(channel.port1);
      };
      frame.contentWindow?.postMessage({ type: "karui-mcp-connect" }, RELAY_ORIGIN, [channel.port2]);
    });

    document.body.appendChild(frame);
  });
}

function relayPort(): Promise<MessagePort> {
  if (!portPromise) {
    portPromise = openRelay();
    portPromise.catch(() => {
      portPromise = null;
    });
  }
  return portPromise;
}

export async function relayFetch(request: RelayRequest): Promise<RelayResponse> {
  const port = await relayPort();
  const id = crypto.randomUUID();
  const reply = await new Promise<RelayReply>((resolve) => {
    pending.set(id, resolve);
    port.postMessage({ id, ...request });
  });
  if ("error" in reply) throw new Error(reply.error);
  return reply;
}
