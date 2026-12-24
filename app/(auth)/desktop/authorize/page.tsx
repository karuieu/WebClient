import type { ReactElement } from "react";
import { DeviceAuthorize } from "@/components/auth/DeviceAuthorize";
import { LOGIN_FOR_DESKTOP_PATH } from "@/lib/account/afterLogin";

export default function DesktopAuthorizePage(): ReactElement {
  return <DeviceAuthorize app="desktop" loginPath={LOGIN_FOR_DESKTOP_PATH} />;
}
