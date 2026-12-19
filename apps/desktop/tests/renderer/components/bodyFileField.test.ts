// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { reactive } from "vue";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import BodyFileField from "../../../src/renderer/src/components/BodyFileField.vue";
import type { DebugFileReference } from "../../../src/shared/types.js";
enableAutoUnmount(afterEach);
const field=()=>reactive({kind:"file" as const, file:{path:""},filename:"custom.txt",contentType:"text/plain"});
function setup(){
  const debugPickFile=vi.fn<()=>Promise<DebugFileReference|null>>();
  const target=field();
  const render=()=>mount(BodyFileField,{props:{target,api:{debugPickFile},index:0,readOnly:false},global:{plugins:[createI18nInstance().i18n]}});
  return {target,debugPickFile,render};
}
it('distinguishes empty from missing, restores the matching summary, cancels or clears without stale metadata',async()=>{
  const {target,debugPickFile,render}=setup();
  const w=render();
  debugPickFile.mockResolvedValueOnce({path:'fixture/empty.txt',size:0,name:'empty.txt'}).mockResolvedValueOnce(null);
  await w.get('[data-testid=body-file-pick-0]').trigger('click');await flushPromises();
  expect(w.text()).toContain('0 B');
  await w.get('[data-testid=body-file-pick-0]').trigger('click');await flushPromises();
  expect(target.file.path).toBe('fixture/empty.txt');
  w.unmount();const next=render();
  expect(next.text()).toContain('0 B');
  await next.get('[data-testid=body-file-clear-0]').trigger('click');
  expect(target.file.path).toBe('');
  expect(target.filename).toBeUndefined();
  expect(next.text()).not.toContain('0 B');
  expect(target.contentType).toBe('text/plain');
});
it('ignores a picker finishing after switching target or losing write permission',async()=>{
  const {target,debugPickFile,render}=setup();
  const w=render(), other=field();
  for(const change of [{target:other},{readOnly:true}]){
    let done!:(v:DebugFileReference)=>void;
    debugPickFile.mockReturnValueOnce(new Promise(resolve=>done=resolve));
    await w.get('[data-testid=body-file-pick-0]').trigger('click');
    await w.setProps(change);
    done({path:'late',name:'late',size:8});await flushPromises();
    expect(other.file.path).toBe('');expect(target.file.path).toBe('');
  }
});
