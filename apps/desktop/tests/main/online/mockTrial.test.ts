import { it, expect } from 'vitest';
import { tryMock } from '../../../src/main/online/mockTrial.js';

const id='a'.repeat(22), key='b'.repeat(43);
const grant = { baseUrl:'https://control.test:8444/mock/'+id, publicId:id, purpose:'call' as const, audience:'members' as const, state:'active' as const, expiresAt:Date.now()+180000 };
const binding={token:()=> 'fixture-identity',serverId:'https://control.test/api/v1',assertCurrent(){}};
const request={method:'GET',path:'/release-mock'};

it.each(['members','external'] as const)('C09 %s trial reaches only the published Mock path and never echoes authorization',async audience=>{
  const result=await tryMock({...grant,audience},key,binding,request,async(url,init)=>{
    expect(String(url)).toBe(grant.baseUrl+request.path);
    expect(init?.redirect).toBe('error');
    expect(init?.credentials).toBe('omit');
    const headers=new Headers(init?.headers);
    expect(headers.get('X-Apicc-Mock-Key')).toBe(key);
    expect(headers.get('X-ApiTern-Mock-Key')).toBe(key);
    expect(headers.get('Authorization')).toBe(audience==='members'?'Bearer fixture-identity':null);
    return new Response('release '+key+(audience==='members'?'fixture-identity':''),{status:203});
  });
  expect(result.status).toBe(203);expect(result.body).toContain('release');
  expect(result.body).not.toContain(key);expect(result.body).not.toContain('fixture-identity');
});

it.each(['https://elsewhere.test','//host','/../admin','/../../api/v1','/%2e%2e/private','/x#y','/foo?key=bad','/a\b'])('C09 refuses path authority %s before fetch',async path=>{
  let calls=0;
  await expect(tryMock(grant,key,binding,{...request,path},async()=>{calls++;return new Response('');})).rejects.toThrow();
  expect(calls).toBe(0);
});

it('C09 refuses expired, document, untrusted member destination and private API grants',async()=>{
  let calls=0;
  for(const row of [{...grant,expiresAt:0},{...grant,purpose:'view' as const},{...grant,baseUrl:'https://other.test/mock/'+id},{...grant,baseUrl:'https://control.test/api/'+id}]){
    await expect(tryMock(row,key,binding,request,async()=>{calls++;return new Response('');})).rejects.toThrow();
  }
  expect(calls).toBe(0);
});
