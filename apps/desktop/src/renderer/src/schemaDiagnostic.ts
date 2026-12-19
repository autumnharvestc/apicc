// The import plan and the sync candidate carry the same Schema diagnostics.
// Preserve unknown messages verbatim so a new reason cannot be mistaken for a known one.
const schemaReasons = new Map([
  ["Numeric bounds exclude every value.", "上下界之间没有可用数值。"],
  ["Minimum item count exceeds maximum.", "最少元素数超过最多元素数。"],
  ["Minimum length exceeds maximum.", "最短长度超过最长长度。"],
  ["An exclusive flag needs a corresponding numeric bound.", "开区间标记缺少对应的数值边界。"],
  ["Invalid constraint value. Validation is unavailable.", "约束值无效，无法判断是否符合要求。"],
  ["Pattern retained but cannot be evaluated safely using RE2.", "保留了正则模式，但 RE2 无法安全验证该模式。"],
  ["The local schema reference was not found and was represented as a string.", "找不到内部 Schema 引用，使用字符串占位。"],
  ["External schema references are not fetched and were represented as a string.", "不会读取外部引用，使用字符串占位。"],
  ["The source schema is not an object and was represented as a string.", "来源 Schema 不是对象，使用字符串占位。"],
  ["The schema composition value is not an array and was represented as a string.", "组合约束需要数组，当前使用字符串占位。"],
  ["Missing or unsupported type. A string placeholder cannot determine validity.", "类型缺失或不受支持，无法根据字符串占位判断有效性。"],
  ["This keyword beside a schema reference is not represented by the contract schema model.", "契约无法表示该引用旁的关键字。"],
  ["This schema keyword is not represented by the contract schema model.", "契约无法表示此 Schema 关键字。"],
  ["This unrecognized schema keyword was not imported.", "未识别此 Schema 关键字，已跳过。"],
  ["This object-only constraint has no explicit object shape at this level; it was omitted without inferring a type.", "当前层未定义对象结构，已跳过仅适用于对象的约束。"],
  ["Use a type union with null in OpenAPI 3.1.", "OpenAPI 3.1 请用包含 null 的类型联合声明可空。"],
  ["The properties value is not an object and was omitted.", "properties 需要对象，已跳过。"],
  ["The required value is not an array and was omitted.", "required 需要数组，已跳过。"],
  ["The default value is not JSON-compatible and was omitted.", "默认值不符合 JSON 格式，已跳过。"],
  ["The example value is not JSON-compatible and was omitted.", "示例不符合 JSON 格式，已跳过。"],
  ["The examples value is not a JSON array and was omitted.", "examples 需要 JSON 数组，已跳过。"],
  ["The enum value is not a JSON array and was omitted.", "枚举取值需要 JSON 数组，已跳过。"],
]);

const requestReasons = new Map([
  ["FORM_ENCODING_UNSUPPORTED", "仅支持为多部分表单中的文件指定单一、完整的媒体类型，其他编码设置未导入。"],
  ["REQUEST_FILE_NOT_BOUND", "导入的文件字段未绑定文件。请在发送前重新选择文件或绑定项目材料。"],
  ["REQUEST_BODY_MEDIA_TYPE_UNSUPPORTED", "该媒体类型已按二进制正文导入，请在发送前选择文件或绑定项目材料。"],
  ["REQUEST_BODY_SCHEMA_UNREPRESENTED", "此媒体类型的正文结构无法保留。"],
  ["REQUEST_BODY_MEDIA_TYPE_UNREPRESENTED", "请求体只能保留一种媒体类型，未导入此项。"],
  ["REQUEST_BODY_MEDIA_FIELD_UNSUPPORTED", "此请求体媒体字段不受支持，已跳过。"],
  ["REQUEST_BODY_PARAMETER_DUPLICATE", "Swagger 2.0 只能保留一个正文参数，此参数已覆盖先前的正文参数。"],
  ["REQUEST_BODY_FIELD_UNSUPPORTED", "此请求正文字段不受支持，已跳过。"],
  ["REQUEST_BODY_REFERENCE_UNSUPPORTED", "未展开请求体引用，未导入此正文。"],
  ["REQUEST_BODY_UNSUPPORTED", "请求体定义需要对象，已跳过此正文。"],
  ["PARAMETER_FIELD_UNSUPPORTED", "此参数字段不受支持，已跳过。"],
]);

export function schemaDiagnosticText(issue: { code: string; message: string }, locale: string): string | undefined {
  const reason = requestReasons.get(issue.code);
  if (reason) return locale.startsWith("zh") ? reason : issue.message;
  if (issue.code === "OPENAPI_EXTERNAL_REFERENCE_UNSUPPORTED" && issue.message === "Request body references are not expanded or fetched.") {
    return locale.startsWith("zh") ? "未读取或展开外部请求体引用，未导入此正文。" : issue.message;
  }
  if (!issue.code.startsWith("SCHEMA_") || !schemaReasons.has(issue.message)) return undefined;
  return locale.startsWith("zh") ? schemaReasons.get(issue.message) : issue.message;
}
