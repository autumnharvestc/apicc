package com.autumnharvestc.server.access;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import java.util.Map;
import java.util.List;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.assertj.core.api.Assertions.assertThat;

class TeamDirectoryTest extends AccessHttpFixture {
    @Autowired JdbcTemplate db;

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
        mvc.perform(post(path).header("Authorization",auth).contentType("application/json").content(fresh))
            .andExpect(status().isNoContent());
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
        mvc.perform(post(url+"batch").header("Authorization",auth).contentType("application/json").content(batch))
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
            var page=body(mvc.perform(get(path).header("Authorization",auth).param("search","batch-"+ws+"-").param("offset","50"))
                .andExpect(status().isOk()));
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
