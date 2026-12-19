import { DOMParser, type Element, type Node } from "@xmldom/xmldom";
import type { JsonValue, SchemaNode } from "./model.js";
import { textInput } from "../testing/constraintSamples.js";
import { isCredentialFieldName, redactCommonCredentialText } from "../import/schemaMapping.js";

type Preview = { schema?: SchemaNode; issues: string[] };
const xsd = "http://www.w3.org/2001/XMLSchema";
const qualified = (ns: string | null, name: string) => ns ? "{" + ns + "}" + name : name;
const children = (element: Element) => Array.from(element.childNodes).filter((child): child is Element => child.nodeType === 1);
const protectedText = (value: string) => value.includes("{{") || redactCommonCredentialText(value) !== value;
const protectedName = (name: string) => isCredentialFieldName(name.replace(/([a-z0-9])([A-Z])/g, "$1-$2"));

function documentRoot(content: string): Element {
  if (content.length > 131072 || /<!DOCTYPE|<!ENTITY/i.test(content)) throw Error("syntax");
  const document = new DOMParser({ onError() { throw Error("syntax"); } }).parseFromString(content, "application/xml");
  if (!document.documentElement || document.getElementsByTagName("*").length > 512) throw Error("limit");
  return document.documentElement;
}

export interface XmlTarget {
  path: string;
  name: string;
  attribute: boolean;
  protected: boolean;
  parent: Node | null;
  valueStart: number;
  valueEnd: number;
  start: number;
  end: number;
  tag?: string;
}

