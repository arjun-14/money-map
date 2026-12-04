/** A page address as analytics may see it: without the id of anyone's Checkout Session. */
export function withoutSessionId(address: string): string {
  const url = new URL(address);
  url.searchParams.delete("session_id");
  return url.toString();
}

const SWITCHED_OFF = "moneymap:not-counted";

type Memory = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * Whether this view belongs in the numbers. Automated browsers never do. A person can leave their own browser
 * out by opening any page with `?count=off`, and bring it back with `?count=on`.
 */
export function counted(address: string, memory: Memory, automated: boolean): boolean {
  if (automated) return false;
  const choice = new URL(address).searchParams.get("count");
  try {
    if (choice === "off") memory.setItem(SWITCHED_OFF, "yes");
    if (choice === "on") memory.removeItem(SWITCHED_OFF);
    return memory.getItem(SWITCHED_OFF) === null;
  } catch {
    return choice !== "off"; // a browser that keeps nothing can only be left out one view at a time
  }
}
