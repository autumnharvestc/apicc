// @vitest-environment jsdom
import {expect,it} from "vitest";
import {computed,defineComponent,h,nextTick,ref} from "vue";
import {mount} from "@vue/test-utils";
import {useReportReading} from "../../../src/renderer/src/stores/reportReading.js";

it("retains each archive's reading position across record changes and owner-switch unmounts",async()=>{
  const owners=[{},{}],owner=ref(0),record=ref("A");
  const View=defineComponent({setup(){
    const expanded=ref(false);
    const {container}=useReportReading(computed(()=>owners[owner.value]!),record,expanded);
    return ()=>h("article",{class:"record-detail"},[h("div",{ref:container},[
      h("button",{onClick:()=>expanded.value=!expanded.value},String(expanded.value)),
      h("details",{class:"case-entry"})
    ])]);
  }});
  const first=mount(View); await nextTick();
  await first.get("button").trigger("click");
  first.get("details").element.open=true;
  first.get("article").element.scrollTop=521;
  record.value="B";await nextTick();await nextTick();
  expect(first.get("button").text()).toBe("false");
  first.get("article").element.scrollTop=37;
  record.value="A";await nextTick();await nextTick();
  expect(first.get("button").text()).toBe("true");
  expect(first.get("article").element.scrollTop).toBe(521);
  expect(first.get("details").element.open).toBe(true);
  owner.value=1; first.unmount();
  const second=mount(View);await nextTick();
  expect(second.get("button").text()).toBe("false");
  expect(second.get("article").element.scrollTop).toBe(0);
  second.unmount();
});

it("returns focus from nested previews only while the originating project remains active",async()=>{
  const {useLayerFocus}=await import("../../../src/renderer/src/stores/layerFocus.js");
  const owner=ref("A"),open=ref(false);
  const View=defineComponent({setup(){
    useLayerFocus(()=>owner.value);
    return ()=>h("div",[h("button",{id:"origin"},"open"),
      open.value?h("div",{role:"dialog"},[h("button",{id:"inside"},"close")]):null]);
  }});
  const view=mount(View,{attachTo:document.body});
  for (const test of [false,true]){
    view.get<HTMLButtonElement>("#origin").element.focus();open.value=true;await nextTick();
    view.get<HTMLButtonElement>("#inside").element.focus();
    if (test) owner.value="B";
    open.value=false;
    await nextTick();await nextTick();
    expect(document.activeElement?.id==="origin").toBe(!test);
  }
  view.unmount();
});

it("restores the exact evidence action on re-entering a mounted report, including delayed availability",async()=>{
  const scope={},visible=ref(true),disabled=ref(false);
  const View=defineComponent({setup(){
    const expanded=ref(false);
    const {container,rememberFocus}=useReportReading(computed(()=>scope),ref("same-run"),expanded,visible);
    return ()=>h("div",[
      h("button",{id:"outside"},"Back"),
      h("div",{ref:container,onFocusin:rememberFocus,style:{display:visible.value?"":"none"}},[
        h("button",{id:"expand",onClick:()=>expanded.value=true},"open"),
        ...expanded.value?[1,2].map(i=>h("button",{"data-testid":"evidence-locate",disabled:disabled.value,id:"row"+i},i)):[],
      ])
    ]);
  }});
  const view=mount(View,{attachTo:document.body});
  try {
    await view.get("#expand").trigger("click");
    view.get<HTMLButtonElement>("#row2").element.focus();
    visible.value=false; await nextTick();
    view.get<HTMLButtonElement>("#outside").element.focus();
    disabled.value=true; visible.value=true;
    await nextTick();await nextTick();
    expect(document.activeElement?.id).toBe("outside");
    disabled.value=false;await nextTick();await nextTick();
    expect(document.activeElement?.id).toBe("row2");
  } finally { view.unmount(); }
});
