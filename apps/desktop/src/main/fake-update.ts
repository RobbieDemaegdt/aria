/**
 * ARIA_FAKE_UPDATE=<version>[,<version>…] (a development build only: the UI tests and demos). GitHub has a release of
 * ARIA for each version, a pre-release when the version is one (`99.1.0-beta.1`: ARIA Preview's, D94), and each
 * installer is a few hundred KB made here. Nothing goes on the network: this fetch answers the latest release, the list of releases,
 * GitHub's redirect and the download itself, so Update now goes through all of its checks (D80). The installer is
 * never started (the hooks record it).
 */
import { createHash } from "node:crypto";
import {
  ARIA_LATEST_RELEASE_URL,
  ARIA_RELEASES_URL,
  compareSemver,
  installerNameFor,
  installerUrlFor,
  type FetchLike,
  type ReleasePackage,
} from "@aria/core";
import { isPrereleaseVersion } from "@aria/protocol";

/** ARIA_FAKE_UPDATE's own: a release whose installer doesn't match its checksum. */
export const FAKE_UPDATE_BAD_CHECKSUM = "bad-checksum";

interface FakeRelease {
  release: Record<string, unknown>;
  assetUrl: string;
  cdnUrl: string;
  bytes: Uint8Array;
}

function fakeRelease(version: string, mode?: string, pkg?: ReleasePackage): FakeRelease {
  const tagName = `v${version}`;
  const name = installerNameFor(version, pkg);
  const assetUrl = installerUrlFor(tagName, name);
  const cdnUrl = `https://release-assets.githubusercontent.com/github-production-release-asset/fake/${name}`;
  const bytes = new TextEncoder().encode(`ARIA v${version}: not a real installer.\n`.repeat(8192));
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const release = {
    tag_name: tagName,
    name: `ARIA ${tagName}`,
    body: "A release made up for a test: nothing in it is real.",
    html_url: `https://github.com/RobbieDemaegdt/aria/releases/tag/${tagName}`,
    draft: false,
    prerelease: isPrereleaseVersion(version),
    published_at: "2026-11-28T09:00:00Z",
    assets: [
      {
        name,
        browser_download_url: assetUrl,
        size: bytes.byteLength,
        digest: `sha256:${mode === FAKE_UPDATE_BAD_CHECKSUM ? "0".repeat(64) : sha256}`,
      },
    ],
  };
  return { release, assetUrl, cdnUrl, bytes };
}

/** In pieces, so the window has progress to show. */
function slowBody(bytes: Uint8Array): ReadableStream<Uint8Array> {
  const piece = Math.ceil(bytes.byteLength / 20);
  let at = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (at >= bytes.byteLength) {
        controller.close();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
      controller.enqueue(bytes.subarray(at, at + piece));
      at += piece;
    },
  });
}

export function fakeUpdateFetch(versions: readonly string[], mode?: string, pkg?: ReleasePackage): FetchLike {
  // Newest first, as GitHub lists them.
  const releases = [...versions].sort((a, b) => compareSemver(b, a)).map((version) => fakeRelease(version, mode, pkg));
  // GitHub's latest release is never a pre-release; with none but pre-releases there is no latest (404).
  const latest = releases.find((r) => r.release.prerelease !== true);
  return async (input) => {
    const url = String(input);
    if (url === ARIA_LATEST_RELEASE_URL) return latest ? Response.json(latest.release) : Response.json({ message: "Not Found" }, { status: 404 });
    if (url === ARIA_RELEASES_URL) return Response.json(releases.map((r) => r.release));
    for (const r of releases) {
      if (url === r.assetUrl) return new Response(null, { status: 302, headers: { location: r.cdnUrl } });
      if (url === r.cdnUrl) return new Response(slowBody(r.bytes), { headers: { "content-length": String(r.bytes.byteLength) } });
    }
    return new Response(null, { status: 404 });
  };
}
