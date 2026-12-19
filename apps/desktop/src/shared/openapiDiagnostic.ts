/** Keep Core paths and codes intact in both the native and the draft export review. */
const zhMessages: Record<string, string> = {
  SCOPE_EMPTY: "所选范围没有接口。",
  CONTRACT_MISSING: "当前快照缺少所选接口。",
  TITLE_EMPTY: "项目名称不能为空。",
  MODEL_DESCRIPTION_COMBINED: "模型说明与根 Schema 说明会合并。",
  PATH_METHOD_COLLISION: "多个接口使用了相同的路径和方法。",
  WEBSOCKET_UNSUPPORTED: "OpenAPI 的 HTTP 操作无法表示 WebSocket 消息。",
  SOAP_SEMANTICS_UNSUPPORTED: "无法保留 SOAP 专用行为。",
  GRAPHQL_SEMANTICS_UNSUPPORTED: "无法保留 GraphQL 操作语义。",
  PARAMETER_DISABLED_OMITTED: "已停用的请求参数不会导出。",
  PARAMETER_NAME_EMPTY: "参数名称不能为空。",
  PARAMETER_DUPLICATE: "同一位置的参数名称不能重复。",
  PATH_PARAMETER_REQUIRED: "OpenAPI 要求路径参数必填，导出时会改为必填。",
  PATH_PARAMETER_MISSING: "路径变量缺少对应的已启用参数。",
  PATH_PARAMETER_UNUSED: "路径中没有使用此参数。",
  PATH_VARIABLE_NORMALIZED: "双层大括号的变量会转为标准路径变量。",
  PATH_INVALID: "路径无法转换为 OpenAPI 路径模板。",
  PATH_VARIABLE_INVALID: "路径变量名无效。",
  PARAMETER_REFERENCE_INVALID: "参数引用缺失或类型不匹配。",
  PARAMETER_LOCATION_MISMATCH: "参数引用与所在位置不符。",
  BODY_FIELD_DISABLED_OMITTED: "已停用的表单字段不会导出。",
  BODY_FIELD_ID_DUPLICATE: "表单字段标识重复，请先修复重复项。",
  BODY_FIELD_MISMATCH: "表单字段与契约不一致，请核对字段名和类型后再导出。",
  UPLOAD_RULES_OMITTED: "OpenAPI 不包含本项目的上传约束。",
  XML_PATHS_OMITTED: "XML 路径、属性和命名空间规则无法导出为 JSON 属性。",
  BODY_FIELD_DUPLICATE: "表单字段名称重复，无法完整保留。",
  MULTIPART_ENCODING_ROUNDTRIP_LIMITED: "会导出各部分的编码信息，重新导入时部分选项无法还原。",
  RESPONSE_STATUS_DUPLICATE: "同一操作的响应状态不能重复。",
  EXAMPLE_NAME_DUPLICATE: "同一位置的示例名称不能重复。",
  RESPONSES_REQUIRED: "每个操作至少需要一个响应。",
  RESPONSE_REFERENCE_INVALID: "响应引用缺失或类型不匹配。",
  EXAMPLE_REFERENCE_INVALID: "示例引用缺失或类型不匹配。",
  AUTH_REFERENCE_INVALID: "认证引用缺失或类型不匹配。",
  BASIC_USERNAME_OMITTED: "不会导出本地的基础认证用户名。",
  API_KEY_NAME_EMPTY: "API 密钥名称不能为空。",
  SERVER_USERINFO_OMITTED: "会移除服务器地址中嵌入的凭据。",
  SERVER_VARIABLE_INVALID: "服务器地址中的变量名无效。",
  SERVER_VARIABLE_DEFAULT_MISSING: "无法解析的变量将使用空字符串作为默认值。",
  SERVER_URL_INVALID: "基础地址无法转换为 OpenAPI 服务器地址。",
  SCHEMA_EXAMPLES_TRUNCATED: "OpenAPI 3.0 仅保留首个 Schema 示例。",
  SCHEMA_MODEL_REFERENCE_INVALID: "所选依赖中找不到引用的模型。",
  NULL_SCHEMA_UNSUPPORTED: "OpenAPI 3.0 无法表达仅允许 null，将移除此类型约束。",
  MODEL_NAME_NORMALIZED: "模型名会调整为有效的 OpenAPI 组件名。",
  INFO_VERSION_EMPTY: "文档版本不能为空。",
};

// Reference and selection diagnostics originate in the Chinese project projection.
const enMessages: Record<string, string> = {
  ASSET_REFERENCE_MISSING: "The referenced asset is missing.",
  ASSET_REFERENCE_KIND_MISMATCH: "The referenced asset has the wrong type.",
  ASSET_ID_DUPLICATE: "More than one asset has the referenced ID.",
  DOCUMENT_SCOPE_INVALID: "The selected export scope is invalid.",
  DOCUMENT_SCOPE_EMPTY: "Select at least one item to export.",
  DOCUMENT_SCOPE_TARGET_NOT_FOUND: "An item in the selected export scope is missing.",
};

export function exportDiagnosticText(issue: { code: string; message: string }, zh: boolean): string {
  if (!zh) return enMessages[issue.code] ?? issue.message;
  if (!issue.code.startsWith("OPENAPI_")) return issue.message;
  if (issue.code === "OPENAPI_SCHEMA_LOSS") {
    return issue.message.replace(/^Unsupported schema constraints: /, "无法导出的 Schema 约束为 ");
  }
  return zhMessages[issue.code.slice("OPENAPI_".length)] ?? issue.message;
}
