// 更新从哪儿来：先问我们自己的域名，不通就问 GitHub。两边的地址形状一样（官网那头见 worker/releaseFeed.ts），
// 说的是同一版、同一份 SHA-512，换的只是来源。推不推给这台电脑、放量轮没轮到、下下来的对不对，都还是库自己判。
import type { AppUpdater } from "electron-updater";
import { GitHubProvider } from "electron-updater/out/providers/GitHubProvider";
import { Provider } from "electron-updater/out/providers/Provider";
import { CancellationToken } from "electron-updater/out/types";
import { logWarn } from "../logging/logger";

const GITHUB = { provider: "github", owner: "aqm857886159", repo: "Nomi" } as const;

// 库自己的超时在 Electron 里不生效（它等的 socket 事件 Electron 不发），对方接了不回话会一直等下去，所以由我们限时。
// 我们的域名后面还有 GitHub 可问，少等一会儿；GitHub 是最后一处，按库原来想要的 60 秒。
const PLACES = {
  own: { source: { ...GITHUB, host: "nomiaqm.com" }, answerMs: 15_000, silenceMs: 30_000 },
  github: { source: GITHUB, answerMs: 60_000, silenceMs: 60_000 },
};

type Release = Awaited<ReturnType<GitHubProvider["getLatestVersion"]>>;
type Place = { source: ConstructorParameters<typeof GitHubProvider>[0]; answerMs: number; silenceMs: number };

export type UpdateSources = {
  /** 下载查到的那一版：先从我们的域名；连不上、给的不对、没了动静，就从 GitHub 从头下同一份。收回了的那一版不再换地方下。 */
  download: (isWithdrawn: () => boolean) => Promise<void>;
};

export function connectUpdateSources(updater: AppUpdater, { own, github }: { own: Place; github: Place } = PLACES): UpdateSources {
  let downloadFromGitHub = false;

  class OwnDomainFirst extends Provider<Release> {
    private readonly own: GitHubProvider;
    private readonly github: GitHubProvider;

    constructor(_options: unknown, ...rest: [AppUpdater, ConstructorParameters<typeof GitHubProvider>[2]]) {
      super(rest[1]);
      this.own = new GitHubProvider(own.source, ...rest);
      this.github = new GitHubProvider(github.source, ...rest);
    }

    override setRequestHeaders(headers: Parameters<GitHubProvider["setRequestHeaders"]>[0]): void {
      this.own.setRequestHeaders(headers);
      this.github.setRequestHeaders(headers);
    }

    async getLatestVersion(): Promise<Release> {
      try {
        return await within(own.answerMs, this.askOwnDomain());
      } catch (error) {
        logWarn("update", "update-own-domain-check-failed", undefined, error);
        return within(github.answerMs, this.github.getLatestVersion());
      }
    }

    /** 答得出来还不算：版本对得上、有文件、有校验和，才算一份能用的说明。 */
    private async askOwnDomain(): Promise<Release> {
      const release = await this.own.getLatestVersion();
      if (release.tag !== `v${release.version}`) throw new Error(`update info does not match its release: ${release.tag} / ${release.version}`);
      this.own.resolveFiles(release);
      return release;
    }

    resolveFiles(release: Release): ReturnType<GitHubProvider["resolveFiles"]> {
      return (downloadFromGitHub ? this.github : this.own).resolveFiles(release);
    }
  }

  updater.setFeedURL({ provider: "custom", updateProvider: OwnDomainFirst });
  // 不拼差量，每次下整份：拼一次要发三百到六百多个小请求，会吃光官网每天的请求额度；最近两版实测，一版省一半多，一版只省 2%。
  updater.disableDifferentialDownload = true;

  const downloadFrom = async (place: Place): Promise<void> => {
    downloadFromGitHub = place === github;
    const cancellation = new CancellationToken();
    const silence = setTimeout(() => cancellation.cancel(), place.silenceMs);
    const heard = (): void => { silence.refresh(); };
    updater.on("download-progress", heard);
    try {
      await updater.downloadUpdate(cancellation);
    } catch (error) {
      throw cancellation.cancelled ? noAnswer(place.silenceMs) : error;
    } finally {
      clearTimeout(silence);
      updater.off("download-progress", heard);
    }
  };

  return {
    async download(isWithdrawn) {
      try {
        await downloadFrom(own);
      } catch (error) {
        if (isWithdrawn()) throw error;
        logWarn("update", "update-own-domain-download-failed", undefined, error);
        await downloadFrom(github);
      }
    },
  };
}

const noAnswer = (ms: number): Error => Object.assign(new Error(`no answer in ${ms} ms`), { code: "ETIMEDOUT" });

function within<T>(ms: number, answer: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(noAnswer(ms)), ms); });
  return Promise.race([answer, late]).finally(() => clearTimeout(timer));
}
