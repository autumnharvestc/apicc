import { z } from "zod";
import { sanitizeNodeName } from "@apitern/core/node-name";
import { validateRequestAddress } from "@apitern/core/request/address";
import { ContainerSettingsSchema, OperationSchema, StringRecordSchema, type ContractProject } from "@apitern/core/schema";
import { ProjectLocatorSchema } from "./locations.js";
import { locateContainer } from "./directoryChange.js";

export const ContainerValueSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string(),
  variables: StringRecordSchema(z.string()).optional(),
  baseUrls: StringRecordSchema(z.string()).optional(),
  settings: ContainerSettingsSchema,
  preOperations: z.array(OperationSchema),
  postOperations: z.array(OperationSchema),
}).strict();
export type ContainerValue = z.output<typeof ContainerValueSchema>;
const containerId = z.string().uuid();
export const ContainerSettingsSaveSchema = z.object({
  root: z.string().min(1), locator: ProjectLocatorSchema, revision: z.string().min(1),
  path: z.string().min(1).max(8192).refine(path => path.split("/").every(id => containerId.safeParse(id).success)),
  value: ContainerValueSchema,
}).strict();
export type ContainerSettingsSave = z.output<typeof ContainerSettingsSaveSchema>;
export function validModuleUrl(baseUrl: string) {
  return (["http", "websocket"] as const).some(protocol => !validateRequestAddress({ protocol, baseUrl, path: "" }));
}

/** Only explicit environment cells owned by this module are editable here. */
export function readContainerValue(project: ContractProject, path: string): ContainerValue {
  const node = locateContainer(project, path);
  return {
    name: node.name, description: node.description ?? "", settings: node.settings ?? {},
    preOperations: node.preOperations, postOperations: node.postOperations,
    ...("variables" in node ? {
      variables: node.variables,
      baseUrls: Object.fromEntries(project.environments.flatMap(env =>
        Object.hasOwn(env.baseUrls, node.id) ? [[env.id, env.baseUrls[node.id]!]] : [])),
    } : {}),
  };
}

/** Apply to a private candidate. Local and online writes share the exact same field boundary. */
export function applyContainerValue(project: ContractProject, path: string, value: ContainerValue) {
  const node = locateContainer(project, path);
  if ("variables" in node) {
    if (!value.variables || !value.baseUrls) throw Error("container-incomplete");
    if (Object.keys(value.baseUrls).some(id => !project.environments.some(env => env.id === id))) throw Error("container-conflict");
    node.variables = value.variables;
    for (const env of project.environments) {
      const url = value.baseUrls[env.id];
      if (url && url !== env.baseUrls[node.id] && !validModuleUrl(url)) throw Error("container-url");
      if (url === undefined) delete env.baseUrls[node.id];
      else env.baseUrls[node.id] = url;
    }
  } else if (value.variables || value.baseUrls) throw Error("container-folder");
  if (node.name !== value.name) node.name = sanitizeNodeName(value.name);
  if (value.description) node.description = value.description;
  else delete node.description;
  if (Object.keys(value.settings).length) node.settings = value.settings;
  else delete node.settings;
  node.preOperations = value.preOperations;
  node.postOperations = value.postOperations;
}
