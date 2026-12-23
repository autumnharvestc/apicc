
import { expect, it } from "vitest";
import { parseMemberTarget, matchesMemberTarget } from "../../src/shared/memberTarget.js";
const url="apicc://member/copy/1/2/41/5/"+ "a".repeat(64)+"?server=https%3A%2F%2Fcontrol.test";
const context={serverId:"https://control.test/api/v1",ownerId:"5",scope:{workspaceId:"1",projectId:"2"}};
it("accepts only fixed read destinations on the selected server, user and project",()=>{
  const target=parseMemberTarget(url)!;
  expect(target.destination).toBe("copy");
  expect(parseMemberTarget(url.replace("copy","current"))?.destination).toBe("current");
  expect(matchesMemberTarget(target,context)).toBe(true);
  for(const next of [{...context,ownerId:"7"},{...context,serverId:"https://test"},
    {...context,scope:{workspaceId:"10",projectId:"2"}},{...context,scope:{workspaceId:"1",projectId:"3"}}])
    expect(matchesMemberTarget(target,next)).toBe(false);
});
it("never accepts a web action, external key, body, nested URL or a second unaudited parameter",()=>{
  for(const value of [url+"&secret=a",url+"#private",url.replace("copy","restore"),url.replace("41","041"),
    url.replace("control","user%40control"),url.replace("control","control%2F..%2F"),url.replace("apicc","file"),
    url.replace("member","notmember"),url.replace("control","control%3Fx%3D"),url.replace("server=","other=")]) {
    expect(parseMemberTarget(value)).toBeUndefined();
  }
});
