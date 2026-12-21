package com.autumnharvestc.server.access;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.Map;
import java.util.List;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.assertj.core.api.Assertions.assertThat;

class TeamDirectoryTest extends AccessHttpFixture {
    @Autowired JdbcTemplate db;

    private JsonNode preview(Scope f,String batch) throws Exception {
        return body(mvc.perform(post(f.workspaceUrl()+"/team-preview").header("Authorization","Bearer "+f.owner().token())
                .contentType("application/json").content(batch)).andExpect(status().isOk()));
    }

    private String reviewed(String batch,JsonNode decisions) throws Exception {
        var request=json.readTree(batch);
        for(var person:request.path("people"))for(var decision:decisions)if(person.path("id").equals(decision.path("id"))) {
            ((ObjectNode)person).put("review",decision.path("review").asText());
        }
        return json.writeValueAsString(request);
    }

    private org.springframework.test.web.servlet.ResultActions apply(Scope f,String batch) throws Exception {
        return mvc.perform(post(f.workspaceUrl()+"/team-batch").header("Authorization","Bearer "+f.owner().token())
                .contentType("application/json").content(batch));
    }

    @Test void previewAndConfirmationExcludeProtectedAccountsAndRecheckDirectoryControl() throws Exception {
        var f=scope();
        var ws=Long.valueOf(f.workspace());var user=Long.valueOf(f.target().id());
        member(f,"ADMIN",0).andExpect(status().isOk());
        var byAdmin=new Scope(f.target(),f.owner(),f.workspace(),f.project());
        var owner=json.writeValueAsString(Map.of("template","editor","people",List.of(Map.of("id",f.owner().id(),"revision",1))));
        apply(f,owner).andExpect(status().isBadRequest());
        apply(byAdmin,owner).andExpect(status().isBadRequest());
        var extra=newActor();
        var batch=json.writeValueAsString(Map.of("template","editor","people",List.of(
                Map.of("id",extra.id(),"revision",0),Map.of("id",f.target().id(),"revision",1))));
        var checked=reviewed(batch,preview(f,batch));
        db.update("UPDATE memberships SET directory_projects=?,directory_capabilities='history.read' WHERE workspace_id=? AND user_id=?",f.project(),ws,user);
        apply(f,checked).andExpect(status().isConflict());
        mvc.perform(post(f.workspaceUrl()+"/team-preview").header("Authorization","Bearer "+f.owner().token())
                .contentType("application/json").content(batch)).andExpect(status().isConflict());
        assertThat(access.resolve(Long.valueOf(extra.id()),ws,null).member()).isFalse();
        db.update("UPDATE memberships SET directory_projects=NULL,directory_capabilities=NULL WHERE workspace_id=? AND user_id=?",ws,user);
        db.update("UPDATE users SET disabled=true WHERE id=?",user);
        apply(f,checked).andExpect(status().isBadRequest());
        assertThat(access.resolve(Long.valueOf(extra.id()),ws,null).member()).isFalse();
    }

    @Test void previewReflectsEffectiveProjectRoleAndAllCapabilityLossesAndRejectsStaleOrMissingReview() throws Exception {
        var f=scope();
        var ws=Long.valueOf(f.workspace());var project=Long.valueOf(f.project());var user=Long.valueOf(f.target().id());
        member(f,"VIEWER",0).andExpect(status().isOk());
        acl(f,"ADMIN",0).andExpect(status().isOk());
        db.update("INSERT INTO access_member_capabilities(workspace_id,project_id,user_id,code,mode) VALUES(?,?,?,'task.execute','deny')",ws,project,user);
        var batch=json.writeValueAsString(Map.of("template","runner","people",List.of(Map.of("id",f.target().id(),"revision",1))));
        var result=preview(f,batch);
        var entry=result.get(0);
        assertThat(entry.path("review").asText()).isNotBlank();
        assertThat(entry.path("allowed")).isEqualTo(json.valueToTree(List.of("history.read","task.execute")));
        assertThat(entry.path("denied").size()).isEqualTo(Capability.values().length-2);
        var impact=entry.path("projects").get(0);
        assertThat(impact.path("id").asText()).isEqualTo(f.project());
        assertThat(impact.path("name").asText()).isEqualTo("T2 project");
        assertThat(impact.path("role").asText()).isEqualTo("ADMIN");
        assertThat(impact.path("allowed")).isEqualTo(json.valueToTree(List.of("history.read")));
        assertThat(impact.path("removed").toString()).contains("audit.read","sync.apply","credential.manage","script.edit");
        assertThat(access.resolve(user,ws,project).capabilities()).contains(Capability.AUDIT_READ);
        apply(f,batch).andExpect(status().isConflict());
        apply(f,reviewed(batch.replace("runner","viewer"),result)).andExpect(status().isConflict());
        acl(f,"NONE",1).andExpect(status().isOk());
        apply(f,reviewed(batch,result)).andExpect(status().isConflict());
        var updated=preview(f,batch);
        assertThat(updated.get(0).path("projects").get(0).path("role").isNull()).isTrue();
        assertThat(updated.get(0).path("projects").get(0).path("allowed")).isEmpty();
        apply(f,reviewed(batch,updated)).andExpect(status().isNoContent());
        assertThat(access.resolve(user,ws,null).capabilities()).containsExactlyInAnyOrder(Capability.HISTORY_READ,Capability.TASK_EXECUTE);
        assertThat(access.resolve(user,ws,project).capabilities()).isEmpty();
    }

