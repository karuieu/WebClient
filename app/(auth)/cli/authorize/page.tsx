import type { ReactElement } from "react";
import { DeviceAuthorize } from "@/components/auth/DeviceAuthorize";
import { LOGIN_FOR_CLI_PATH } from "@/lib/account/afterLogin";

export default function CliAuthorizePage(): ReactElement {
  return <DeviceAuthorize app="cli" loginPath={LOGIN_FOR_CLI_PATH} />;
}
