import type { ApiRequest } from "@apicc/core";
type Body = Extract<ApiRequest,{protocol:"http"}>["body"];
export const bodyKinds = ["none","json","xml","text","graphql","urlencoded","multipart","binary"] as const;

export function editBodyKind(previous: Body, kind: string): Body {
  if (previous.kind === kind) return previous;
  switch(kind) {
    case "none": return {kind};
    case "json": case "xml": case "text": return {kind,content:""};
    case "graphql": return {kind,query:"",variables:""};
    case "urlencoded": return {kind,fields:[]};
    case "multipart": return {kind,entries:[]};
    case "binary": return {kind,file:{path:""},contentType:"application/octet-stream"};
    default: return previous;
  }
}
