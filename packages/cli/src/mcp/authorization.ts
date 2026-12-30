import type { OAuthProfileHost, PreparedNetworkRun } from "@apitern/core";
import type { Command } from "commander";
import { browserGrant, type BrowserGrantOptions } from "./browserGrant.js";

export function registerOAuthAuthorization<T extends { host: OAuthProfileHost }>(
  oauth: Command,
  deps: BrowserGrantOptions,
  resolve: (path: string, env?: string) => Promise<T>,
  prepare: (context: T) => Promise<PreparedNetworkRun | undefined>,
  log: (line: string) => void,
): void {
  oauth.command("authorize")
    .description("通过系统浏览器完成 OAuth 授权码首次授权")
    .argument("<projectPath>", "项目完整 UUID 路径")
    .argument("<profileId>", "授权码配置 ID")
    .option("--env <environmentId>", "环境 UUID，省略表示项目级配置")
    .option("--port <number>", "已在身份提供方登记的本机回调端口，默认动态分配")
    .action(async (projectPath: string, profileId: string, opts: { env?: string; port?: string }) => {
      const context = await resolve(projectPath, opts.env);
      const summary = (await context.host.listProfiles()).find(item => item.profile.profileId === profileId);
      if (!summary) throw new Error("[OAUTH_PROFILE_NOT_FOUND] 未找到指定配置");
      const { flow, authorizationEndpoint, clientId, scope } = summary.profile;
      if (flow !== "authorization_code" || !authorizationEndpoint) {
        throw new Error("仅授权码模式支持浏览器授权，机器身份请使用 oauth acquire");
      }
      const network = await prepare(context);
      const port = opts.port === undefined ? 0 : /^[1-9][0-9]{3,4}$/.test(opts.port) ? Number(opts.port) : NaN;
      const result = await browserGrant(deps, "/oauth/callback", port, ({ redirectUri, challenge, state }) => {
        const url = new URL(authorizationEndpoint);
        for (const [key, value] of Object.entries({
          response_type: "code", client_id: clientId, redirect_uri: redirectUri, state,
          code_challenge: challenge, code_challenge_method: "S256",
        })) url.searchParams.set(key, value);
        if (scope) url.searchParams.set("scope", scope);
        return url;
      }, (grant, signal) => context.host.exchange(profileId, { type: "authorization_code", ...grant }, {
        signal, network, expectedConfigurationFingerprint: summary.configurationFingerprint,
      }));
      if (result.status !== "success") {
        const message = result.status === "partial_success" ? "部分凭据已写入，请先检查授权状态" : "授权未完成";
        throw new Error("[" + (result.errorCode ?? "OAUTH_TOKEN_REQUEST_FAILED") + "] " + message);
      }
      log("OAuth 授权已完成，凭据已写入安全存储");
    });
}
