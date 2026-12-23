import { expect, it } from 'vitest';
import { selectedDefinitionOrigins } from '../../src/collaboration/projectSave.js';

const id = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const path = 'collections/' + other + '/apis/' + id + '/api.yaml';
const file = {
  path,
  content: 'formatVersion: 1\nid: ' + id + '\nmetadata:\n  name: Renamed\n  status: published\n  version: "2"\nrequest:\n  secret: never-show',
};
it('V02 resolves a released API by ID even when renamed and omits all content outside the selection', () => {
  const unrelated = {path: path.replace(id, other), content: file.content.replace(id,other)};
  expect(selectedDefinitionOrigins([unrelated, file], [id])).toEqual([{id, name:'Renamed', status:'published', version:'2'}]);
  expect(selectedDefinitionOrigins([unrelated], [id])).toEqual([{id}]);
});
it('V02 never resolves ambiguous IDs, corrupt metadata or a different API at the same path', () => {
  for (const files of [[file,file], [{path,content:'invalid'}], [{path,content:file.content.replace(id,other)}]]) {
    expect(selectedDefinitionOrigins(files, [id])).toEqual([{id}]);
  }
});
