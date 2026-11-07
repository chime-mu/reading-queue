// Which app the browser is running. The version is the content of the files in
// public/: a rebuild that changes nothing the browser loads is not a new
// version, and one that does is. The server stamps it onto the asset URLs in
// index.html, so a reload fetches fresh files rather than cached ones, and
// reports it in /api/state. The client reads the stamp off its own script URL,
// compares the two on every home load, and offers a reload when it is behind.

export const VERSIONED_FILES = ["index.html", "app.js", "style.css"];

/** A short hash of the files the browser loads. */
export async function assetVersion(dir: string, files: string[] = VERSIONED_FILES): Promise<string> {
  const h = new Bun.CryptoHasher("sha256");
  for (const f of files) h.update(await Bun.file(`${dir}/${f}`).arrayBuffer());
  return h.digest("hex").slice(0, 12);
}

/** Add `?v=<version>` to every local script and stylesheet URL in the page. */
export function stampVersion(html: string, version: string): string {
  if (!version) return html;
  return html.replace(/\b(src|href)="(\/[^"?#]+\.(?:js|css))"/g, `$1="$2?v=${version}"`);
}
