import {collectionOperations} from "./collection.js";
import {aiOperations} from "./ai.js";
import {historyOperations} from "./history.js";
import {planOperations} from "./plans.js";
import {capabilities} from "./capabilities.js";
import type {Operation} from "./operations.js";

import {transferOperations} from "./transfer.js";
import {syncOperations} from "./sync.js";
import {versionOperations} from "./versions.js";
import {localMockOperations,closeLocalMock} from "./mock.js";
import {teamOperations} from "./team.js";
import {changeOperations} from "./changes.js";
import type {McpSource} from "../mcp/source.js";
import {closeStress,stressOperations} from "./stress.js";

export async function closeOperations(source:McpSource){await Promise.all([closeStress(source),closeLocalMock(source)]);}
export const operations:Operation[]=[capabilities,...collectionOperations,...planOperations,...historyOperations,...aiOperations,...changeOperations,...stressOperations,...teamOperations,...versionOperations,...localMockOperations,...syncOperations,...transferOperations];
