import { describe,expect,it } from 'vitest';
import { prepareAiContext, type AiContextInput } from '../../src/ai/context.js';
import { createProjectSnapshot } from '../../src/assets/snapshot.js';
import { contractExecutionIds as ids, createContractExecutionProject } from '../helpers/contractExecutionFixtures.js';

function input(online:boolean):AiContextInput {
  const project=createContractExecutionProject('https://api.example.com');
  const asset=project.collections[0]!.folders[0]!.folders[0]!.apis[0]!;
  const request=asset.contract.request;
  if(request.protocol!=='http'||request.headers[0]?.kind!=='inline'||request.query[0]?.kind!=='inline')throw Error('fixture');
  request.path='/MARK_PATH?field=MARK_QUERY';
  request.headers[0].value='MARK_HEADER';
  request.query[0].value='MARK_QUERY';
  request.query[0].schema={kind:'scalar',type:'string',examples:['MARK_EXAMPLE']};
  request.cookies=[{...request.headers[0],id:'10000000-0000-4000-8000-000000000036',name:'session',value:'MARK_COOKIE'}];
  request.body={kind:'multipart',entries:[
    {kind:'text',id:'10000000-0000-4000-8000-000000000037',name:'notes',value:'MARK_BODY',enabled:true},
    {kind:'file',id:'10000000-0000-4000-8000-000000000038',name:'file',file:{path:'MARK_ATTACHMENT'},enabled:true}]};
  asset.cases[0]!.preOperations=[{type:'script',id:'prepare',content:'MARK_SCRIPT'}];
  project.datasets=[{formatVersion:1,id:'10000000-0000-4000-8000-000000000039',name:'data',columns:['row'],rows:[{row:'MARK_ROW'}]}];
  const snapshot=createProjectSnapshot(project);
  return {purpose:'case-suggestion',snapshot,context:snapshot.context,bodySelection:[],
    source:{...(online?{kind:'online' as const,serverIdentity:'server',memberIdentity:'member',workspaceId:'ws',groupId:'group',serverProjectId:'p',projectVersion:'1'}
      :{kind:'local' as const,rootIdentity:'root'}),bindingId:'preview',projectId:project.id,definitionRevision:snapshot.definitionRevision,editRevision:0},
    target:{collectionId:ids.collection,folderIds:[ids.outerFolder,ids.innerFolder],apiId:ids.contract}};
}
describe.each([false,true])('AI outbound field selection (online=%s)',online=>{
  it('checks both evidence and prompt copies with unique markers and explicit body opt-in',()=>{
    const source=input(online);
    const text=(ctx:AiContextInput)=>prepareAiContext(ctx).messages.map(m=>m.content).join('\n');
    const ordinary=text(source);
    for(const marker of ['MARK_PATH','MARK_QUERY','MARK_HEADER','MARK_EXAMPLE'])expect(ordinary).toContain(marker);
    expect(ordinary).not.toMatch(/MARK_(COOKIE|SCRIPT|BODY|ATTACHMENT|ROW)/);
    const preview=prepareAiContext({...source,excludeFields:['path','query','headers','cookies','examples'],bodySelection:['contract:request-body']});
    expect(preview.messages[1]?.content).toContain('MARK_BODY');
    expect(JSON.stringify(preview.messages)).not.toMatch(/MARK_(PATH|HEADER|QUERY|EXAMPLE|COOKIE|SCRIPT|ATTACHMENT|ROW)/);
    expect(JSON.stringify(preview.evidence)).not.toContain('MARK_HEADER');
    expect(preview.resource).toMatchObject({project:'snapshot-project', api:'snapshot-request'});
    expect(text(source)).toEqual(ordinary);
  });
  it('removes attached query strings independently and rejects unknown field names',()=>{
    const source=input(online);
    const text=prepareAiContext({...source,excludeFields:['query']}).messages[1]!.content;
    expect(text).toContain('MARK_PATH');
    expect(text).not.toContain('MARK_QUERY');
    expect(()=>prepareAiContext({...source,excludeFields:['unsupported']})).toThrow('field-selection-unavailable');
  });
});
