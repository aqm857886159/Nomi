const DOWNLOAD_PAGE_URL = "https://nomiaqm.com/";
const RELEASES_URL = "https://github.com/aqm857886159/Nomi/releases";
/** 发布页上每一版都用这几个固定文件名（官网下载按钮指的也是它们：`scripts/marketing/downloads.mjs`）。 */
const INSTALLERS: Readonly<Record<string, string>> = {
  "darwin-arm64": "Nomi-mac-arm64.dmg",
  "darwin-x64": "Nomi-mac-intel.dmg",
  "win32-x64": "Nomi-windows-setup.exe",
};

/** 某一版的安装包；没有对得上的包就去那一版的发布页自己挑。 */
export function buildRollbackUrl(version: string, platform: NodeJS.Platform, arch: string): string {
  const installer = INSTALLERS[`${platform}-${arch}`];
  return installer ? `${RELEASES_URL}/download/v${version}/${installer}` : `${RELEASES_URL}/tag/v${version}`;
}

export function buildDownloadPageUrl(platform: NodeJS.Platform, arch: string): string {
  const url = new URL(DOWNLOAD_PAGE_URL);
  url.searchParams.set("download", "1");
  url.searchParams.set("source", "app-update");
  url.searchParams.set("platform", platform);
  url.searchParams.set("arch", arch);
  return url.toString();
}
