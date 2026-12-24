import {capabilities} from "./capabilities.js";
import type {Operation} from "./operations.js";

import type {McpSource} from "../mcp/source.js";

export async function closeOperations(_source:McpSource){}
export const operations:Operation[]=[capabilities];