    @Test void reentryKeepsOldGrantsPendingAndViewerOverridesDoNotAllowExecution() throws Exception {
        var f=scope();var ws=Long.valueOf(f.workspace());var project=Long.valueOf(f.project());var user=Long.valueOf(f.target().id());
        member(f,"EDITOR",0).andExpect(status().isOk());
        acl(f,"VIEWER",0).andExpect(status().isOk());
        var runner=json.writeValueAsString(Map.of("template","runner","people",List.of(Map.of("id",f.target().id(),"revision",1))));
        assertThat(preview(f,runner).get(0).path("projects").get(0).path("allowed")).isEqualTo(json.valueToTree(List.of("history.read")));
        mvc.perform(delete(f.workspaceUrl()+"/members/"+user).header("Authorization","Bearer "+f.owner().token())
                .param("expectedRevision","1")).andExpect(status().isNoContent());
        var batch=json.writeValueAsString(Map.of("template","viewer","people",List.of(Map.of("id",f.target().id(),"revision",2))));
        var result=preview(f,batch);
        var projectPreview=result.get(0).path("projects").get(0);
        assertThat(projectPreview.path("state").asText()).isEqualTo("pending-confirmation");
        assertThat(projectPreview.path("role").isNull()).isTrue();
        assertThat(result.get(0).path("denied").size()).isEqualTo(Capability.values().length);
        apply(f,reviewed(batch,result)).andExpect(status().isNoContent());
        assertThat(access.resolve(user,ws,null).capabilities()).isEmpty();
        assertThat(access.resolve(user,ws,project).effectiveRole()).isEmpty();
    }

    @Test void batchHonorsRevisionsAndTemplatesAndNeverPartiallyCommits() throws Exception {
        var f=scope();
        var path=f.workspaceUrl()+"/team-batch";
        var auth="Bearer "+f.owner().token();
        var person=Map.of("id",f.target().id(),"revision",0);
        var extra=newActor();
        var another=Map.of("id",extra.id(),"revision",0);
        var batch=json.writeValueAsString(Map.of("template","editor","people",List.of(person,another)));
        mvc.perform(post(path).header("Authorization","Bearer "+extra.token()).contentType("application/json").content(batch))
            .andExpect(status().isForbidden());
        member(f,"VIEWER",0).andExpect(status().isOk());
        mvc.perform(post(path).header("Authorization",auth).contentType("application/json").content(batch))
            .andExpect(status().isConflict());
        assertThat(access.resolve(Long.valueOf(extra.id()),Long.valueOf(f.workspace()),null).member()).isFalse();
        var fresh=json.writeValueAsString(Map.of("template","editor","people",List.of(another)));
        mvc.perform(post(path).header("Authorization",auth).contentType("application/json").content(reviewed(fresh,preview(f,fresh))))
            .andExpect(status().isNoContent());
        assertThat(db.queryForList("SELECT action FROM access_audit WHERE workspace_id=? AND user_id=? ORDER BY revision",String.class,
                Long.valueOf(f.workspace()),Long.valueOf(extra.id()))).containsExactly("member-role-updated","member-access-updated");
        assertThat(db.queryForObject("SELECT revision FROM access_members WHERE workspace_id=? AND user_id=?",Long.class,
                Long.valueOf(f.workspace()),Long.valueOf(extra.id()))).isEqualTo(2L);
        var result=access.resolve(Long.valueOf(extra.id()),Long.valueOf(f.workspace()),Long.valueOf(f.project()));
        assertThat(result.capabilities()).doesNotContain(Capability.TASK_EXECUTE,Capability.SCRIPT_EDIT,Capability.CREDENTIAL_MANAGE,Capability.SYNC_APPLY);
    }