/** Source offsets avoid reserializing sibling elements, comments, whitespace or namespace prefixes. */
export function xmlTargets(content: string, incomplete?: (path: string) => void): XmlTarget[] {
  const root = documentRoot(content);
  const lines = [0];
  for (const match of content.matchAll(/\r\n|[\r\n]/g)) lines.push(match.index! + match[0].length);
  const offset = (node: Node) => lines[node.lineNumber! - 1] + node.columnNumber! - 1;
  const result: XmlTarget[] = [];
  // Count every element, including non-editable siblings with CDATA, comments
  // or child elements. A subset cannot represent an occurrence constraint.
  const counts = new Map<string, { total: number; editable: number }>();
  function visit(element: Element, prefix: string, depth: number, sensitiveParent: boolean) {
    if (depth > 32 || result.length > 1024) throw Error("limit");
    const name = element.localName!;
    const path = prefix + "/" + qualified(element.namespaceURI, name);
    const count = counts.get(path) ?? { total: 0, editable: 0 };
    count.total++;
    counts.set(path, count);
    const sensitive = sensitiveParent || protectedName(name);
    let protectedAttribute = false;
    for (const attr of Array.from(element.attributes)) {
      if (attr.namespaceURI === "http://www.w3.org/2000/xmlns/") continue;
      const quote = offset(attr);
      const end = content.indexOf(content[quote], quote + 1);
      let start = content.lastIndexOf(attr.name, quote);
      if (!["'", '"'].includes(content[quote]) || end < 0 || start < offset(element)) throw Error("syntax");
      while (/\s/.test(content[start - 1])) start--;
      const secret = sensitive || protectedName(attr.localName!) || protectedText(attr.value);
      protectedAttribute ||= secret;
      result.push({ path: path + "/@" + qualified(attr.namespaceURI, attr.localName!), name: attr.localName!, attribute: true, protected: secret,
        start, end: end + 1, valueStart: quote + 1, valueEnd: end, parent: element });
    }
    const nested = children(element);
    if (nested.length) {
      for (const child of nested) visit(child, path, depth + 1, sensitive);
      return;
    }
    const start = offset(element);
    const open = /^<(?:[^"'<>]|"[^"]*"|'[^']*')*>/.exec(content.slice(start))?.[0];
    if (!open) throw Error("syntax");
    const empty = open.endsWith("/>");
    const valueStart = start + open.length - (empty ? 2 : 0);
    const valueEnd = empty ? valueStart : content.indexOf("<", valueStart);
    const end = empty ? valueStart + 2 : content.indexOf(">", valueEnd) + 1;
    if (!empty && content.slice(valueEnd, end).replace(/\s+>/, ">") !== "</" + element.tagName + ">") {
      incomplete?.(path);
      return;
    }
    count.editable++;
    result.push({ name, path, attribute: false, protected: sensitive || protectedAttribute || protectedText(element.textContent ?? ""),
      parent: element.parentNode, start, end, valueStart, valueEnd,
      ...(empty ? { tag: element.tagName } : {}) });
  }
  visit(root, "", 0, false);
  for (const [path, count] of counts) if (count.editable && count.editable !== count.total) incomplete?.(path);
  return result.filter(target => target.attribute || counts.get(target.path)!.total === counts.get(target.path)!.editable);
}

export function inferXmlSchema(content: string): Preview {
  try {
    const issues = new Set<string>();
    const targets = xmlTargets(content, path => issues.add("unsupported · " + path));
    const properties = Object.fromEntries(targets.map(target => {
      const text: SchemaNode = { kind: "scalar", type: "string" };
      return [target.path, target.attribute ? text : { kind: "array", items: text } as SchemaNode];
    }));
    return { schema: { kind: "object", properties, additionalProperties: true, required: [] }, issues: targets.length || issues.size ? [...issues] : ["unsupported"] };
  } catch { return { issues: ["syntax"] }; }
}

/** XSD preview intentionally reads local declarations only. Never fetch a schemaLocation. */
export function previewXsd(content: string): Preview {
  let root: Element;
  try { root = documentRoot(content); } catch { return { issues: ["syntax"] }; }
  if (root.namespaceURI !== xsd || root.localName !== "schema") return { issues: ["syntax"] };
  const ns = root.getAttribute("targetNamespace");
  const properties = new Map<string, SchemaNode>();
  const required = new Set<string>();
  const issues = new Set<string>();
  const unsupported = (name: string) => issues.add("unsupported · " + name);
  const schemaChildren = (node: Element) => children(node).filter(child => child.namespaceURI === xsd);
  const number = (value: string | null, fallback: number) => value && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : fallback;
  function scalar(node: Element, path: string, sensitive: boolean): SchemaNode | undefined {
    const simple = schemaChildren(node).find(child => child.localName === "simpleType");
    const restriction = simple && schemaChildren(simple).find(child => child.localName === "restriction");
    const declaration = node.hasAttribute("type") ? node : restriction;
    const raw = declaration?.getAttribute(declaration === node ? "type" : "base")?.trim();
    const [prefix, local] = raw?.split(":") ?? [];
    if (declaration && (!raw || raw.split(":").length > 2 || declaration.lookupNamespaceURI(local === undefined ? null : prefix) !== xsd)) {
      issues.add("reference · " + (raw || path));
      return;
    }
    const name = local ?? prefix ?? "string";
    const type = ["integer", "int", "short", "long", "byte"].includes(name) ? "integer"
      : ["decimal", "double", "float"].includes(name) ? "number" : name === "boolean" ? "boolean" : "string";
    if (type === "string" && name !== "string") { issues.add("reference · " + raw); return; }
    if (simple && !restriction) unsupported(path);
    const result: SchemaNode = { kind: "scalar", type };
    const facets: Record<string, string> = { minInclusive: "minimum", maxInclusive: "maximum", minExclusive: "exclusiveMinimum",
      maxExclusive: "exclusiveMaximum", minLength: "minLength", maxLength: "maxLength" };
    for (const child of restriction ? schemaChildren(restriction) : []) {
      const key = child.localName!;
      const rawValue = child.getAttribute("value");
      if (rawValue === null) { unsupported(path + "/" + key); continue; }
      if (key === "enumeration") {
        const value = textInput(result, rawValue);
        if (value === undefined || sensitive || protectedText(rawValue) ||
          typeof value === "number" && (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value))) {
          unsupported(path + "/" + key); continue;
        }
        (result.enum ??= []).push(value as JsonValue);
      } else if (Object.hasOwn(facets, key) && Number.isFinite(Number(rawValue)) &&
        (key.endsWith("Length") ? type === "string" && number(rawValue, -1) >= 0 : type === "integer" || type === "number")) {
        Object.assign(result, { [facets[key]]: Number(rawValue) });
      } else unsupported(path + "/" + key);
    }
    return result;
  }
  function visit(node: Element, prefix: string, depth: number, sensitiveParent = false) {
    if (depth > 32) { issues.add("limit"); return; }
    const kind = node.localName!;
    if (["include", "import", "redefine"].includes(kind) || node.hasAttribute("ref")) {
      issues.add("reference · " + (node.getAttribute("ref") || kind)); return;
    }
    if (kind === "sequence" || kind === "all" || kind === "complexType") {
      if (node.hasAttribute("minOccurs") || node.hasAttribute("maxOccurs")) unsupported(prefix + "/" + kind);
      schemaChildren(node).forEach(child => visit(child, prefix, depth + 1, sensitiveParent));
      return;
    }
    if (kind === "annotation") return;
    const name = node.getAttribute("name");
    if (!name || !["element", "attribute"].includes(kind)) { unsupported(kind); return; }
    const attribute = kind === "attribute";
    const form = node.getAttribute("form") ?? root.getAttribute(kind + "FormDefault");
    const path = prefix + "/" + (attribute ? "@" : "") + qualified(!prefix || form === "qualified" ? ns : null, name);
    const sensitive = sensitiveParent || protectedName(name);
    for (const rule of ["fixed", "nillable", "default", "abstract", "substitutionGroup", "block", "final"]) {
      if (node.hasAttribute(rule)) unsupported(path + "/@" + rule);
    }
    const complex = schemaChildren(node).find(child => child.localName === "complexType");
    if (complex) {
      if (prefix && (node.hasAttribute("minOccurs") || node.hasAttribute("maxOccurs"))) unsupported(path);
      visit(complex, path, depth + 1, sensitive);
      return;
    }
    if (properties.has(path)) { issues.add("duplicate · " + path); return; }
    const value = scalar(node, path, sensitive);
    if (!value) return;
    if (attribute) {
      if (node.getAttribute("use") === "required") required.add(path);
      if (node.getAttribute("use") === "prohibited") { unsupported(path); return; }
      properties.set(path, value);
    } else {
      const minItems = number(node.getAttribute("minOccurs"), 1);
      const max = node.getAttribute("maxOccurs");
      const maxItems = max === "unbounded" ? undefined : number(max, 1);
      if (maxItems !== undefined && minItems > maxItems) { unsupported(path); return; }
      if (minItems) required.add(path);
      properties.set(path, { kind: "array", items: value, minItems, ...(maxItems !== undefined ? { maxItems } : {}) });
    }
  }
  schemaChildren(root).forEach(child => visit(child, "", 0));
  const schema: SchemaNode = { kind: "object", required: [...required], properties: Object.fromEntries(properties), additionalProperties: true };
  return { ...(properties.size ? { schema } : {}), issues: [...issues] };
}
