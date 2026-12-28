import { it, expect, vi } from "vitest";
import { useDebugHistoryStore } from "../../../src/renderer/src/stores/debugHistory.js";
import type { ApiccApi } from "../../../src/shared/types.js";

it.each(["page","reopen"])("RA-15 discards a late %s response after clearing the query",async origin=>{
  let finish!:()=>void;
  const list=vi.fn().mockImplementationOnce(()=>new Promise(resolve=>{
    finish=()=>resolve({items:[],nextOffset:50,diagnostics:[]});
  })).mockResolvedValueOnce({items:[{historyId:"original"}],diagnostics:[]});
  const api={debugHistoryGet:vi.fn(),debugHistoryList:list,
    debugHistoryPreferencesGet:vi.fn(async()=>({preferences:{},diagnostics:[]}))};
  const history=useDebugHistoryStore(api as unknown as ApiccApi);
  history.filter={text:"unmatched",offset:50,limit:50};
  const old=origin==="page"?history.refresh(false):history.load();
  history.filter={offset:0,limit:50};
  await history.refresh(true);
  expect(history.loading).toBe(false);
  finish(); await old;
  expect(list.mock.calls).toEqual([[{text:"unmatched",limit:50,offset:origin==="page"?50:0}],[{limit:50,offset:0}]]);
  expect(history.items.map(item=>item.historyId)).toEqual(["original"]);
  expect(history.nextOffset).toBeNull();
  expect(api.debugHistoryGet).not.toHaveBeenCalled();
});
