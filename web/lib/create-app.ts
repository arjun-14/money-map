/** Create your own app: the live preview, the request, and the anonymous session that keeps visitors apart. */

export const STARTER_NAME = "TaskTide";
export const MAX_NAME = 30; // what the API accepts
export const SESSION_COOKIE = "mm_session";
const SESSION_PATTERN = /^mm_[A-Za-z0-9]{22}$/;
const DAY_SECONDS = 24 * 3600; // visitor data is deleted after 24 hours, so the cookie lasts as long

export type AppForm = { name: string; price: number; yearly: boolean };

/** What "Fill with an example" puts in the form, so a demo never starts from an empty one. */
export const EXAMPLE_APP: AppForm = { name: STARTER_NAME, price: 9, yearly: true };

const dollars = (n: number) => `$${n}`;
const nameOf = (raw: string) => raw.trim().slice(0, MAX_NAME) || STARTER_NAME;

/** What the pricing page will look like, before anything exists in Stripe. A year is ten months: two are free. */
export function previewFor({ name, price, yearly }: AppForm) {
  const shown = nameOf(name);
  return {
    name: shown,
    initial: shown.charAt(0).toUpperCase(),
    monthLabel: dollars(price),
    yearLabel: yearly ? dollars(price * 10) : null,
  };
}

/** The body for POST /apps. Money is integer cents; the API turns `yearly` into ten months' price. */
export function createAppRequest({ name, price, yearly }: AppForm) {
  return { name: nameOf(name), month: price * 100, yearly };
}

/** The short name the screens use in sentences: the demo's product is "SafePlate Pro", a visitor's is just their name. */
export const brandName = (productName: string) => (productName === "SafePlate Pro" ? "SafePlate" : productName);

export function newSessionId(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(22));
  return "mm_" + Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
}

export const isSessionId = (value: string | null | undefined): value is string => !!value && SESSION_PATTERN.test(value);

export function sessionFromCookie(cookieHeader: string): string | null {
  for (const part of cookieHeader.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === SESSION_COOKIE) {
      const value = rest.join("=");
      return SESSION_PATTERN.test(value) ? value : null;
    }
  }
  return null;
}

export const sessionCookie = (id: string) => `${SESSION_COOKIE}=${id}; path=/; max-age=${DAY_SECONDS}; samesite=lax`;
/** The app's name, kept in a cookie so the server can draw the sidebar's "Your app" box on the first paint. */
export const BRAND_COOKIE = "mm_brand";
export const brandCookie = (name: string) =>
  `${BRAND_COOKIE}=${encodeURIComponent(name)}; path=/; max-age=${DAY_SECONDS}; samesite=lax`;

export const clearedSessionCookie = () => `${SESSION_COOKIE}=; path=/; max-age=0; samesite=lax`;

/** "mm_7f3a": enough to recognise, short enough to read. */
export const shortSession = (id: string) => id.slice(0, 7);
