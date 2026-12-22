import {
  CONNECTOR_CATALOG,
  type ConnectorInfo,
  type ConnectorRoute,
  defaultRoute,
} from "@/lib/connectors/connectors";
import type { UserConnector } from "@/lib/connectors/userConnectors";

type ConnectorStatus = "available" | "connected" | "expired";

export type ConnectorItem = ConnectorInfo & {
  status: ConnectorStatus;
  route: ConnectorRoute;
  account?: string;
  custom?: boolean;
  ready?: boolean;
};

function abilitiesOf(connector: UserConnector): ConnectorItem["abilities"] {
  return connector.tools.map((tool) => ({ label: tool.title || tool.name, changes: !tool.readOnly }));
}

function connectorStatus(connector: UserConnector | undefined): ConnectorStatus {
  if (!connector) return "available";
  if (connector.signedOut) return "expired";
  return "connected";
}

export function connectorItems(
  connectors: UserConnector[],
  clientIds: Record<string, string>,
): ConnectorItem[] {
  const catalog = CONNECTOR_CATALOG.map((info): ConnectorItem => {
    const mine = connectors.find((connector) => connector.catalogId === info.id);
    return {
      ...info,
      url: mine?.url ?? info.url,
      status: connectorStatus(mine),
      route: mine?.route ?? defaultRoute(info),
      abilities: mine && info.api !== "docs" ? abilitiesOf(mine) : info.abilities,
      ready: !info.app || !!clientIds[info.app],
    };
  });
  const own = connectors
    .filter((connector) => !connector.catalogId)
    .map((connector): ConnectorItem => ({
      id: connector.id,
      name: connector.name,
      description: "",
      url: connector.url,
      browser: true,
      abilities: abilitiesOf(connector),
      status: "connected",
      route: connector.route,
      custom: true,
    }));
  return [...catalog, ...own];
}
