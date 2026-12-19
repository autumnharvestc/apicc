import { describe, expect, it } from "vitest";
import { parseContractOpenapi } from "../../../../../packages/core/src/import/contractOpenapi.js";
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
    ["REQUEST_FILE_NOT_BOUND", "重新选择文件"],
    ["REQUEST_BODY_MEDIA_TYPE_UNSUPPORTED", "二进制"],
    ["REQUEST_BODY_SCHEMA_UNREPRESENTED", "结构"],
    ["REQUEST_BODY_MEDIA_TYPE_UNREPRESENTED", "一种媒体类型"],
    ["REQUEST_BODY_MEDIA_FIELD_UNSUPPORTED", "媒体字段"],
    ["REQUEST_BODY_FIELD_UNSUPPORTED", "正文字段"],
    ["REQUEST_BODY_REFERENCE_UNSUPPORTED", "引用"],
    ["REQUEST_BODY_UNSUPPORTED", "对象"],
    ["PARAMETER_FIELD_UNSUPPORTED", "参数字段"],
  ])("导入与同步时给 %s 显示具体原因，保留英文原文", (code, hint) => {
    const issue = { code, message: "Import message" };
    expect(schemaDiagnosticText(issue, "zh-CN")).toContain(hint);
    expect(schemaDiagnosticText(issue, "en")).toBe(issue.message);
  });
  it("Swagger 2.0 后处理的正文参数覆盖先前参数，提示与导入结果一致", () => {
    const result = parseContractOpenapi({
      swagger: "2.0",
      paths: { "/two": { post: {
        parameters: [
          { in: "body", name: "first", schema: { type: "string" } },
          { in: "body", name: "second", schema: { type: "integer" } },
        ],
        responses: { 200: { description: "OK" } },
      } } },
    });
    expect(result.project.collections[0]!.apis[0]!.contract.request).toMatchObject({ body: { schema: { type: "integer" } } });
    const diagnostic = result.diagnostics.find(item => item.code === "REQUEST_BODY_PARAMETER_DUPLICATE")!;
    const issue = { code: diagnostic.code, message: diagnostic.reason };
    expect(schemaDiagnosticText(issue, "zh-CN")).toContain("此参数已覆盖先前的正文参数");
    expect(schemaDiagnosticText(issue, "en")).toBe(issue.message);
  });
  it("外部引用只翻译已知的请求体提示，未知诊断保持原有处理", () => {
    const code = "OPENAPI_EXTERNAL_REFERENCE_UNSUPPORTED";
    const message = "Request body references are not expanded or fetched.";
    expect(schemaDiagnosticText({ code, message }, "zh-CN")).toContain("请求体引用");
    expect(schemaDiagnosticText({ code, message }, "en")).toBe(message);
    expect(schemaDiagnosticText({ code, message: "Other reference" }, "zh-CN")).toBeUndefined();
    expect(schemaDiagnosticText({ code: "REQUEST_BODY_CUSTOM", message }, "zh-CN")).toBeUndefined();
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
