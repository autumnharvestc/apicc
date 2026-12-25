import { createHash } from "node:crypto";
import { existsSync,lstatSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** A delegate and a human may share a member ID but must never share an installation. */
export function protocolHome(deps:{pluginsHomeDir?:string;mcpHomeDir?:string},subjectId?:string) {
  const base=deps.pluginsHomeDir??deps.mcpHomeDir??homedir();
  if(!subjectId)return base;
  let directory=base;
  for(const part of [".apicc","delegated-protocols",createHash("sha256").update(subjectId).digest("hex")]){
    directory=join(directory,part);
    if(existsSync(directory)&&lstatSync(directory).isSymbolicLink())throw new Error("protocol-market-unavailable");
  }
  return directory;
}
