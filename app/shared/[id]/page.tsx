import type { Metadata } from "next";
import { SharedChatReader } from "@/components/wired/SharedChatReader";

const TITLE = "Shared chat · Karui";
const DESCRIPTION = "Someone shared an AI chat with you. It opens only with the whole link.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  robots: { index: false, follow: false },
  referrer: "no-referrer",
  openGraph: { type: "website", siteName: "Karui", title: TITLE, description: DESCRIPTION },
  twitter: { card: "summary", title: TITLE, description: DESCRIPTION },
};

export default async function SharedChatPage({ params }: { params: Promise<{ id: string }> }): Promise<React.JSX.Element> {
  const { id } = await params;
  return <SharedChatReader shareId={id} />;
}
