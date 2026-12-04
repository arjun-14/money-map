/** A page address as analytics may see it: without the id of anyone's Checkout Session. */
export function withoutSessionId(address: string): string {
  const url = new URL(address);
  url.searchParams.delete("session_id");
  return url.toString();
}
