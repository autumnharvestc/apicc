import { describe, expect, it } from "vitest";
import {createDefaultRegistry} from "@apicc/core";
import {runCli} from "../src/main.js";
import {localCaseExecutionFixture} from "./mcp-execution.fixture.js";
import {oid} from "./mcp-online.fixture.js";
import type {RunCliDeps} from "../src/main.js";

export async function command(args:string[],deps:RunCliDeps={}) {
  const previous=process.exitCode;
  const lines:string[]=[];
  try {
    const code=await runCli(["--output","json",...args],createDefaultRegistry(),line=>lines.push(line),{...deps,loadPlugins:false});
    expect(lines).toHaveLength(1);
    const result=JSON.parse(lines[0]!);
    return {code,result,data:result.data};
  } finally {process.exitCode=previous;}
}

describe("explicit project automation",()=>{
  it("rejects duplicate, unrelated and ambiguous scope, including identical UUIDs in independent checkouts",async()=>{
    const f=await localCaseExecutionFixture(),g=await localCaseExecutionFixture();
    const a=["--workspace",f.workspaceRoot],b=["--workspace",g.workspaceRoot];
    try {
      const projects=await command([...a,"projects","list"]);
      expect(projects.code).toBe(0);
      const {projectRef}=projects.data.items[0];
      expect(projectRef).toMatch(/^project:/);
      const scope=[...a,"--project",projectRef];
      const {data}=await command([...scope,"cases","list","--method","GET","--path","saved"]);
      expect(data.items).toMatchObject([{kind:"case",id:oid(6),targetRef:expect.stringMatching(/^target:/)}]);
      const other=(await command([...b,"projects","list"])).data.items[0];
      expect(other.projectRef).not.toBe(projectRef);
      for(const argv of [a,[...b,"--project",projectRef],[...scope,...a],[...scope,"--online-profile","x"],[...scope,"--project",projectRef]]) {
        const denied=await command([...argv,"cases","list"]);
        expect(denied.code).toBe(2); expect(denied.data?.items).toBeUndefined();
      }
      const rights=await command([...scope,"operations","call","capabilities"]);
      expect(rights.data).toMatchObject({projectRef,source:"local",locations:[{kind:"local"}],permissions:{read:true,write:false,stress:false}});
      const detail=await command([...scope,"assets","get",data.items[0].assetRef]);
      expect(detail.code).toBe(0);
      expect((await command([...b,"--project",other.projectRef,"assets","get",data.items[0].assetRef])).code).toBe(2);
      expect(f.requests.concat(g.requests)).toEqual([]);
    } finally {await f.close();await g.close();}
  });
  it("returns cursors usable by a fresh client only with the original query and owner",async()=>{
    const f=await localCaseExecutionFixture();
    const src=["--workspace",f.workspaceRoot];
    try {
      const {projectRef}=(await command([...src,"projects","list"])).data.items[0];
      const args=[...src,"--project",projectRef,"assets","list","--limit","1"];
      const {data}=await command(args);
      expect(data.items).toHaveLength(1);
      expect(data.nextCursor).toBeTruthy();
      const second=await command([...args,"--cursor",data.nextCursor]);
      expect(second.code).toBe(0);
      expect(second.data.items[0].assetId).not.toBe(data.items[0].assetId);
      expect((await command([...args,"--method","GET","--cursor",data.nextCursor])).code).toBe(2);
    } finally {await f.close();}
  });
});
