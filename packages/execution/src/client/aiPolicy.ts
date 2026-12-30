import { z } from 'zod';
import type { AiContextPreview, AiResolvedInvocation } from '@apitern/core';
import { createMemberExecutionRequest, type MemberBinding } from './memberHttp.js';
import { ExecutionHttpError } from './http.js';

const policyDecision = z.object({
  revision: z.string().regex(/^[a-f0-9]{64}$/), target: z.string().max(64),
  mode: z.enum(['gateway','approved','personal']),
}).strict();
function safeFailure(error:unknown): Error {
  const code = error instanceof ExecutionHttpError ? error.code : undefined;
  return new Error(code && ['ai_denied','ai_quota','ai_changed','ai_upstream','ai_invalid'].includes(code)
    ? 'ai-policy-'+code.slice(3) : 'ai-policy-unavailable');
}

/** Captured by a trusted host. No renderer/CLI input can specify a control origin or supply a decision. */
export function captureAiPolicy(binding:Pick<MemberBinding,'serverId'|'token'|'assertCurrent'>,
    scope:{workspaceId:string;projectId:string}, fetcher?:typeof fetch) {
  const path='workspaces/'+encodeURIComponent(scope.workspaceId)+'/projects/'+encodeURIComponent(scope.projectId)+'/ai/';
  return async (preview: AiContextPreview, resolved: AiResolvedInvocation, signal: AbortSignal) => {
    const intent={
      purpose:preview.purpose,withBody:preview.included.includes('contract:request-body')||preview.evidence.some(e=>e.kind==='body'),
      history:preview.purpose==='report-analysis'||!!preview.source.observation,
      baseUrl:resolved.connection.baseUrl,model:resolved.model.modelId,protocol:resolved.model.protocol,
    };
    const authorize=async (s:AbortSignal)=>{
      try {
        return await createMemberExecutionRequest(binding,fetcher,s)('POST',path+'preview',intent,policyDecision);
      } catch(error) { s.throwIfAborted(); throw safeFailure(error); }
    };
    const decision=await authorize(signal);
    const managed=decision.mode!=='personal';
    const invocation=structuredClone(resolved);
    if(managed) {
      invocation.model.streaming=false;
      invocation.connection.auth={kind:'none'};
      invocation.connection.headers={};
      delete invocation.connection.credentialRef;
    }
    const assertCurrent=async (s:AbortSignal)=>{
      const current=await authorize(s);
      if(decision.revision!==current.revision||decision.mode!==current.mode||decision.target!==current.target)
        throw new Error('ai-policy-changed');
    };
    let failure:Error|undefined;
    return {
      mode:decision.mode, target:decision.target, managed, resolved:invocation, assertCurrent,
      failure:()=>failure,
      async send(init:RequestInit,personal?:()=>Promise<Response>,beforeManagedSend?:(signal:AbortSignal)=>Promise<void>):Promise<Response>{
        const s=init.signal??signal;
        try {
          await assertCurrent(s);
          if(!managed && personal)return personal();
          if(!managed||typeof init.body!=='string')throw new Error('ai-policy-denied');
          const data={intent,revision:decision.revision,payload:JSON.parse(init.body)};
          // The member token can take time to resolve. Recheck the caller's preview at dispatch.
          const invoke:typeof fetch|undefined=beforeManagedSend?async(input,request)=>{
            const active=request?.signal??s;
            await beforeManagedSend(active);
            binding.assertCurrent();
            active.throwIfAborted();
            return (fetcher??globalThis.fetch)(input,request);
          }:fetcher;
          const result=await createMemberExecutionRequest(binding,invoke,s)('POST',path+'invoke',data,z.record(z.string(),z.unknown()));
          return Response.json(result);
        } catch(error) {
          s.throwIfAborted();
          failure=error instanceof Error && error.message.startsWith('ai-policy-')?error:safeFailure(error);
          throw failure;
        }
      },
    };
  };
}
export type AiPolicyResolver=ReturnType<typeof captureAiPolicy>;
export type AiPolicyPlan=Awaited<ReturnType<AiPolicyResolver>>;
