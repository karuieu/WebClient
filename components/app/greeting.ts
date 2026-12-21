import { type Costume, incognitoCostumes } from "@/components/kit/icons";

export type Greeting = { lead: string; end: "." | "?"; returning?: boolean };
export type GreetingMoment = "morning" | "work" | "weekend" | "evening" | "night" | "any";

const phrases: Record<GreetingMoment, Greeting[]> = {
  morning: [
    { lead: "How did you sleep", end: "?" },
    { lead: "What's first today", end: "?" },
  ],
  work: [
    { lead: "What are you working on", end: "?" },
    { lead: "How's work going", end: "?" },
  ],
  weekend: [{ lead: "Slow weekend", end: "?" }],
  evening: [
    { lead: "How was your day", end: "?" },
    { lead: "How did today go", end: "?" },
  ],
  night: [
    { lead: "Can't sleep", end: "?" },
    { lead: "Still up", end: "?" },
  ],
  any: [
    { lead: "How are you", end: "?" },
    { lead: "Good to see you", end: "." },
    { lead: "What's on your mind", end: "?" },
    { lead: "What's new", end: "?" },
    { lead: "I'm here to help", end: "." },
    { lead: "I'm glad you're back", end: ".", returning: true },
  ],
};

export type IncognitoGreeting = readonly [string, string];

export const incognitoGreetings: IncognitoGreeting[] = [
  ["Just passing through,", "stranger?"],
  ["Nice to meet you,", "stranger."],
  ["You want to talk,", "stranger?"],
  ["Can I help you,", "stranger?"],
  ["What'll it be,", "stranger?"],
  ["New in town,", "stranger?"],
  ["What brings you here,", "stranger?"],
];

const halloweenPhrases: Record<GreetingMoment, Greeting[]> = {
  morning: [
    { lead: "Rough night", end: "?" },
    { lead: "Still in costume", end: "?" },
  ],
  work: [{ lead: "Haunting the office", end: "?" }],
  weekend: [{ lead: "Out haunting", end: "?" }],
  evening: [
    { lead: "Trick or treat", end: "?" },
    { lead: "Out after dark", end: "?" },
  ],
  night: [
    { lead: "Up past midnight", end: "?" },
    { lead: "Out with the bats", end: "?" },
  ],
  any: [
    { lead: "Boo", end: "." },
    { lead: "Nice costume", end: "." },
    { lead: "Back from the dead", end: "?", returning: true },
  ],
};

const halloweenStrangerPhrases: Record<GreetingMoment, Greeting[]> = {
  morning: [
    { lead: "Rough night", end: "?" },
    { lead: "Still in costume", end: "?" },
  ],
  work: [{ lead: "Haunting the office", end: "?" }],
  weekend: [{ lead: "Out haunting", end: "?" }],
  evening: [
    { lead: "Trick or treat", end: "?" },
    { lead: "Out after dark", end: "?" },
    { lead: "Who's knocking", end: "?" },
  ],
  night: [
    { lead: "Up past midnight", end: "?" },
    { lead: "Out with the bats", end: "?" },
    { lead: "Back from the dead", end: "?" },
  ],
  any: [
    { lead: "Who goes there", end: "?" },
    { lead: "Nice costume", end: "." },
    { lead: "Lost your way", end: "?" },
    { lead: "Love the disguise", end: "." },
  ],
};

type GreetingOptions = {
  date?: Date;
  moment?: GreetingMoment;
  random?: () => number;
  halloween?: boolean;
};

export function pickIncognitoGreeting({
  date = new Date(),
  moment,
  random = Math.random,
  halloween = false,
}: GreetingOptions = {}): IncognitoGreeting {
  if (!halloween) return incognitoGreetings[Math.floor(random() * incognitoGreetings.length)];
  const greeting = pickFrom(halloweenStrangerPhrases, { date, moment, returning: false, random });
  return [`${greeting.lead},`, `stranger${greeting.end}`];
}

const HALLOWEEN_FIRST_DAY = 20;

export function isHalloweenSeason(date: Date = new Date()): boolean {
  return date.getMonth() === 9 && date.getDate() >= HALLOWEEN_FIRST_DAY;
}

const costumes = Object.keys(incognitoCostumes) as Costume[];

export function pickCostume(random: () => number = Math.random): Costume {
  return costumes[Math.floor(random() * costumes.length)];
}

function momentFor(date: Date): GreetingMoment {
  const hour = date.getHours();
  const isWeekday = date.getDay() > 0 && date.getDay() < 6;
  if (hour >= 22 || hour < 5) return "night";
  if (!isWeekday && hour >= 10 && hour < 17) return "weekend";
  if (hour < 12) return isWeekday && hour >= 9 ? "work" : "morning";
  if (hour < 17) return "work";
  return "evening";
}

type PickOptions = { date: Date; moment?: GreetingMoment; returning: boolean; random: () => number };

function pickFrom(
  book: Record<GreetingMoment, Greeting[]>,
  { date, moment, returning, random }: PickOptions,
): Greeting {
  const chosenMoment = moment ?? (random() < 0.6 ? momentFor(date) : "any");
  const pool = book[chosenMoment].filter((greeting) => returning || !greeting.returning);
  return pool[Math.floor(random() * pool.length)];
}

type ReturningGreetingOptions = GreetingOptions & { returning?: boolean };

export function pickGreeting({
  date = new Date(),
  moment,
  returning = false,
  random = Math.random,
  halloween = false,
}: ReturningGreetingOptions = {}): Greeting {
  return pickFrom(halloween ? halloweenPhrases : phrases, { date, moment, returning, random });
}