    @Test void previewAndApplyRespectExplicitDenialsAndValidateTypedInput() throws Exception {
        var f=scope();
        var url=f.workspaceUrl()+"/team-";
        var auth="Bearer "+f.owner().token();
        var id=f.target().id();
        member(f,"VIEWER",0).andExpect(status().isOk());
        db.update("INSERT INTO access_member_capabilities(workspace_id,project_id,user_id,code,mode) VALUES(?,0,?,'task.execute','deny')",Long.valueOf(f.workspace()),Long.valueOf(id));
        for(Object bad:List.of("1",1.5,true)){
            var malformed=json.writeValueAsString(Map.of("template","runner","people",List.of(Map.of("id",id,"revision",bad))));
            mvc.perform(post(url+"batch").header("Authorization",auth).contentType("application/json").content(malformed))
                    .andExpect(status().isBadRequest());
        }
        var batch=json.writeValueAsString(Map.of("template","runner","people",List.of(Map.of("id",id,"revision",1))));
        mvc.perform(post(url+"preview").header("Authorization",auth).contentType("application/json").content(batch))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].restrictions[0]").value("task.execute"));
        mvc.perform(post(url+"batch").header("Authorization",auth).contentType("application/json").content(reviewed(batch,preview(f,batch))))
                .andExpect(status().isNoContent());
        assertThat(access.resolve(Long.valueOf(id),Long.valueOf(f.workspace()),Long.valueOf(f.project())).capabilities())
                .doesNotContain(Capability.TASK_EXECUTE);
    }

    @Test void projectOverridesAreListedWithAccountAndRevisionButNoPrivateMaterial() throws Exception {
        var f=scope();
        member(f,"VIEWER",0).andExpect(status().isOk());
        db.update("INSERT INTO project_acl(workspace_id,project_id,user_id,role,updated_at) VALUES(?,?,?,'EDITOR',CURRENT_TIMESTAMP)",
                Long.valueOf(f.workspace()),Long.valueOf(f.project()),Long.valueOf(f.target().id()));
        var url=f.workspaceUrl()+"/project-team";
        var auth="Bearer "+f.owner().token();
        mvc.perform(get(url).header("Authorization","Bearer "+f.target().token()).param("project",f.project()))
                .andExpect(status().isForbidden());
        var page=body(mvc.perform(get(url).header("Authorization",auth).param("project",f.project())).andExpect(status().isOk()));
        var row=page.path("items").get(0);
        assertThat(row.path("username").asText()).isNotBlank();
        assertThat(row.path("role").asText()).isEqualTo("EDITOR");
        assertThat(row.path("revision").asLong()).isPositive();
        assertThat(row.toString()).doesNotContain("password","capabilities");
    }

    @Test void pagedDirectoryUsesStableBoundedRowsWithRevisionAndSearch() throws Exception {
        var f=scope();
        var ws=Long.valueOf(f.workspace());
        var auth="Bearer "+f.owner().token();
        var path=f.workspaceUrl()+"/team";
        for(int count:List.of(100,1000)){
            var start=count==100?0:100;
            for(int i=start;i<count;i++){
                String name="batch-"+ws+"-"+i;
                db.update("INSERT INTO users(username,password_hash,display_name,role,disabled,created_at) VALUES(?,'x',?,'USER',false,CURRENT_TIMESTAMP)",name,name);
                db.update("INSERT INTO memberships(workspace_id,user_id,role,created_at) SELECT ?,id,'VIEWER',CURRENT_TIMESTAMP FROM users WHERE username=?",ws,name);
            }
            long started=System.nanoTime();
            var page=body(mvc.perform(get(path).header("Authorization",auth).param("search","batch-"+ws+"-").param("offset","50"))
                .andExpect(status().isOk()));
            System.out.printf(java.util.Locale.ROOT,"Team page H2+MockMvc matches=%d offset=50 elapsedMs=%.2f%n",count,(System.nanoTime()-started)/1_000_000.0);
            assertThat(page.path("total").asInt()).isEqualTo(count);
            assertThat(page.path("items").size()).isEqualTo(50);
            assertThat(page.path("items").get(0).path("revision").asInt()).isOne();
            assertThat(page.toString()).doesNotContain("password","capabilities");
        }
        // A username entered in full must still be selectable after 1000 partial matches.
        var exact="batch-"+ws+"-";
        db.update("INSERT INTO users(username,password_hash,display_name,role,disabled,created_at) VALUES(?,'x',?,'USER',false,CURRENT_TIMESTAMP)",exact,exact);
        db.update("INSERT INTO memberships(workspace_id,user_id,role,created_at) SELECT ?,id,'VIEWER',CURRENT_TIMESTAMP FROM users WHERE username=?",ws,exact);
        mvc.perform(get(path).header("Authorization",auth).param("search",exact))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(1001))
                .andExpect(jsonPath("$.items[0].username").value(exact));
    }
}
