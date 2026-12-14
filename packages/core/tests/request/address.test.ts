import { describe, expect, it } from "vitest";
import { ApiRequestSchema } from "../../src/contract/request.js";
import { formatRequestAddress, parseRequestAddress, validateRequestAddress } from "../../src/request/address.js";

describe("request address editing", () => {
  it("round-trips templates, encoded literals and ordered query rows through the persisted request", () => {
    const url = "{{fixtureOrigin}}/echo/{{item}}/%2F/%23/%7B%7Bitem%7D%7D?tag=a&tag=&q={{item}}&literal=%7B%7Bitem%7D%7D&plus=%2B&text=hello+world";
    const parsed = parseRequestAddress(url, "http", "full");
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed).toMatchObject({
      baseUrl: "{{fixtureOrigin}}", path: "/echo/{{item}}/%2F/%23/%7B%7Bitem%7D%7D", hasQuery: true,
    });
    expect(parsed.query.map(row => [row.name, row.value])).toEqual([
      ["tag", "a"], ["tag", ""], ["q", "{{item}}"], ["literal", "\\{{item}}"], ["plus", "+"], ["text", "hello world"],
    ]);
    expect(new Set(parsed.query.map(row => row.id)).size).toBe(6);
    const saved = ApiRequestSchema.parse({
      protocol: "http", method: "GET", baseUrl: parsed.baseUrl, path: parsed.path,
      query: parsed.query, pathParams: [], headers: [], cookies: [],
    });
    expect(formatRequestAddress(saved)).toBe(url.replace("hello+world", "hello%20world"));
    saved.query[0]!.enabled = false;
    saved.query[1]!.value = "A&B + 意";
    expect(formatRequestAddress(saved)).toContain("?tag=A%26B%20%2B%20%E6%84%8F&q={{item}}");
  });

  it("splits a pasted path or absolute address without inventing a base URL for a path", () => {
    const path = parseRequestAddress("/中文/{id}?x=a%26b%3D1&x=two?ok");
    expect(path).toMatchObject({
      ok: true, path: "/中文/{id}", hasQuery: true, query: [{ name: "x", value: "a&b=1" }, { name: "x", value: "two?ok" }],
    });
    expect(path).not.toHaveProperty("baseUrl");
    expect(parseRequestAddress("https://{{host}}:{{port}}/one/{{ item }}")).toEqual({
      ok: true, baseUrl: "https://{{host}}:{{port}}", path: "/one/{{ item }}", hasQuery: false, query: [],
    });
    expect(parseRequestAddress("wss://[::1]:8081", "websocket", "full")).toMatchObject({
      ok: true, baseUrl: "wss://[::1]:8081", path: "/",
    });
  });

  it.each([
    ["https://host/a/../changed", "dotSegment"], ["https://host/%2e./changed", "dotSegment"],
    ["https://host/a#fragment", "fragment"], ["/a#", "fragment"], ["//other.test/a", "path"],
    ["/a\\b", "path"], ["https://host//path", "path"], ["https://u:p@host/a", "baseUrl"],
    ["https:///missing", "baseUrl"], ["ftp://host/path", "baseUrl"], ["ws://host/path", "baseUrl"],
    ["/path?=1", "query"], ["/path?q=%FF", "query"], ["/a%zz", "path"],
    ["/{{unclosed", "template"], ["/path?v={{bad name}}", "template"],
  ])("rejects %s before URL normalization", (value, error) => {
    expect(parseRequestAddress(value)).toEqual({ ok: false, error });
  });

  it("distinguishes incomplete URLs from environment-relative requests and validates stored addresses", () => {
    expect(parseRequestAddress("/relative", "http", "full")).toEqual({ ok: false, error: "baseUrl" });
    const request = { protocol: "http" as const, baseUrl: "", path: "/{{item}}" };
    expect(validateRequestAddress(request)).toBeUndefined();
    expect(validateRequestAddress({ ...request, baseUrl: "{{baseUrl}}/v1" })).toBeUndefined();
    expect(validateRequestAddress({ ...request, path: "/old?x=1" })).toBe("queryInPath");
    expect(validateRequestAddress({ ...request, path: "https://other.test" })).toBe("path");
    expect(validateRequestAddress({ ...request, baseUrl: "https://host/a/../b" })).toBe("dotSegment");
    expect(validateRequestAddress({ ...request, baseUrl: "https://host?x=1" })).toBe("baseUrl");
    expect(validateRequestAddress({ ...request, baseUrl: "bad" })).toBe("baseUrl");
    expect(validateRequestAddress({ ...request, baseUrl: "https://host", protocol: "websocket" })).toBe("baseUrl");
  });
});
