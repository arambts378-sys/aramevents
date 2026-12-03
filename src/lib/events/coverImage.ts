type Section = { type?: string; content?: { image?: unknown } | null };
type Page = { sections?: Section[] | null } | null | undefined;

const isUrl = (v: unknown): v is string => typeof v === 'string' && /^https?:\/\//i.test(v.trim());

function heroImage(page: Page): string | null {
  const sections = Array.isArray(page?.sections) ? page!.sections! : [];
  const hero = sections.find((s) => s?.type === 'hero' && isUrl(s.content?.image));
  return hero ? (hero.content!.image as string).trim() : null;
}

function anyImage(page: Page): string | null {
  const sections = Array.isArray(page?.sections) ? page!.sections! : [];
  const any = sections.find((s) => isUrl(s?.content?.image));
  return any ? (any.content!.image as string).trim() : null;
}

/**
 * The picture to show for an event in lists (Live Events, the dashboard, WhatsApp tickets).
 *
 * The flyer on the PUBLISHED event website wins: it is what the organizer changes when the poster
 * changes, so cards follow the website automatically. Then the flyer uploaded when the event was
 * created, then any other image on the website (published before draft).
 */
export function eventCoverImage(flyerUrl: string | null | undefined, website: unknown): string | null {
  const site = (website ?? null) as { published?: Page; draft?: Page } | null;
  return (
    heroImage(site?.published) ??
    (isUrl(flyerUrl) ? flyerUrl.trim() : null) ??
    anyImage(site?.published) ??
    heroImage(site?.draft) ??
    anyImage(site?.draft)
  );
}

/**
 * The short description to show for an event in lists: the "About" text on the PUBLISHED event
 * website (what the organizer keeps up to date), else the description saved with the event. Only
 * the first paragraph, on one line, so a card's two-line preview reads well.
 */
export function eventListingDescription(description: string | null | undefined, website: unknown): string | null {
  const site = (website ?? null) as { published?: { sections?: { type?: string; content?: { description?: unknown } | null }[] | null } } | null;
  const sections = Array.isArray(site?.published?.sections) ? site!.published!.sections! : [];
  const about = sections.find((s) => s?.type === 'about' && typeof s.content?.description === 'string' && s.content.description.trim());
  const text = (about ? (about.content!.description as string) : description ?? '').trim();
  if (!text) return null;
  const first = text.split(/\n\s*\n/)[0];
  return first.replace(/\s+/g, ' ').trim() || null;
}
