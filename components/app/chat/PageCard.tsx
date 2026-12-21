import * as React from "react";
import Image from "next/image";
import {
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudShowers,
  CloudSleet,
  CloudSnow,
  CloudSun,
  Moon,
  Sun,
} from "@/components/kit/icons";
import { AttachmentViewer, type ViewerAttachment } from "@/components/app/chat/AttachmentViewer";
import { cx } from "@/lib/ui/cx";
import { domainOf } from "@/components/app/chat/Processing";

const ICONS = {
  clear: Sun,
  "clear-night": Moon,
  "partly-cloudy": CloudSun,
  cloudy: Cloud,
  fog: CloudFog,
  rain: CloudRain,
  showers: CloudShowers,
  sleet: CloudSleet,
  snow: CloudSnow,
  thunder: CloudLightning,
} as const;

type CardIcon = keyof typeof ICONS;

export type WeatherDay = { label: string; icon: CardIcon; high: string; low: string };

type WeatherData = { icon: CardIcon; temperature: string; condition: string; days: WeatherDay[] };

type ExchangeData = { amount: string; result: string; rates: string[] };

type CardImage = { state: "loading" } | { state: "shown"; src: string };

type CardPhoto = { caption: string; image: CardImage };

export type PageCardData = {
  title: string;
  description?: string;
  image?: CardImage;
  photos?: CardPhoto[];
  exchange?: ExchangeData;
  weather?: WeatherData;
  source?: string;
  asOf?: string;
};

const bigFigure = "text-[30px] font-medium leading-tight tracking-[-0.03em] tabular-nums";

interface CardFrameProps {
  url: string;
  card: PageCardData;
  lead?: React.ReactNode;
  aside?: React.ReactNode;
  children?: React.ReactNode;
  linkTitleOnly?: boolean;
}

function CardFrame({
  url,
  card,
  lead,
  aside,
  children,
  linkTitleOnly = false,
}: CardFrameProps) {
  const titleClass = "block truncate text-[14.5px] font-medium tracking-[-0.01em]";
  const title = linkTitleOnly ? (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={cx(
        titleClass,
        "underline decoration-transparent underline-offset-[3px] transition-colors duration-150 hover:decoration-line-strong",
      )}
    >
      {card.title}
    </a>
  ) : (
    <span className={titleClass}>{card.title}</span>
  );
  const source = [card.source ?? domainOf(url), card.asOf].filter(Boolean).join(" · ");
  const content = (
    <>
      <span className="flex min-h-[4.375rem] flex-wrap items-center justify-between gap-x-8 gap-y-4">
        <span className="flex min-w-0 flex-1 basis-56 items-center gap-4">
          {lead}
          <span className="min-w-0">
            {title}
            {children}
          </span>
        </span>
        {aside}
      </span>
      <span className="block truncate font-mono text-[11.5px] text-muted">
        {source}
      </span>
    </>
  );
  const frame = "flex flex-col justify-between gap-3 rounded-2xl border border-line bg-elevated p-4";
  if (linkTitleOnly) return <div className={frame}>{content}</div>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={cx(frame, "transition-colors duration-150 hover:border-line-strong")}
    >
      {content}
    </a>
  );
}

function WeatherDays({ days }: { days: WeatherDay[] }) {
  return (
    <span className="flex">
      {days.map((day) => {
        const DayIcon = ICONS[day.icon];
        return (
          <span
            key={day.label}
            className="flex w-14 flex-col items-center gap-1.5 border-l border-line first:border-l-0"
          >
            <span className="font-mono text-[11.5px] text-muted">{day.label}</span>
            <DayIcon className="size-5 text-fg" />
            <span className="text-[13.5px] font-medium tabular-nums">
              {day.high}
              <span className="ml-1 font-normal text-muted">{day.low}</span>
            </span>
          </span>
        );
      })}
    </span>
  );
}

function Rates({ rates }: { rates: string[] }) {
  return (
    <span className="flex flex-col gap-1.5 border-l border-line pl-5">
      {rates.map((rate) => (
        <span key={rate} className="font-mono text-[12.5px] tabular-nums text-fg/85">
          {rate}
        </span>
      ))}
    </span>
  );
}

function PageImage({ image }: { image: NonNullable<PageCardData["image"]> }) {
  return (
    <span
      aria-hidden="true"
      className="relative size-16 shrink-0 overflow-hidden rounded-lg border border-line bg-surface"
    >
      {image.state === "shown" && <Image src={image.src} alt="" fill unoptimized className="object-cover" />}
    </span>
  );
}

function Photos({ photos }: { photos: CardPhoto[] }) {
  const [open, setOpen] = React.useState<number | null>(null);
  const viewable: ViewerAttachment[] = photos.flatMap(({ caption, image }) => {
    return image.state === "shown" ? [{ kind: "image" as const, name: caption, src: image.src }] : [];
  });
  let shown = 0;
  return (
    <span className="-m-1 flex max-w-full gap-2 overflow-x-auto p-1 [scrollbar-width:none]">
      {photos.map(({ caption, image }, i) => {
        if (image.state !== "shown") {
          return (
            <span
              key={i}
              aria-hidden="true"
              className="size-[4.375rem] shrink-0 rounded-lg border border-line bg-surface"
            />
          );
        }
        const index = shown++;
        return (
          <button
            key={i}
            type="button"
            onClick={() => setOpen(index)}
            aria-label={`Open ${caption}`}
            title={caption}
            className="relative size-[4.375rem] shrink-0 cursor-pointer overflow-hidden rounded-lg border border-line bg-surface transition-[filter] duration-150 hover:brightness-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fg"
          >
            <Image src={image.src} alt="" fill unoptimized className="object-cover" />
          </button>
        );
      })}
      <AttachmentViewer
        attachments={viewable}
        index={open}
        onIndexChange={setOpen}
        onClose={() => setOpen(null)}
      />
    </span>
  );
}

export function PageCard({ url, card }: { url: string; card: PageCardData }): React.JSX.Element {
  const { weather, exchange, image, photos } = card;
  if (photos?.length) {
    return (
      <CardFrame url={url} card={card} aside={<Photos photos={photos} />} linkTitleOnly>
        {card.description && (
          <span className="mt-0.5 block truncate text-[13.5px] text-muted">{card.description}</span>
        )}
      </CardFrame>
    );
  }
  if (weather) {
    const Now = ICONS[weather.icon];
    return (
      <CardFrame
        url={url}
        card={card}
        lead={<Now className="size-11 text-fg" />}
        aside={<WeatherDays days={weather.days} />}
      >
        <span className="flex items-baseline gap-2.5">
          <span className={bigFigure}>{weather.temperature}</span>
          <span className="text-[13.5px] text-muted">{weather.condition}</span>
        </span>
      </CardFrame>
    );
  }
  if (exchange) {
    return (
      <CardFrame url={url} card={card} aside={<Rates rates={exchange.rates} />}>
        <span className="mt-1 flex flex-wrap items-baseline gap-x-3">
          <span className={bigFigure}>{exchange.result}</span>
          <span className="text-[13.5px] text-muted tabular-nums">for {exchange.amount}</span>
        </span>
      </CardFrame>
    );
  }
  return (
    <CardFrame url={url} card={card} aside={image && <PageImage image={image} />}>
      {card.description && (
        <span className="mt-1 line-clamp-2 text-[13.5px] leading-relaxed text-muted">{card.description}</span>
      )}
    </CardFrame>
  );
}
