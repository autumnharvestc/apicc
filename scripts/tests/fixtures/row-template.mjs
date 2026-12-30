import { rowDocuments } from '../../acceptance/workspace-template.mjs';

// Minimal independent project around the reviewed API, cases, dataset and suites.
const id=n=>'82000000-0000-4000-8000-'+String(n).padStart(12,'0');
const group='groups/'+id(2), project=group+'/projects/'+id(3), collection=project+'/collections/'+id(5);
export function rowTemplate(legacy=false){
  return new Map([
    ...rowDocuments(legacy),
    [legacy?'apicc.workspace.yaml':'apitern.workspace.yaml','formatVersion: 1\nid: '+id(1)+'\nname: 发布验收工作区\nvariables: {}\ngroupOrder:\n  - '+id(2)+'\n'],
    [group+'/group.yaml','id: '+id(2)+'\nname: 验证分组\ndefault: true\nprojectOrder:\n  - '+id(3)+'\n'],
    [project+'/project.yaml','id: '+id(3)+'\nname: 发布验收项目\nvariables:\n  fixtureOrigin: http://127.0.0.1:18467\n  item: alpha\n'+
      '  fixtureWsOrigin: ws://127.0.0.1:18467\nglobals:\n  query: []\n  headers: []\n  cookies: []\n  body: []\n'+
      'environments: []\nworkflows: []\nstressPolicy: {}\ncollectionOrder:\n  - '+id(5)+'\nmodelOrder: []\ncomponentOrder: []\n'+
      'datasetOrder:\n  - '+id(41)+'\nsuiteOrder:\n  - '+id(42)+'\n  - '+id(43)+'\n'],
    [collection+'/collection.yaml','id: '+id(5)+'\nname: 订单接口\nvariables: {}\npreOperations: []\npostOperations: []\nfolderOrder: []\napiOrder:\n  - '+id(34)+'\n'],
    [collection+'/apis/'+id(34)+'/design.md','# 数据驱动查询\n'],
  ]);
}
