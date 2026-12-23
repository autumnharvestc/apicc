package com.autumnharvestc.server.execution.jobs;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import java.util.UUID;
import static org.junit.jupiter.api.Assertions.*;

class DebugTargetIndexTest {
    @Test void associatesOnlyExplicitMatchingDebugTargets() {
        var target=new ObjectMapper().createObjectNode().put("kind","debug");
        var api=UUID.randomUUID().toString();
        var invocation=target.putObject("invocation").put("mode","request");
        invocation.putObject("locator").put("apiId",api);
        assertEquals(api,JobRepo.debugApi(target));
        invocation.put("mode","case");
        var selected=invocation.putObject("case").put("apiId",api);
        assertEquals(api,JobRepo.debugApi(target));
        selected.put("apiId",UUID.randomUUID().toString());
        assertNull(JobRepo.debugApi(target));
        invocation.put("mode","free");
        assertNull(JobRepo.debugApi(target));
        target.put("kind","suite");
        invocation.put("mode","request");
        assertNull(JobRepo.debugApi(target));
    }
}
