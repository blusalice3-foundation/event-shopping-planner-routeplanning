/**
 * Decides whether an item's URL is shown as a link, and what the link opens.
 * The URL is text the user typed, a sheet supplied, or (in a shared event)
 * another person's device sent: nothing checks it before it is stored, so the
 * decision is made here, in one place, for every screen that shows it.
 *
 * - `http:` and `https:`: the link opens the URL as it is.
 * - No scheme (`example.com/page`): `https://` is put in front.
 * - `//example.com/page`: the link opens it as it is (the browser adds the
 *   scheme of the app, which is `https:`).
 * - Any other scheme (`javascript:`, `data:`, `file:`, `mailto:` and so on):
 *   no link. The URL stays readable where the item is edited.
 */
export function externalUrlHref(
  url: string | null | undefined,
): string | undefined {
  const trimmed = url?.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("//")) return trimmed;
  const scheme = /^([a-z][a-z\d+.-]*):/iu.exec(trimmed)?.[1]?.toLowerCase();
  if (scheme === undefined) return `https://${trimmed}`;
  return scheme === "http" || scheme === "https" ? trimmed : undefined;
}
