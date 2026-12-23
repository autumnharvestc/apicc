package com.autumnharvestc.server.sync;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
class SyncRetentionTest extends SyncApplicationHttpFixture {
    @Autowired com.autumnharvestc.server.collaboration.artifacts.CollaborationStorage storage;
    @Autowired com.autumnharvestc.server.collaboration.policy.CollaborationPolicyService collaborationPolicy;
    @Test void allRealPersistedSynchronizationDomainsAreChargedAsUtf8ContentAndMetadata() throws Exception {
        var policySave=json.createObjectNode().put("formatVersion",1).put("intentId",newIntent()).put("expectedRevision","0");policySave.set("policy",json.createObjectNode().put("formatVersion",1).put("scope","project").put("revision","1").put("historyRetentionDays",29));sourceRequest("PUT","/policy",f.owner(),policySave).andExpect(status().isOk());var source=createUrlSource("/fast");var view=checkToCandidate(source);var receipt=body(sourceRequest("POST","/applications",editor(),application(view)).andExpect(status().isOk()));
        long persisted=0;for(var column:java.util.Map.of("sync_sources",java.util.List.of("source_json","mapping_json","baseline_json"),"sync_checks",java.util.List.of("details_json","state"),"sync_candidates",java.util.List.of("fixed_json"),"sync_history",java.util.List.of("history_json","before_content","after_content"),"sync_operations",java.util.List.of("response_json","request_hash","intent_id","kind"),"sync_policies",java.util.List.of("policy_json")).entrySet()){for(String field:column.getValue())for(String text:jdbc.queryForList("SELECT "+field+" FROM "+column.getKey()+" WHERE project_id=?",String.class,Long.parseLong(f.project())))if(text!=null)persisted+=text.getBytes(java.nio.charset.StandardCharsets.UTF_8).length;}
        assertThat(storage.usage(Long.parseLong(f.workspace()),Long.parseLong(f.project())).actualBytes()).isGreaterThanOrEqualTo(persisted);assertThat(receipt.path("status").asText()).isEqualTo("committed");
    }
    @Test void finiteProjectQuotaRejectsANewApplyAndKeepsTheProtectedCandidate() throws Exception {
        var actor=users.findById(Long.parseLong(f.owner().id())).orElseThrow();var patch=json.createObjectNode().put("expectedRevision",0);patch.set("settings",json.createObjectNode().put("maxProjectStorageBytes",8388608));collaborationPolicy.write(actor,Long.parseLong(f.workspace()),Long.parseLong(f.project()),patch);
        var current=assets.get(actor,f.workspace(),f.project());var file=current.files().stream().filter(entry->entry.path().equals("project.yaml")).findFirst().orElseThrow();var delta=json.createObjectNode().put("format","contract-files-v1").put("contractProjectId",current.contractProjectId()).put("expectedVersion","2");delta.putArray("changes").addObject().put("path","project.yaml").put("content",file.content().replace("name: T9","name: "+"x".repeat(3*1024*1024)));delta.putArray("deletes");mvc.perform(put(f.projectUrl()+"/assets").header("Authorization","Bearer "+f.owner().token()).contentType("application/json").content(delta.toString())).andExpect(status().isOk());
        var source=body(sourceRequest("POST","/sources",f.owner(),write(sourceBody("url").put("url",node.info.path("origin").asText()+"/fast")).put("expectedAssetVersion","3")).andExpect(status().isCreated()));var accepted=submit(source,checkBody().put("expectedAssetVersion","3"));var done=awaitCheck(accepted.path("checkId").asText());assertThat(done.path("state").asText()).withFailMessage(done.toString()).isEqualTo("succeeded");var view=candidate(done.path("candidateId").asText());assertThat(view.path("applicable").asBoolean()).isTrue();var request=application(view);sourceRequest("POST","/applications",editor(),request).andExpect(status().isConflict());assertThat(currentVersion()).isEqualTo("3");assertThat(candidate(done.path("candidateId").asText()).path("applicable").asBoolean()).isTrue();assertThat(applicationMutationCount(request.path("intentId").asText())).isZero();
    }

