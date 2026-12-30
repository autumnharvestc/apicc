import {switchProtocolDraft,hasInactiveProtocolEdits} from "../../../src/renderer/src/stores/assetDrafts.js";
import { describe, expect, it } from 'vitest';
import { shallowReactive } from 'vue';
import type { MultipartEntry, RequestBody } from '@apitern/core';
import { bodyRevision, editBodyKind, changePartKind, bodyExampleText, hasHiddenBodyEdits } from '../../../src/renderer/src/lib/requestBody.js';

describe('HTTP body draft roundtrip', () => {
  it('restores an isolated draft without adding any key to the saved request', () => {
    const xml: RequestBody = {kind:'xml',content:'<a/>',schema:{kind:'scalar',type:'string'}};
    const text = editBodyKind(shallowReactive(xml), 'text');
    if(text.kind !== 'text') throw new Error('text expected');
    text.content='unsaved';
    const none=editBodyKind(shallowReactive(text),'none');
    expect(JSON.stringify(none)).toBe('{"kind":"none"}');
    expect(hasHiddenBodyEdits(none)).toBe(true);
    expect(editBodyKind({kind:'none'},'text')).toEqual({kind:'text',content:''});
    expect(editBodyKind(none,'xml')).toEqual(xml);
    expect(editBodyKind(xml,'text')).toEqual(text);
  });
  it('does not dirty an empty toggle and forgets hidden state with a saved copy',()=>{
    const orig:RequestBody={kind:'none'};
    const back=editBodyKind(editBodyKind(orig,'json'),'none');
    expect(hasHiddenBodyEdits(back)).toBe(false);
    const value=editBodyKind({kind:'text',content:'new'},'none');
    expect(editBodyKind(structuredClone(value),'text')).toEqual({kind:'text',content:''});
  });
  it('changes a multipart kind while keeping each individual field value isolated',()=>{
    const field:MultipartEntry={kind:'text',enabled:true,id:'id',name:'upload',value:'qq'};
    const file=changePartKind(field,'file');
    if(file.kind!=='file')throw Error('file expected');
    file.file.path='example';file.enabled=false;
    const next=changePartKind(file,'text');
    expect(next).toEqual({...field,enabled:false});
    expect(changePartKind(next,'file')).toEqual(file);
    expect(changePartKind({...field},'file')).toEqual({...file,enabled:true,file:{path:''}});
  });
  it('protects hidden files on an otherwise unchanged multipart request',()=>{
    const entry:MultipartEntry={kind:'text',enabled:true,id:'1',name:'upload',value:'qq'};
    const body:RequestBody={kind:'multipart',entries:[entry]};
    const submitted=bodyRevision(body);
    const asFile=changePartKind(entry,'file');
    if(asFile.kind!=='file')throw Error();
    asFile.file.path='controlled';
    body.entries[0]=changePartKind(asFile,'text');
    expect(body.entries[0]).toEqual(entry);
    expect(hasHiddenBodyEdits(body)).toBe(true);
    expect(bodyRevision(body)).not.toBe(submitted);
    const none=editBodyKind(body,'none');
    expect(hasHiddenBodyEdits(none)).toBe(true);
  });
  it('detects a roundtrip during a save even when the wire payload stays the same',()=>{
    const orig:RequestBody={kind:'none'};
    const submitted=bodyRevision(orig);
    const draft=editBodyKind(orig,'json');
    if(draft.kind!=='json') throw Error();
    draft.content='edited while saving';
    const back=editBodyKind(draft,'none');
    expect(back).toEqual(orig);
    expect(bodyRevision(back)).not.toBe(submitted);
  });
  it('preserves a nested body draft across a protocol switch without serializing it',()=>{
    const session={};
    const first:RequestBody={kind:"none"};
    const other=editBodyKind(first,"text");
    if(other.kind!=="text")throw Error();
    other.content="unsaved hidden value";
    const common={baseUrl:"",path:"/",pathParams:[],headers:[],cookies:[],query:[],auth:{kind:"none" as const}};
    const current={...common,protocol:"http" as const,method:"GET" as const,body:editBodyKind(other,"none")};
    const soap={...common,protocol:"soap" as const,envelope:"",soapAction:"",method:"POST" as const};
    switchProtocolDraft(session,current,current,soap);
    expect(hasInactiveProtocolEdits(session)).toBe(true);
    expect(JSON.stringify(session)).not.toContain(other.content);
    const back=switchProtocolDraft(session,soap,current,structuredClone(current));
    if(back.protocol!=="http")throw Error();
    expect(editBodyKind(back.body,"text")).toEqual(other);
  });
  it('applies raw XML and plain strings with no additional quotes or lossy coercion',()=>{
    for(const kind of ['text','xml'] as const){
      expect(bodyExampleText(kind,'<x>\\test"\n</x>')).toBe('<x>\\test"\n</x>');
      expect(bodyExampleText(kind,{x:1})).toBeUndefined();
    }
    expect(bodyExampleText('json','test')).toBe('"test"');
    expect(bodyExampleText('json',null)).toBe('null');
  });
});
