import {
  isFullOnlineJob, SuiteExportSourceSchema, type SuiteExportSource, type OnlineLocalResult, type OnlineJob, type OnlineReport,
} from "../../../../shared/online/execution.js";

import { indexSuiteRows, suiteTaskMatches } from "../../../../shared/online/suiteIdentity.js";

/** Only enable export when the view actually belongs to this project and execution. */
export function suiteExportSource(projectId?:string, local?:OnlineLocalResult|null, job?:OnlineJob, report?:OnlineReport|null,
  index?:ReturnType<typeof indexSuiteRows>):SuiteExportSource|undefined {
  if (!projectId) return;
  const output = local?.output ?? report?.output;
  if (output?.kind!=="suite" || output.result.suite?.projectId!==projectId) return;
  const rows=index ?? indexSuiteRows(output.result);
  if (!rows.valid || rows.result!==output.result) return;
  const suite={suiteRunId:output.result.suite.suiteRunId,suiteId:output.result.collectionId,projectId};
  if (local) return SuiteExportSourceSchema.safeParse({...suite,location:{kind:"local"},runId:local.runId}).data;
  if (!job || !isFullOnlineJob(job) || job.reportState!=="archived" || job.executionId!==report?.executionId ||
    job.jobId!==job.task.jobId || job.executionId!==job.task.executionId ||
    !suiteTaskMatches(output.result,job.task)) return;
  return SuiteExportSourceSchema.safeParse({...suite,location:{kind:"agent",agentId:job.agentId},runId:job.jobId,executionId:job.executionId}).data;
}