    @Autowired SyncRetentionService retention;
    @Test void historyRetentionWindowReleasesOldOwnerWhileCurrentHistoryAndReceiptIdentityStayProtected() throws Exception {
        var source=createUrlSource("/fast");var first=body(sourceRequest("POST","/applications",editor(),application(checkToCandidate(source))).andExpect(status().isOk()));var accepted=submit(source,checkBody().put("expectedAssetVersion","3"));var done=awaitCheck(accepted.path("checkId").asText());assertThat(done.path("state").asText()).isEqualTo("succeeded");var second=body(sourceRequest("POST","/applications",editor(),application(candidate(done.path("candidateId").asText()))).andExpect(status().isOk()));
        jdbc.update("UPDATE sync_history SET created_at=DATEADD('DAY',-31,CURRENT_TIMESTAMP) WHERE project_id=?",Long.parseLong(f.project()));jdbc.update("UPDATE sync_operations SET created_at=DATEADD('DAY',-31,CURRENT_TIMESTAMP) WHERE project_id=?",Long.parseLong(f.project()));jdbc.update("UPDATE sync_candidates SET expires_at=DATEADD('DAY',-1,CURRENT_TIMESTAMP) WHERE project_id=?",Long.parseLong(f.project()));
        storage.cleanupIfDue(Long.parseLong(f.workspace()),Long.parseLong(f.project()));assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sync_history WHERE project_id=? AND id=?",Integer.class,Long.parseLong(f.project()),first.path("historyId").asText())).isZero();assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sync_history WHERE project_id=? AND id=?",Integer.class,Long.parseLong(f.project()),second.path("historyId").asText())).isEqualTo(1);assertThat(jdbc.queryForObject("SELECT baseline_revision FROM sync_sources WHERE project_id=?",String.class,Long.parseLong(f.project()))).isEqualTo("2");assertThat(jdbc.queryForObject("SELECT reference_count FROM sync_history WHERE project_id=? AND id=?",Integer.class,Long.parseLong(f.project()),second.path("historyId").asText())).isGreaterThan(0);
    }

    @Test void protectedHistoryCountCannotBeDeletedToAdmitANewApplication() throws Exception {
        var source=createUrlSource("/fast");var patch=json.createObjectNode().put("formatVersion",1).put("intentId",newIntent()).put("expectedRevision","0");patch.set("policy",json.createObjectNode().put("formatVersion",1).put("scope","project").put("revision","1").put("historyMaxEntries",1));sourceRequest("PUT","/policy",f.owner(),patch).andExpect(status().isOk());var first=body(sourceRequest("POST","/applications",editor(),application(checkToCandidate(source))).andExpect(status().isOk()));var accepted=submit(source,checkBody().put("expectedAssetVersion","3"));var check=awaitCheck(accepted.path("checkId").asText());assertThat(check.path("state").asText()).isEqualTo("succeeded");sourceRequest("POST","/applications",editor(),application(candidate(check.path("candidateId").asText()))).andExpect(status().isConflict());assertThat(currentVersion()).isEqualTo("3");assertThat(readOwnOperation(first.path("intentId").asText())).isEqualTo(first);
    }

    @Test void releasingAnUnreachedResolveBarrierDoesNotBlockTheNextOperation() throws Exception {
        var view=checkToCandidate(createUrlSource("/fast"));
        control("/hold-resolve");
        control("/release-resolve");
        assertThat(application(view).path("decisionsDigest").asText()).hasSize(64);
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans={false,true})
    void activeRollbackOwnsItsPersistedHistoryUntilItsFinalTransactionSettles(boolean competingApply) throws Exception {
        var source=createUrlSource("/fast");
        var first=body(sourceRequest("POST","/applications",editor(),application(checkToCandidate(source))).andExpect(status().isOk()));
        long w=Long.parseLong(f.workspace()),p=Long.parseLong(f.project());
        String historyId=first.path("historyId").asText();
        // A newer baseline already present at admission must refuse the rollback before RPC.
        // To test ownership during the RPC, admit it first, then move the source head.
        var next=competingApply?submit(source,checkBody().put("expectedAssetVersion","3")):null;
        var competing=competingApply?application(candidate(awaitCheck(next.path("checkId").asText()).path("candidateId").asText())):null;
        if(!competingApply)editProjectWithCurrentVersion();
        var request=json.createObjectNode().put("formatVersion",1).put("intentId",newIntent())
            .put("sourceId",source.path("id").asText()).put("historyId",historyId)
            .put("expectedAssetVersion",currentVersion()).put("expectedSourceRevision","1");
        var preview=body(sourceRequest("POST","/rollbacks/preview",editor(),request).andExpect(status().isOk()));
        request.put("previewDigest",preview.path("digest").asText());
        java.nio.file.Files.deleteIfExists(node.directory.resolve("resolve-held"));
        control("/hold-resolve");
        var pending=java.util.concurrent.CompletableFuture.supplyAsync(()->{
            try{return sourceRequest("POST","/rollbacks",editor(),request).andReturn().getResponse();}
            catch(Exception e){throw new java.util.concurrent.CompletionException(e);}
        });
        try {
            awaitNode("resolve-held");
            if(competingApply)sourceRequest("POST","/applications",editor(),competing).andExpect(status().isOk());
            jdbc.update("UPDATE sync_history SET created_at=DATEADD('DAY',-31,CURRENT_TIMESTAMP) WHERE project_id=? AND id=?",p,historyId);
            jdbc.update("UPDATE sync_operations SET created_at=DATEADD('DAY',-31,CURRENT_TIMESTAMP) WHERE project_id=?",p);
            retention.cleanup(w,p);
            var owners=jdbc.queryForObject("SELECT active_owners_json FROM sync_history WHERE project_id=? AND id=?",String.class,p,historyId);
            assertThat(json.readTree(owners).size()).isEqualTo(1);
            if(competingApply) {
                // No source or unexpired receipt owns this history now. Only the active pin keeps it alive.
                assertThat(jdbc.queryForObject("SELECT reference_count FROM sync_history WHERE project_id=? AND id=?",Integer.class,p,historyId)).isEqualTo(1);
            }
        } finally {
            control("/release-resolve");
        }
        var response=pending.get(10,java.util.concurrent.TimeUnit.SECONDS);
        assertThat(response.getStatus()).isEqualTo(competingApply?409:200);
        if(competingApply) {
            assertThat(json.readTree(response.getContentAsByteArray()).path("code").asText()).isEqualTo("SYNC_ROLLBACK_CURRENT_CHANGED");
            assertThat(applicationMutationCount(request.path("intentId").asText())).isZero();
        }
        assertThat(readOwnOperation(first.path("intentId").asText())).isEqualTo(first);
        assertThat(currentVersion()).isEqualTo(competingApply?"4":"5");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sync_history WHERE project_id=? AND id=?",Integer.class,p,historyId)).isZero();
    }
    @Autowired com.autumnharvestc.server.collaboration.policy.DeploymentPolicyProperties deployment;
    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(strings={"cancel","failure"})
    void loweredQuotaStillAllowsTheRealReadToCancelOrFailAndReleaseItsSnapshot(String ending) throws Exception {
        var source=retainedQuotaCandidates();
        String barrier=java.util.UUID.randomUUID().toString();var blocked=body(sourceRequest("POST","/sources",f.owner(),write(sourceBody("url").put("url",node.info.path("origin").asText()+"/blocked/"+barrier)).put("expectedAssetVersion",currentVersion())).andExpect(status().isCreated()));var accepted=submit(blocked,checkBody().put("expectedAssetVersion",currentVersion()));var old=deployment.getDefaults();
        try{
            awaitNode("received-"+barrier);long w=Long.parseLong(f.workspace()),p=Long.parseLong(f.project());
            var candidatesBefore=jdbc.queryForMap("SELECT COUNT(*) AS candidate_count,COALESCE(SUM(OCTET_LENGTH(fixed_json)),0) AS candidate_bytes FROM sync_candidates WHERE workspace_id=? AND project_id=?",w,p);
            long occupiedBeforeCleanup=storage.usage(w,p).occupiedBytes();retention.cleanup(w,p);
            var candidatesAfter=jdbc.queryForMap("SELECT COUNT(*) AS candidate_count,COALESCE(SUM(OCTET_LENGTH(fixed_json)),0) AS candidate_bytes FROM sync_candidates WHERE workspace_id=? AND project_id=?",w,p);
            var checkAfterCleanup=body(sourceRequest("GET","/checks/"+accepted.path("checkId").asText(),editor(),null).andExpect(status().isOk()));
            boolean snapshotAfterCleanup=json.readTree(jdbc.queryForObject("SELECT details_json FROM sync_checks WHERE workspace_id=? AND project_id=? AND id=?",String.class,w,p,accepted.path("checkId").asText())).has("snapshot");
            long before=storage.usage(w,p).occupiedBytes();var factsBeforeQuota=json.createObjectNode().put("ending",ending).put("occupiedBeforeCleanup",occupiedBeforeCleanup).put("occupiedAfterCleanup",before).put("state",checkAfterCleanup.path("state").asText()).put("snapshot",snapshotAfterCleanup);factsBeforeQuota.set("candidatesBefore",json.valueToTree(candidatesBefore));factsBeforeQuota.set("candidatesAfter",json.valueToTree(candidatesAfter));System.out.println("CI94_RETENTION_PRECONDITION "+factsBeforeQuota);
            assertThat(checkAfterCleanup.path("state").asText()).isEqualTo("running");assertThat(snapshotAfterCleanup).isTrue();assertThat(((Number)candidatesAfter.get("CANDIDATE_COUNT")).longValue()).isEqualTo(3);assertThat(before).isGreaterThan(8388608);
            deployment.setDefaults(json.convertValue(java.util.Map.of("maxProjectStorageBytes",8388608L),com.autumnharvestc.server.collaboration.policy.DeploymentPolicyProperties.Defaults.class));if(ending.equals("cancel"))sourceRequest("POST","/checks/"+accepted.path("checkId").asText()+"/cancel",editor(),json.createObjectNode()).andExpect(status().isAccepted());else control("/release/"+barrier);var done=awaitCheck(accepted.path("checkId").asText());assertThat(done.path("state").asText()).withFailMessage(done.toString()).isEqualTo(ending.equals("cancel")?"cancelled":"failed");if(ending.equals("failure"))assertThat(done.path("reasonCode").asText()).isEqualTo("storage-limit");assertThat(jdbc.queryForObject("SELECT details_json FROM sync_checks WHERE project_id=? AND id=?",String.class,Long.parseLong(f.project()),accepted.path("checkId").asText())).doesNotContain("snapshot");long after=storage.usage(Long.parseLong(f.workspace()),Long.parseLong(f.project())).occupiedBytes();assertThat(after).isLessThan(before).isGreaterThan(8388608);var factResponse=java.net.http.HttpClient.newHttpClient().send(java.net.http.HttpRequest.newBuilder(java.net.URI.create(node.info.path("origin").asText()+"/control")).GET().build(),java.net.http.HttpResponse.BodyHandlers.ofString());var facts=json.readTree(factResponse.body());assertThat(facts.path("held").asInt()).isZero();assertThat(facts.path("retained").asInt()).isZero();System.out.println("T10_SETTLEMENT "+json.createObjectNode().put("ending",ending).put("beforeBytes",before).put("afterBytes",after).put("ceilingBytes",8388608).put("held",facts.path("held").asInt()).put("retained",facts.path("retained").asInt()));sourceRequest("POST","/sources/"+source.path("id").asText()+"/checks",editor(),checkBody().put("expectedAssetVersion",currentVersion())).andExpect(status().isConflict());}
        finally{deployment.setDefaults(old);control("/release/"+barrier);}
    }
    com.fasterxml.jackson.databind.JsonNode retainedQuotaCandidates() throws Exception {
        var actor=users.findById(Long.parseLong(f.owner().id())).orElseThrow();
        var file=assets.get(actor,f.workspace(),f.project()).files().stream().filter(entry->entry.path().equals("project.yaml")).findFirst().orElseThrow();
        writeLargeFile(file.content().replace("name: T9","name: "+"q".repeat(3*1024*1024)));
        com.fasterxml.jackson.databind.JsonNode first=null;
        // Superseded candidates may be reclaimed at any time; each source owns one live quota seed.
        for(int index=0;index<3;index++){
            var source=body(sourceRequest("POST","/sources",f.owner(),write(sourceBody("url").put("url",node.info.path("origin").asText()+"/fast-quota-"+index)).put("expectedAssetVersion",currentVersion())).andExpect(status().isCreated()));
            var done=awaitCheck(submit(source,checkBody().put("expectedAssetVersion",currentVersion())).path("checkId").asText());
            assertThat(done.path("state").asText()).withFailMessage(done+" RPC trace="+java.nio.file.Files.readString(node.directory.resolve("rpc-trace.jsonl"))).isEqualTo("succeeded");
            if(first==null)first=source;
        }
        long w=Long.parseLong(f.workspace()),p=Long.parseLong(f.project());retention.cleanup(w,p);
        long candidates=jdbc.queryForObject("SELECT COUNT(*) FROM sync_candidates WHERE workspace_id=? AND project_id=? AND expires_at>CURRENT_TIMESTAMP",Long.class,w,p);
        long bytes=jdbc.queryForObject("SELECT COALESCE(SUM(OCTET_LENGTH(fixed_json)),0) FROM sync_candidates WHERE workspace_id=? AND project_id=?",Long.class,w,p);
        for(var id:jdbc.queryForList("SELECT id FROM sync_candidates WHERE workspace_id=? AND project_id=?",String.class,w,p))assertThat(candidate(id).path("applicable").asBoolean()).isTrue();
        long occupied=storage.usage(w,p).occupiedBytes();
        System.out.println("T10_RETAINED_QUOTA_SEED "+json.createObjectNode().put("candidatesAfterCleanup",candidates).put("candidateBytes",bytes).put("occupiedBytes",occupied));
        assertThat(candidates).isEqualTo(3);assertThat(occupied).isGreaterThan(8388608);return first;
    }
    void writeLargeFile(String content) throws Exception {var delta=json.createObjectNode().put("format","contract-files-v1").put("contractProjectId","00000000-0000-4000-8000-000000000070").put("expectedVersion",currentVersion());delta.putArray("changes").addObject().put("path","project.yaml").put("content",content);delta.putArray("deletes");mvc.perform(put(f.projectUrl()+"/assets").header("Authorization","Bearer "+f.owner().token()).contentType("application/json").content(delta.toString())).andExpect(status().isOk());}
    void control(String path) throws Exception{java.net.http.HttpClient.newHttpClient().send(java.net.http.HttpRequest.newBuilder(java.net.URI.create(node.info.path("origin").asText()+path)).GET().build(),java.net.http.HttpResponse.BodyHandlers.discarding());}


    @Autowired SyncCheckService checkService;
    @Autowired SyncCheckWorker checkWorker;
    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(strings={"invalid-policy","other-fault"})
    void fix1MaintenanceSkipsOnlyInvalidSyncPolicyAndPreservesCollaborationCleanup(String variant) throws Exception {
        savePolicy("workspace","1","0",java.util.Map.of("maxNormalizeDepth",128));
        savePolicy("project","1","0",java.util.Map.of("maxNormalizeDepth",128));
        var source=createUrlSource("/fast");var receipt=applyCurrent(source);long w=Long.parseLong(f.workspace()),p=Long.parseLong(f.project());
        var auditPatch=json.createObjectNode().put("expectedRevision",0);auditPatch.set("settings",json.createObjectNode().put("maxProjectVersions",999));collaborationPolicy.write(users.findById(Long.parseLong(f.owner().id())).orElseThrow(),w,p,auditPatch);
        var auditIds=jdbc.queryForList("SELECT id FROM collaboration_management_audit WHERE workspace_id=? AND project_id=?",Long.class,w,p);assertThat(auditIds).isNotEmpty();
        jdbc.update("UPDATE collaboration_management_audit SET created_at_epoch_ms=1 WHERE workspace_id=? AND project_id=?",w,p);jdbc.update("UPDATE collaboration_storage_accounts SET last_cleanup_epoch_ms=0 WHERE workspace_id=? AND project_id=?",w,p);
        jdbc.update("UPDATE sync_candidates SET expires_at=DATEADD('DAY',-1,CURRENT_TIMESTAMP) WHERE workspace_id=? AND project_id=?",w,p);
        if(variant.equals("invalid-policy")){savePolicy("workspace","2","1",java.util.Map.of("maxNormalizeDepth",64));var view=body(sourceRequest("GET","/policy",f.owner(),null).andExpect(status().isOk()));assertThat(view.path("status").asText()).isEqualTo("invalid");assertThat(view.path("saved").path("maxNormalizeDepth").asInt()).isEqualTo(128);}
        else {var corrupt=(com.fasterxml.jackson.databind.node.ObjectNode)readOwnOperation(receipt.path("intentId").asText());corrupt.put("completedAtMs",0);jdbc.update("UPDATE sync_operations SET response_json=? WHERE workspace_id=? AND project_id=? AND intent_id=?",corrupt.toString(),w,p,receipt.path("intentId").asText());}
        var before=syncDatabaseSnapshot(w,p);long bytes=storage.usage(w,p).occupiedBytes();
        if(variant.equals("invalid-policy")){
            assertThatCode(()->storage.cleanupIfDue(w,p)).doesNotThrowAnyException();assertThat(jdbc.queryForList("SELECT id FROM collaboration_management_audit WHERE workspace_id=? AND project_id=? AND created_at_epoch_ms=1",Long.class,w,p)).isEmpty();assertThat(jdbc.queryForObject("SELECT last_cleanup_epoch_ms FROM collaboration_storage_accounts WHERE workspace_id=? AND project_id=?",Long.class,w,p)).isGreaterThan(0);assertThat(storage.usage(w,p).occupiedBytes()).isLessThan(bytes);assertThat(syncDatabaseSnapshot(w,p)).isEqualTo(before);
            int starts=sourceHostCalls();sourceRequest("POST","/sources/"+source.path("id").asText()+"/checks",editor(),checkBody().put("expectedAssetVersion",currentVersion())).andExpect(status().isConflict()).andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.code").value("SYNC_POLICY_INVALID"));assertThat(sourceHostCalls()).isEqualTo(starts);assertThat(syncDatabaseSnapshot(w,p)).isEqualTo(before);
            savePolicy("project","2","1",java.util.Map.of("maxNormalizeDepth",64));jdbc.update("UPDATE collaboration_storage_accounts SET last_cleanup_epoch_ms=0 WHERE workspace_id=? AND project_id=?",w,p);storage.cleanupIfDue(w,p);assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sync_candidates WHERE workspace_id=? AND project_id=?",Long.class,w,p)).isZero();assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sync_history WHERE workspace_id=? AND project_id=? AND id=?",Long.class,w,p,receipt.path("historyId").asText())).isEqualTo(1);
        }else {
            assertThatThrownBy(()->storage.cleanupIfDue(w,p)).isInstanceOfSatisfying(com.autumnharvestc.server.core.ApiException.class,error->assertThat(error.getCode()).isEqualTo("sync_receipt_integrity_mismatch"));assertThat(jdbc.queryForList("SELECT id FROM collaboration_management_audit WHERE workspace_id=? AND project_id=?",Long.class,w,p)).containsAll(auditIds);assertThat(jdbc.queryForObject("SELECT last_cleanup_epoch_ms FROM collaboration_storage_accounts WHERE workspace_id=? AND project_id=?",Long.class,w,p)).isZero();assertThat(syncDatabaseSnapshot(w,p)).isEqualTo(before);
        }
    }
    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(strings={"one-per-source","foreign-overflow"})
    void fix1HistoryCountIsPerSourceAndForeignProtectedOverflowCannotBlockAFirstApply(String variant) throws Exception {
        savePolicy("project","1","0",java.util.Map.of("historyMaxEntries",variant.equals("foreign-overflow")?2:1));var a=createUrlSource("/fast");var firstA=applyCurrent(a);
        if(variant.equals("foreign-overflow")){applyCurrent(a);savePolicy("project","2","1",java.util.Map.of("historyMaxEntries",1));}
        var b=body(sourceRequest("POST","/sources",f.owner(),write(sourceBody("url").put("url",node.info.path("origin").asText()+"/other").put("moduleId",secondModule)).put("expectedAssetVersion",currentVersion())).andExpect(status().isCreated()));var firstB=applyCurrent(b);long p=Long.parseLong(f.project());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sync_history WHERE project_id=? AND source_id=?",Long.class,p,a.path("id").asText())).isEqualTo(variant.equals("foreign-overflow")?2:1);assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM sync_history WHERE project_id=? AND source_id=?",Long.class,p,b.path("id").asText())).isEqualTo(1);
        String version=currentVersion();var request=application(checkCurrent(a));var before=syncDatabaseSnapshot(Long.parseLong(f.workspace()),p);sourceRequest("POST","/applications",editor(),request).andExpect(status().isConflict()).andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath("$.code").value("sync_history_limit"));assertThat(currentVersion()).isEqualTo(version);assertThat(syncDatabaseSnapshot(Long.parseLong(f.workspace()),p)).isEqualTo(before);assertThat(readOwnOperation(firstA.path("intentId").asText())).isEqualTo(firstA);assertThat(readOwnOperation(firstB.path("intentId").asText())).isEqualTo(firstB);assertThat(applicationMutationCount(request.path("intentId").asText())).isZero();
        assertThat(jdbc.queryForObject("SELECT current_history_id FROM sync_sources WHERE project_id=? AND id=?",String.class,p,b.path("id").asText())).isEqualTo(firstB.path("historyId").asText());
    }
    @Test @org.springframework.test.annotation.DirtiesContext(methodMode=org.springframework.test.annotation.DirtiesContext.MethodMode.AFTER_METHOD)
    void fix1AcceptedQueueConsumesOnlyFiniteProgressReservationAndLetsHealthyScopeRun(
        @Autowired org.springframework.beans.factory.config.AutowireCapableBeanFactory beans) throws Exception {
        var source=retainedQuotaCandidates();
        checkWorker.close();
        // Run only the two explicit claims, without restarting the closed background dispatcher.
        var manual=beans.createBean(SyncCheckWorker.class);
        var old=deployment.getDefaults();String target=null,healthy=null,other=null;
        try {
            target=submit(source,checkBody().put("expectedAssetVersion",currentVersion())).path("checkId").asText();other=anotherProject();String url=f.workspaceUrl()+"/projects/"+other;var delta=json.createObjectNode().put("format","contract-files-v1").put("contractProjectId","00000000-0000-4000-8000-000000000070").put("expectedVersion","0");delta.set("changes",node.info.path("files"));delta.putArray("deletes");mvc.perform(put(url+"/assets").header("Authorization","Bearer "+f.owner().token()).contentType("application/json").content(delta.toString())).andExpect(status().isOk());var healthySource=body(mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(url+"/sync/sources").header("Authorization","Bearer "+f.owner().token()).contentType("application/json").content(write(sourceBody("url").put("url",node.info.path("origin").asText()+"/healthy")).put("expectedAssetVersion","1").toString())).andExpect(status().isCreated()));healthy=body(mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(url+"/sync/sources/"+healthySource.path("id").asText()+"/checks").header("Authorization","Bearer "+editor().token()).contentType("application/json").content(checkBody().put("expectedAssetVersion","1").toString())).andExpect(status().isAccepted())).path("checkId").asText();
            long w=Long.parseLong(f.workspace()),p=Long.parseLong(f.project());var before=storage.usage(w,p);assertThat(before.occupiedBytes()).isGreaterThan(8388608);int starts=sourceHostCalls();deployment.setDefaults(json.convertValue(java.util.Map.of("maxProjectStorageBytes",8388608L),com.autumnharvestc.server.collaboration.policy.DeploymentPolicyProperties.Defaults.class));
            var claimed=org.junit.jupiter.api.Assertions.assertDoesNotThrow(()->checkService.claim()).orElseThrow();assertThat(claimed.check()).isEqualTo(target);long ownershipBytes=jdbc.queryForObject("SELECT OCTET_LENGTH(owner_id)+OCTET_LENGTH(ownership_token)+OCTET_LENGTH(CAST(lease_until_utc AS VARCHAR)) FROM sync_checks WHERE workspace_id=? AND project_id=? AND id=?",Long.class,w,p,target);assertThat(ownershipBytes).isGreaterThan(72);var running=storage.usage(w,p);assertThat(running.actualBytes()).isEqualTo(before.actualBytes()+1+ownershipBytes);assertThat(running.reservedAuditBytes()).isEqualTo(before.reservedAuditBytes()-1-ownershipBytes);assertThat(running.occupiedBytes()).isEqualTo(before.occupiedBytes());
            org.springframework.test.util.ReflectionTestUtils.invokeMethod(manual,"execute",claimed,System.nanoTime());var failed=body(sourceRequest("GET","/checks/"+target,editor(),null).andExpect(status().isOk()));assertThat(failed.path("state").asText()).isEqualTo("failed");assertThat(failed.path("reasonCode").asText()).isEqualTo("storage-limit");assertThat(sourceHostCalls()).isEqualTo(starts);assertThat(storage.usage(w,p).occupiedBytes()).isLessThan(before.occupiedBytes()).isGreaterThan(8388608);
            var next=checkService.claim().orElseThrow();assertThat(next.check()).isEqualTo(healthy);org.springframework.test.util.ReflectionTestUtils.invokeMethod(manual,"execute",next,System.nanoTime());var succeeded=body(mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(url+"/sync/checks/"+healthy).header("Authorization","Bearer "+editor().token())).andExpect(status().isOk()));assertThat(succeeded.path("state").asText()).isEqualTo("succeeded");assertThat(sourceHostCalls()).isEqualTo(starts+1);assertThat(checkService.claim()).isEmpty();sourceRequest("POST","/sources/"+source.path("id").asText()+"/checks",editor(),checkBody().put("expectedAssetVersion",currentVersion())).andExpect(status().isConflict());
            System.out.println("T10_FIX1_QUEUE "+json.createObjectNode().put("beforeBytes",before.occupiedBytes()).put("runningBytes",running.occupiedBytes()).put("bodyDelta",running.actualBytes()-before.actualBytes()).put("reservationDelta",running.reservedAuditBytes()-before.reservedAuditBytes()).put("target",failed.path("state").asText()).put("healthy",succeeded.path("state").asText()));
        } finally {
            beans.destroyBean(manual);
            if(target!=null)sourceRequest("POST","/checks/"+target+"/cancel",editor(),json.createObjectNode());if(healthy!=null)mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(f.workspaceUrl()+"/projects/"+other+"/sync/checks/"+healthy+"/cancel").header("Authorization","Bearer "+editor().token()).contentType("application/json").content("{}"));deployment.setDefaults(old);
        }
    }
    void savePolicy(String scope,String revision,String expected,java.util.Map<String,Integer> values) throws Exception {var saved=json.createObjectNode().put("formatVersion",1).put("scope",scope).put("revision",revision);values.forEach(saved::put);var request=json.createObjectNode().put("formatVersion",1).put("intentId",newIntent()).put("expectedRevision",expected);request.set("policy",saved);if(scope.equals("project"))sourceRequest("PUT","/policy",f.owner(),request).andExpect(status().isOk());else mvc.perform(put(f.workspaceUrl()+"/sync/policy").header("Authorization","Bearer "+f.owner().token()).contentType("application/json").content(request.toString())).andExpect(status().isOk());}
    com.fasterxml.jackson.databind.JsonNode checkCurrent(com.fasterxml.jackson.databind.JsonNode source) throws Exception {var check=awaitCheck(submit(source,checkBody().put("expectedAssetVersion",currentVersion())).path("checkId").asText());assertThat(check.path("state").asText()).withFailMessage(check.toString()).isEqualTo("succeeded");return candidate(check.path("candidateId").asText());}
    com.fasterxml.jackson.databind.JsonNode applyCurrent(com.fasterxml.jackson.databind.JsonNode source) throws Exception {return body(sourceRequest("POST","/applications",editor(),application(checkCurrent(source))).andExpect(status().isOk()));}
    java.util.Map<String,String> syncDatabaseSnapshot(long workspace,long project){var result=new java.util.TreeMap<String,String>();for(String table:java.util.List.of("sync_sources","sync_checks","sync_candidates","sync_history","sync_operations","sync_policies")){var rows=jdbc.query("SELECT * FROM "+table+" WHERE workspace_id=? AND project_id=?",(row,index)->{var values=json.createArrayNode();for(int column=1;column<=row.getMetaData().getColumnCount();column++)values.add(row.getString(column));return values.toString();},workspace,project);java.util.Collections.sort(rows);result.put(table,com.autumnharvestc.server.core.Hashes.sha256HexUtf8(rows.toString()));}return result;}
}
