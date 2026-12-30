import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parse } from "yaml";
import { parseMemberTarget, matchesMemberTarget } from "../../src/shared/memberTarget.js";
const schemes=["apitern","apicc"];
const link=(scheme:string)=>scheme+"://member/copy/1/2/41/5/"+ "a".repeat(64)+"?server=https%3A%2F%2Fcontrol.test";
const context={serverId:"https://control.test/api/v1",ownerId:"5",scope:{workspaceId:"1",projectId:"2"}};
it("declares both reviewed member protocols with the new scheme first",()=>{
  const builder=parse(readFileSync(new URL("../../electron-builder.yml",import.meta.url),"utf8"));
  expect(builder.protocols).toEqual([{name:"ApiTern member publications",schemes}]);
});
it.each(schemes)("%s accepts only fixed read destinations on the selected server, user and project",scheme=>{
  const url=link(scheme);
  const target=parseMemberTarget(url)!;
  expect(target).toEqual({destination:"copy",server:"https://control.test",workspaceId:"1",projectId:"2",
    publicationId:"41",ownerId:"5",digest:"a".repeat(64)});
  expect(parseMemberTarget(url.replace("copy","current"))).toEqual({...target,destination:"current"});
  expect(matchesMemberTarget(target,context)).toBe(true);
  for(const next of [{...context,ownerId:"7"},{...context,serverId:"https://test"},
    {...context,scope:{workspaceId:"10",projectId:"2"}},{...context,scope:{workspaceId:"1",projectId:"3"}}])
    expect(matchesMemberTarget(target,next)).toBe(false);
});
it.each(schemes)("%s never accepts a web action, external key, body, nested URL or a second unaudited parameter",scheme=>{
  const url=link(scheme);
  for(const value of [url+"&secret=a",url+"#private",url.replace("copy","restore"),url.replace("41","041"),
    url.replace("control","user%40control"),url.replace("control","control%2F..%2F"),link("file"),link("apitern-extra"),
    url.replace("/5/","/0/"),url.replace("https%3A","file%3A"),url+"&server=https%3A%2F%2Fother.test",
    url.replace("https%3A","apitern%3A"),url.replace("https%3A","%zz"),url+"x".repeat(1024),
    url.replace("member","notmember"),url.replace("control","control%3Fx%3D"),url.replace("server=","other=")]) {
    expect(parseMemberTarget(value)).toBeUndefined();
  }
});
