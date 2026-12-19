import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import * as core from "../../src/schema.js";
import { materializeBody } from "../../src/request/body.js";
import { parseContractOpenapi } from "../../src/import/contractOpenapi.js";

const xml = "<?xml version='1.0'?>\r\n<o:order xmlns:o='urn:orders' qty='2'>\r\n  <o:qty>3</o:qty><qty>unqualified</qty><memo>A &amp; B</memo>\r\n</o:order>";
const path = "/{urn:orders}order";
const xsd = `<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" targetNamespace="urn:orders" elementFormDefault="qualified">
  <xs:element name="order"><xs:complexType>
    <xs:sequence>
      <xs:element name="qty" minOccurs="1" maxOccurs="2"><xs:simpleType><xs:restriction base="xs:integer">
        <xs:minInclusive value="1"/><xs:maxInclusive value="5"/>
      </xs:restriction></xs:simpleType></xs:element>
      <xs:element name="memo" type="xs:string" form="unqualified" minOccurs="0"/>
    </xs:sequence>
    <xs:attribute name="qty" type="xs:integer" use="required"/>
  </xs:complexType></xs:element>
</xs:schema>`;
const quantity = path + "/{urn:orders}qty";

it("distinguishes qualified and unqualified XML leaves from attributes without guessing required fields", () => {
  const result = core.inferXmlSchema(xml);
  expect(result.issues).toEqual([]);
  expect(result.schema).toMatchObject({ kind: "object", required: [], properties: {
    [path + "/@qty"]: { kind: "scalar", type: "string" },
    [quantity]: { kind: "array", items: { kind: "scalar", type: "string" } },
    [path + "/qty"]: { kind: "array" }, [path + "/memo"]: { kind: "array" },
  } });
});

it("previews local XSD restrictions, reports unsupported imports and never resolves external declarations", () => {
  const result = core.previewXsd(xsd);
  expect(result.issues).toEqual([]);
  expect(result.schema).toMatchObject({ kind: "object", required: expect.arrayContaining([path + "/@qty", quantity]), properties: {
    [path + "/@qty"]: { kind: "scalar", type: "integer" },
    [quantity]: { kind: "array", minItems: 1, maxItems: 2, items: { type: "integer", minimum: 1, maximum: 5 } },
    [path + "/memo"]: { kind: "array", minItems: 0, maxItems: 1, items: { type: "string" } },
  } });
  const preview = core.previewXsd(xsd.replace("<xs:element name=\"order\"", '<xs:include schemaLocation="file:///untrusted"/><xs:element name="order"'));
  expect(preview.issues).toContain("reference · include");
  expect(JSON.stringify(preview)).not.toContain("untrusted");
  for (const content of ["<broken>", '<!DOCTYPE x SYSTEM "file:///untrusted"><x/>']) {
    expect(core.inferXmlSchema(content).schema).toBeUndefined();
    expect(core.inferXmlSchema(content).issues).toContain("syntax");
  }
});

it("adopts XML scalar and occurrence mutations without rewriting siblings, prefixes or quotes", () => {
  const { project } = parseContractOpenapi({ openapi: "3.1.0", paths: { "/orders": { post: { responses: { 200: { description: "OK" } } } } } });
  const api = project.collections[0].apis[0];
  const request = api.contract.request as core.HttpRequest;
  const schema: core.SchemaNode = { kind: "object", additionalProperties: true, required: [quantity, path + "/@qty"], properties: {
    [quantity]: { kind: "array", minItems: 1, maxItems: 2, items: { kind: "scalar", type: "integer", minimum: 1, maximum: 5 } },
    [path + "/@qty"]: { kind: "scalar", type: "integer", minimum: 1, maximum: 5 },
    [path + "/memo"]: { kind: "array", items: { kind: "scalar", type: "string", enum: ["A & B", "x<y"] } },
  } };
  request.body = { kind: "xml", content: xml, schema };
  const rows = core.planContractTests(api).rows;
  const content = (key: string, rule: string, valid = false) => {
    const row = rows.find(item => item.field.includes(key) && item.rule === rule);
    expect(row).toMatchObject({ valid });
    const adopted = core.adoptContractRows([row!], randomUUID)[0];
    if (adopted.requestOverride?.protocol !== "http") throw Error("Expected XML");
    return materializeBody(adopted.requestOverride.body, [], value => value);
  };
  expect(content(quantity, "above")).toEqual({ kind: "xml", content: xml.replace(">3<", ">6<") });
  expect(content("/@qty", "maximum", true)).toEqual({ kind: "xml", content: xml.replace("qty='2'", "qty='5'") });
  expect(content("/@qty", "missing")).toEqual({ kind: "xml", content: xml.replace(" qty='2'", "") });
  expect(content(quantity, "minItems")).toEqual({ kind: "xml", content: xml.replace("<o:qty>3</o:qty>", "") });
  expect(content(quantity, "maxItems")).toEqual({ kind: "xml", content: xml.replace("<o:qty>3</o:qty>", "<o:qty>3</o:qty>".repeat(3)) });
  expect(rows.find(row => row.input === "x<y")?.request.body).toMatchObject({ content: xml.replace("A &amp; B", "x&lt;y") });
  expect(request.body.content).toBe(xml);
});

