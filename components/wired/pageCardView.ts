import type { PageCardData } from "@/components/app/chat/PageCard";
import type { CardImages } from "@/components/wired/messageView";
import type { PageCard } from "@/lib/messages/pageCard";

const dayLabel = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
const dateLabel = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

function asOfLabel(asOf: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(asOf)) return dateLabel.format(new Date(`${asOf}T00:00:00Z`));
  const at = new Date(asOf);
  return Number.isNaN(at.getTime()) ? "" : `updated ${at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

function cardImageView(address: string | undefined, images: CardImages): PageCardData["image"] {
  const image = address ? (images.get(address) ?? { state: "loading" as const }) : undefined;
  return image?.state === "failed" ? undefined : image;
}

export function pageCardView(card: PageCard, images: CardImages): PageCardData {
  const { weather, exchange } = card;
  return {
    title: card.title,
    description: card.description,
    image: cardImageView(card.image, images),
    photos: card.photos?.flatMap(({ caption, image }) => {
      const view = cardImageView(image, images);
      return view ? [{ caption, image: view }] : [];
    }),
    source: card.source,
    asOf: card.asOf && (asOfLabel(card.asOf) || undefined),
    exchange,
    weather: weather && {
      icon: weather.icon,
      temperature: `${weather.temperature}°`,
      condition: weather.condition.charAt(0).toUpperCase() + weather.condition.slice(1),
      days: weather.days.map((day) => ({
        label: dayLabel.format(new Date(`${day.date}T12:00:00Z`)),
        icon: day.icon,
        high: `${day.high}°`,
        low: `${day.low}°`,
      })),
    },
  };
}
