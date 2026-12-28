package com.autumnharvestc.server.execution;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ProjectRevisionTest extends JobsFixture {
    @Test void aMovedProjectRetainsHistoryButNotConfirmationsFromItsPreviousGroup() throws Exception {
        var f=fixture();
        String bearer="Bearer "+f.token(), path=f.url()+"/revisions/1";
        member(f,put(f.url()+"/assets"),Map.of("expectedVersion","1","format","contract-files-v1",
            "contractProjectId",f.assets().path("contractProjectId").asText(),
            "changes",List.of(Map.of("path","project.yaml","content","name: changed\n")),"deletes",List.of()))
            .andExpect(status().isOk());
        String group=body(member(f,post("/api/v1/workspaces/"+f.ws()+"/groups"),Map.of("name","history-"+f.project()))
            .andExpect(status().isCreated())).get("id").asText();
        member(f,post(f.url()+"/move"),Map.of("groupId",group)).andExpect(status().isNoContent());
        mvc.perform(get(path).header("Authorization",bearer).param("expectedGroupId",f.group()))
            .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("project_scope_conflict"));
        mvc.perform(get(path).header("Authorization",bearer).param("expectedGroupId",group))
            .andExpect(status().isOk()).andExpect(jsonPath("$.groupId").value(f.group()));
        member(f,post(path+"/checkpoint"),Map.of("name","old","expectedGroupId",f.group())).andExpect(status().isConflict());
        member(f,post(path+"/restore"),Map.of("expectedVersion","2","expectedGroupId",f.group())).andExpect(status().isConflict());
        member(f,post(path+"/restore"),Map.of("expectedVersion","2")).andExpect(status().isConflict());
        member(f,post(path+"/checkpoint"),Map.of("name","moved","expectedGroupId",group)).andExpect(status().isNoContent());
        member(f,post(path+"/unpin"),Map.of("name","moved","expectedGroupId",f.group())).andExpect(status().isConflict());
        member(f,post(path+"/unpin"),Map.of("name","moved","expectedGroupId",group)).andExpect(status().isNoContent());
        member(f,post(path+"/restore"),Map.of("expectedVersion","2","expectedGroupId",group))
            .andExpect(status().isOk()).andExpect(jsonPath("$.version").value("3")).andExpect(jsonPath("$.groupId").value(group));
        mvc.perform(get(path).header("Authorization",bearer).param("expectedGroupId",group))
            .andExpect(status().isOk()).andExpect(jsonPath("$.groupId").value(f.group()));
    }
    @Test void checkpointsAreImmutableAndRestoreCreatesANewVersionWithAnUndoPoint() throws Exception {
        var f=fixture();
        String url=f.url()+"/revisions";
        String bearer="Bearer "+f.token();
        var initial=body(mvc.perform(get(url).header("Authorization",bearer)).andExpect(status().isOk()));
        assertThat(initial.size()).isOne();
        assertThat(initial.get(0).path("version").asText()).isEqualTo("1");
        assertThat(initial.get(0).has("files")).isFalse();
        member(f,post(url+"/1/checkpoint"),Map.of("name","before edit","note","synthetic")).andExpect(status().isNoContent());
        var delta=Map.of("expectedVersion","1","format","contract-files-v1","contractProjectId",f.assets().path("contractProjectId").asText(),
                "changes",List.of(Map.of("path","project.yaml","content","name: changed\n")),"deletes",List.of());
        member(f,put(f.url()+"/assets"),delta).andExpect(status().isOk());
        member(f,put(f.url()+"/assets"),delta).andExpect(status().isConflict());
        member(f,post(url+"/1/restore"),Map.of("expectedVersion","1")).andExpect(status().isConflict());
        assertThat(body(mvc.perform(get(url).header("Authorization",bearer))).size()).isEqualTo(2);
        var restored=body(member(f,post(url+"/1/restore"),Map.of("expectedVersion","2")).andExpect(status().isOk()));
        assertThat(restored.path("version").asText()).isEqualTo("3");
        assertThat(restored.path("files").get(0).path("content")).isEqualTo(f.assets().path("files").get(0).path("content"));
        var history=body(mvc.perform(get(url).header("Authorization",bearer)).andExpect(status().isOk()));
        assertThat(history.size()).isEqualTo(3);
        assertThat(history.get(0).path("source").asText()).isEqualTo("restore");
        assertThat(history.get(1).path("checkpoint").asText()).isNotBlank();
        assertThat(history.get(2).path("checkpoint").asText()).isEqualTo("before edit");
        member(f,post(url+"/1/restore"),Map.of("expectedVersion","2")).andExpect(status().isConflict());
        mvc.perform(get(url+"/1")).andExpect(status().isUnauthorized());
    }

    @Test void groupsMultipleFilesAndRecordsDeletionWithoutInventingVersionsOnConflict() throws Exception {
        var f=fixture();
        String url=f.url()+"/revisions", bearer="Bearer "+f.token();
        String project=f.assets().path("contractProjectId").asText();
        var batch=Map.of("expectedVersion","1","format","contract-files-v1","contractProjectId",project,
            "changes",List.of(Map.of("path","project.yaml","content","name: second\n"),
                Map.of("path","notes.yaml","content","name: child\n")),"deletes",List.of());
        member(f,put(f.url()+"/assets"),batch).andExpect(status().isOk());
        member(f,put(f.url()+"/assets"),batch).andExpect(status().isConflict());
        member(f,put(f.url()+"/assets"),Map.of("expectedVersion","2","format","contract-files-v1","contractProjectId",project,
            "changes",List.of(),"deletes",List.of("notes.yaml"))).andExpect(status().isOk());
        var events=body(mvc.perform(get(url).header("Authorization",bearer)).andExpect(status().isOk()));
        assertThat(events.size()).isEqualTo(3);
        for(int i=0;i<3;i++){
            var event=events.get(i);
            assertThat(event.path("source").asText()).isEqualTo(List.of("delete","batch","import").get(i));
            assertThat(event.path("actor").asText()).isNotBlank();
            assertThat(event.path("createdAt").asText()).isNotBlank();
            var revision=body(mvc.perform(get(url+"/"+(3-i)).header("Authorization",bearer)).andExpect(status().isOk()));
            assertThat(revision.path("files").size()).isEqualTo(i==1?2:1);
        }
    }

    @Test void preservesCheckpointsAndRejectsAnOverQuotaWriteAtomically() throws Exception {
        var f=fixture();
        String url=f.url()+"/revisions";
        long project=Long.parseLong(f.project());
        String bearer="Bearer "+f.token();
        member(f,post(url+"/1/checkpoint"),Map.of("name","hold")).andExpect(status().isNoContent());
        jdbc.update("UPDATE project_revisions SET bytes=?,created_at=? WHERE project_id=?",256L*1024*1024,
            java.time.OffsetDateTime.now().minusDays(100),project);
        var delta=Map.of("expectedVersion","1","format","contract-files-v1","contractProjectId",f.assets().path("contractProjectId").asText(),
                "changes",List.of(Map.of("path","project.yaml","content","name: updated\n")),"deletes",List.of());
        member(f,put(f.url()+"/assets"),delta).andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("revision_capacity"));
        mvc.perform(get(f.url()+"/assets").header("Authorization",bearer)).andExpect(status().isOk())
            .andExpect(jsonPath("$.version").value("1")).andExpect(jsonPath("$.manifestHash").value(f.assets().path("manifestHash").asText()));
        var rows=body(mvc.perform(get(url).header("Authorization",bearer)).andExpect(status().isOk()));
        assertThat(rows.size()).isOne();
        assertThat(rows.get(0).path("checkpoint").asText()).isEqualTo("hold");
        member(f,post(url+"/1/unpin"),Map.of("name","other")).andExpect(status().isConflict());
        member(f,post(url+"/1/unpin"),Map.of("name","hold")).andExpect(status().isNoContent());
        member(f,put(f.url()+"/assets"),delta).andExpect(status().isOk());
        mvc.perform(get(url+"/1").header("Authorization",bearer)).andExpect(status().isNotFound());
        mvc.perform(get(url+"/2").header("Authorization",bearer)).andExpect(status().isOk());
    }

    @Test void observesExistingDefinitionsOnceWithoutInventingAnAuthor() throws Exception {
        var f=fixture();
        long project=Long.parseLong(f.project());
        jdbc.update("DELETE FROM project_revisions WHERE project_id=?",project);
        for(int visit=0;visit<2;visit++) {
            var rows=body(mvc.perform(get(f.url()+"/revisions").header("Authorization","Bearer "+f.token())).andExpect(status().isOk()));
            assertThat(rows.size()).isOne();
            assertThat(rows.get(0).path("actor").asText("")).isEmpty();
            assertThat(rows.get(0).path("source").asText()).isEqualTo("observed");
        }
        jdbc.update("UPDATE project_revisions SET snapshot_hash=? WHERE project_id=?","0".repeat(64),project);
        var blocked=mvc.perform(get(f.url()+"/revisions/1").header("Authorization","Bearer "+f.token()))
                .andExpect(status().is5xxServerError()).andReturn();
        assertThat(blocked.getResponse().getContentAsString()).doesNotContain("project.yaml","invalid-revision");
    }
}
