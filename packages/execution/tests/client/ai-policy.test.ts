import { expect,it } from 'vitest';
import * as client from '../../src/client/index.js';
import type { AiContextPreview,AiResolvedInvocation } from '@apitern/core';

const binding={serverId:'https://org.invalid/api/v1',assertCurrent(){},token:()=> 'member-token'};
const target={workspaceId:'1',projectId:'2'};
const resolved={ purpose:'case-suggestion',model:{modelId:'chat',protocol:'openai-chat-completions',streaming:true},
  connection:{baseUrl:'https://example.invalid/v1',headers:{'X-Private':'personal'},auth:{kind:'bearer'},credentialRef:'private'} } as unknown as AiResolvedInvocation;
const preview={ purpose:'case-suggestion', source:{kind:'online'},included:['contract:request-body'],evidence:[] } as unknown as AiContextPreview;
const signal=new AbortController().signal;
it('uses the captured member to authorize every attempt and routes only the payload through the workspace',async()=>{
  const calls:{url:string;body:string;headers:Headers}[]=[];
  let revision='a'.repeat(64);
  const policy=client.captureAiPolicy(binding,target,async (input,init)=>{
    const url=String(input);calls.push({url,body:String(init?.body),headers:new Headers(init?.headers)});
    return Response.json(url.endsWith('/preview')?{mode:'gateway',revision,target:'office'}:{answer:'ok'});
  });
  const plan=await policy(preview,resolved,signal);
  expect(plan.resolved.connection.auth.kind).toBe('none');
  expect(plan.resolved.connection.headers).toEqual({});
  expect(plan.resolved.model.streaming).toBe(false);
  const response=await plan.send({body:'{"model":"chat","prompt":"payload"}',headers:{Authorization:'Bearer personal'},signal});
  expect(await response.json()).toEqual({answer:'ok'});
  expect(calls.map(c=>c.url.split('/').at(-1))).toEqual(['preview','preview','invoke']);
  expect(calls.every(c=>c.url.startsWith(binding.serverId+'/workspaces/1/projects/2/ai/')&&c.headers.get('authorization')==='Bearer member-token'&&!c.body.includes('personal'))).toBe(true);
  expect(calls[0]?.body).not.toContain('payload');
  expect(JSON.parse(calls[0]!.body)).toMatchObject({withBody:true,history:false,model:'chat'});
  expect(JSON.parse(calls[2]!.body)).toMatchObject({revision,payload:{prompt:'payload'}});
  revision='b'.repeat(64);
  await expect(plan.send({body:'{}',signal})).rejects.toThrow('ai-policy-changed');
  expect(calls.filter(call=>call.url.endsWith('/invoke'))).toHaveLength(1);
});
it('never downgrades an unavailable policy service to a personal connection',async()=>{
  const prepare=client.captureAiPolicy(binding,target,async ()=>Response.json({}, {status:404}));
  await expect(prepare(preview,resolved,signal)).rejects.toThrow('ai-policy-unavailable');
});

it('A10 checks the desktop configuration after managed token resolution and before POST invoke',async()=>{
  let tokens=0, guards=0, sends=0;
  const plan=await client.captureAiPolicy({...binding,token:()=>{tokens++;return 'trusted-member';}},target,async input=>{
    if(String(input).endsWith('/invoke'))sends++;
    return Response.json({mode:'gateway',revision:'a'.repeat(64),target:'office'});
  })(preview,resolved,signal);
  await expect(plan.send({body:'{}',signal},undefined,async()=>{
    guards++;
    if(tokens===3)throw new Error('ai-configuration-changed');
  })).rejects.toThrow();
  expect({tokens,guards,sends}).toEqual({tokens:3,guards:1,sends:0});
});
