import { onSessionCleared } from "@/lib/account/session";

let skillToOpen: string | null = null;

onSessionCleared(() => {
  skillToOpen = null;
});

// The server holds a skill's name only encrypted, so the name goes to the skills page in memory, not in the address.
export function openSkillNext(name: string): void {
  skillToOpen = name;
}

export function takeSkillToOpen(): string | null {
  const name = skillToOpen;
  skillToOpen = null;
  return name;
}
