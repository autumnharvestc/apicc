import { describe, expect, it } from "vitest";
import { exportDiagnosticText } from "../../../src/shared/openapiDiagnostic.js";
import { schemaDiagnosticText } from "../../../src/renderer/src/schemaDiagnostic.js";
import { debugFailureText } from "../../../src/renderer/src/contractAssertionText.js";

describe("契约导入、导出及路径准备阶段的用户提示", () => {
  it.each([
    ["BODY_FIELD_ID_DUPLICATE", "标识"],
    ["BODY_FIELD_MISMATCH", "不一致"],
    ["UPLOAD_RULES_OMITTED", "上传"],
    ["XML_PATHS_OMITTED", "XML"],
  ])("本地与在线共用的 %s 说明", (key, hint) => {
    const issue = { code: "OPENAPI_" + key, message: "Details" };
    expect(exportDiagnosticText(issue, true)).toContain(hint);
    expect(exportDiagnosticText(issue, false)).toBe(issue.message);
  });
  it("导入和外部规范同步解释多部分编码的限制", () => {
    const issue = { code: "FORM_ENCODING_UNSUPPORTED", message: "Source message" };
    expect(schemaDiagnosticText(issue, "zh-CN")).toContain("媒体类型");
    expect(schemaDiagnosticText(issue, "en")).toBe(issue.message);
  });
  it.each([
    ["The request address contains an unresolved variable.", "变量"],
    ["A required path parameter has no value.", "路径参数"],
    ["The request path contains a segment that URL normalization would remove.", "规范化"],
    ["The request base URL is invalid.", "基础地址"],
    ["The request has unresolved asset dependencies.", "项目资产"],
  ])("展示请求未发送的原因 %s", (reason, hint) => {
    expect(debugFailureText(reason, "zh-CN")).toContain(hint);
    expect(debugFailureText(reason, "en")).toBe(reason);
    expect(debugFailureText("user " + reason, "zh-CN")).toBe("user " + reason);
  });
});
