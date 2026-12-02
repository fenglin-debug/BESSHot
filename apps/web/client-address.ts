// Which address the api is told about. A reverse proxy's X-Forwarded-For is believed only when this
// process was asked to trust a proxy AND the TCP peer is loopback or a private network (Caddy on the
// compose network, or nginx on the host). A visitor who can open the port directly cannot name an address.

function ipv4Trusted(address: string): boolean {
  const parts = address.split(".");
  if (parts.length !== 4) return false;
  const n = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  if (n.some((v) => v < 0 || v > 255)) return false;
  const a = n[0]!;
  const b = n[1]!;
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

export function isTrustedProxyPeer(remote: string | undefined): boolean {
  if (!remote) return false;
  let ip = remote.toLowerCase().split("%")[0] ?? "";
  if (ip.startsWith("::ffff:")) ip = ip.slice("::ffff:".length);
  if (ip === "::1" || ip === "127.0.0.1") return true;
  if (ipv4Trusted(ip)) return true;
  const head = ip.split(":")[0] ?? "";
  const group = /^[0-9a-f]{1,4}$/.test(head) ? Number.parseInt(head, 16) : NaN;
  // Unique-local (fc00::/7) and link-local (fe80::/10). The first group holds those bits.
  return group >= 0xfc00 && group <= 0xfdff || group >= 0xfe80 && group <= 0xfebf;
}

export function clientAddress(remote: string | undefined, forwardedHeader: string | string[] | undefined, trustProxy: boolean): string {
  const raw = Array.isArray(forwardedHeader) ? forwardedHeader.join(",") : String(forwardedHeader ?? "");
  const forwarded = raw.split(",").map((v) => v.trim()).filter(Boolean);
  if (trustProxy && isTrustedProxyPeer(remote) && forwarded.length) return forwarded[forwarded.length - 1]!;
  return remote ?? "";
}