function xmlPlan(content: string, properties: Record<string,core.SchemaNode>) {
  const { project } = parseContractOpenapi({ openapi: "3.1.0", paths: { "/orders": { post: { responses: { 200: { description: "OK" } } } } } });
  const api = project.collections[0].apis[0];
  const request = api.contract.request as core.HttpRequest;
  request.body = {kind:"xml",content,schema:{kind:"object",properties,additionalProperties:true,required:[]}};
  return core.planContractTests(api);
}
const itemRule: core.SchemaNode = {kind:"array",minItems:1,maxItems:2,items:{kind:"scalar",type:"integer",minimum:1,maximum:5}};
it.each(["<![CDATA[3]]>", "3<!--note-->", "<nested>3</nested>"])("skips an entire ambiguous occurrence path including %s", inner => {
  const source = "<r><a>2</a><a>" + inner + "</a><b>1</b></r>";
  const plan = xmlPlan(source, {"/r/a":itemRule,"/r/b":itemRule});
  expect(plan.issues).toContain("transport · body/r/a");
  expect(plan.rows.some(row => row.field.startsWith("body/r/a"))).toBe(false);
  expect(plan.rows.find(row => row.field === "body/r/b" && row.rule === "maxItems")?.request.body)
    .toMatchObject({content:source.replace("<b>1</b>", "<b>1</b>".repeat(3))});
});

it("never promotes a non-XSD QName to a built-in and reports skipped fixed and nillable rules", () => {
  const result = core.previewXsd(`<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:v="urn:vendor">
    <xs:element name="external" type="v:integer" fixed="hidden" nillable="true"/>
    <xs:element name="other"><xs:simpleType><xs:restriction base="v:integer"/></xs:simpleType></xs:element>
    <xs:element name="local"><xs:simpleType><xs:restriction xmlns:v="http://www.w3.org/2001/XMLSchema" base="v:integer"/></xs:simpleType></xs:element>
  </xs:schema>`);
  expect(result.issues).toEqual(expect.arrayContaining(["reference · v:integer", "unsupported · /external/@fixed", "unsupported · /external/@nillable"]));
  expect(result.schema).toMatchObject({properties:{"/local":{items:{type:"integer"}}}});
  expect(result.schema).not.toHaveProperty("properties./external");
  expect(result.schema).not.toHaveProperty("properties./other");
  expect(JSON.stringify(result)).not.toContain("hidden");
});

it("does not infer sensitive XSD enumeration values or mutate XML credentials via ancestors or attributes", () => {
  const preview = core.previewXsd(`<xs:schema xmlns:xs="http://www.w3.org/2001/XMLSchema">
    <xs:element name="clientSecret"><xs:complexType><xs:sequence>
    <xs:element name="value"><xs:simpleType><xs:restriction base="xs:string">
      <xs:enumeration value="private-data"/>
    </xs:restriction></xs:simpleType></xs:element></xs:sequence></xs:complexType></xs:element>
    <xs:element name="entry"><xs:simpleType><xs:restriction base="xs:string">
      <xs:enumeration value="Authorization: Bearer private-data"/>
    </xs:restriction></xs:simpleType></xs:element>
  </xs:schema>`);
  expect(JSON.stringify(preview)).not.toContain("private-data");
  expect(preview.issues.some(issue => issue.includes("enumeration"))).toBe(true);
  const source = '<r><userPassword><value>777</value></userPassword><line token="hidden">1</line><qty>2</qty></r>';
  const plan = xmlPlan(source, {"/r/userPassword/value":itemRule,"/r/line":itemRule,"/r/qty":itemRule});
  expect(plan.issues).toEqual(expect.arrayContaining(["protected · body/r/userPassword/value", "protected · body/r/line"]));
  expect(plan.rows.length).toBeGreaterThan(0);
  expect(plan.rows.every(row => row.field === "body/r/qty")).toBe(true);
});
