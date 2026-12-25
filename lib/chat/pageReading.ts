import { accountSettingKey } from "@/lib/account/session";

const STORAGE_KEY = "karui_pages_ask";

export function getPagesAskFirst(): boolean {
  try {
    return window.localStorage.getItem(accountSettingKey(STORAGE_KEY)) === "1";
  } catch {
    return false;
  }
}

export function setPagesAskFirst(ask: boolean): void {
  try {
    window.localStorage.setItem(accountSettingKey(STORAGE_KEY), ask ? "1" : "0");
  } catch {}
}
