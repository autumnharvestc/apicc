package com.autumnharvestc.server.access;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.assertj.core.api.Assertions.assertThat;

class PlatformDirectoryTest extends AccessHttpFixture {
    @Autowired JdbcTemplate jdbc;
    @Test void assignmentsAndEventsPageInStableOrderEvenWhenTimestampsTie() throws Exception {
        var f=scope();
        var user=f.target().id();
        var admin=Long.valueOf(f.owner().id());
        var token="Bearer "+f.owner().token();
        var assignments="/api/v1/admin/users/"+user+"/assignments";
        var events="/api/v1/admin/governance-events";
        jdbc.update("UPDATE users SET role='SUPERADMIN' WHERE id=?",admin);
        var prefix="paged-"+admin+"-";
        jdbc.update("INSERT INTO workspaces(name,created_by,created_at) SELECT CONCAT(?,x),?,CURRENT_TIMESTAMP FROM SYSTEM_RANGE(1,102)",prefix,admin);
        var first=body(mvc.perform(get(assignments).param("search",prefix).header("Authorization",token)).andExpect(status().isOk()));
        var next=body(mvc.perform(get(assignments).param("search",prefix).param("offset","100").header("Authorization",token)).andExpect(status().isOk()));
        assertThat(first.size()).isEqualTo(101);
        assertThat(next.size()).isEqualTo(2);
        assertThat(next.get(0)).isEqualTo(first.get(100));
        jdbc.update("""
                INSERT INTO access_audit(actor_id,user_id,project_id,revision,action,reason_code,created_at)
                SELECT ?,?,x,1,'account-enabled','success',CURRENT_TIMESTAMP FROM SYSTEM_RANGE(1,201)
                """,admin,Long.valueOf(user));
        var beginning=body(mvc.perform(get(events).param("person",user).header("Authorization",token)).andExpect(status().isOk()));
        var tail=body(mvc.perform(get(events).param("person",user).param("offset","200").header("Authorization",token)).andExpect(status().isOk()));
        assertThat(beginning.size()).isEqualTo(201);
        assertThat(tail.size()).isEqualTo(2); // last seeded event and the earlier password login
        assertThat(tail.get(0)).isEqualTo(beginning.get(200));
        assertThat(beginning.get(0).path("project").asText()).isEqualTo("201");
        assertThat(tail.get(0).path("project").asText()).isEqualTo("1");
        for(var endpoint:java.util.List.of(assignments,events)) {
            mvc.perform(get(endpoint).param("offset","-1").header("Authorization",token)).andExpect(status().isBadRequest());
            mvc.perform(get(endpoint).param("offset","1").header("Authorization","Bearer "+f.target().token())).andExpect(status().isForbidden());
        }
    }

    @Test void directoryAndActorHistoryStayPlatformOnlyAndShowCasChanges() throws Exception {
        var f=scope();
        var user=f.target().id();
        var path="/api/v1/admin/users/"+user+"/assignments";
        var auth="Bearer "+f.owner().token();
        var events="/api/v1/admin/governance-events";
        mvc.perform(get(path).header("Authorization",auth)).andExpect(status().isForbidden());
        mvc.perform(get(events).header("Authorization",auth)).andExpect(status().isForbidden());
        jdbc.update("UPDATE users SET role='SUPERADMIN' WHERE id=?",Long.valueOf(f.owner().id()));
        mvc.perform(get(path).header("Authorization",auth)).andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());
        var reviewer=newActor();
        jdbc.update("UPDATE users SET role='SUPERADMIN' WHERE id=?",Long.valueOf(reviewer.id()));
        var requests="/api/v1/governance/requests";
        var approval=body(mvc.perform(post(requests).header("Authorization",auth).contentType("application/json")
            .content(json.writeValueAsString(java.util.Map.of("action","workspace-role","targetId",user,"workspaceId",f.workspace(),
                "role","EDITOR","expectedRevision",1,"approverId",reviewer.id())))).andExpect(status().isOk()));
        mvc.perform(post(requests+"/"+approval.path("id").asText()+"/decision").header("Authorization","Bearer "+reviewer.token())
            .content("{\"approve\":true}").contentType("application/json")).andExpect(status().isNoContent());
        mvc.perform(put("/api/v1/admin/users/"+user+"/workspace-role").header("Authorization",auth).contentType("application/json")
            .content(json.writeValueAsString(java.util.Map.of("workspaceId",f.workspace(),"role","EDITOR","expectedRevision",0))))
            .andExpect(status().isNoContent());
        mvc.perform(get(path).header("Authorization",auth)).andExpect(status().isOk())
            .andExpect(jsonPath("$[0].role").value("EDITOR")).andExpect(jsonPath("$[0].workspaceId").value(f.workspace()));
        jdbc.update("INSERT INTO execution_management_audit(actor_id,action,scope_type,scope_id) VALUES(?,'agent.enrolled','agent',?)",Long.valueOf(user),Long.valueOf(user));
        mvc.perform(get(events).param("person",user).param("agent",user).header("Authorization",auth))
            .andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());
        var rows=body(mvc.perform(get(events).param("person",user).header("Authorization",auth)).andExpect(status().isOk()));
        assertThat(rows.toString()).contains("admin-member-role-updated","login").doesNotContain(f.target().token(),"password123");
        mvc.perform(get(events).param("person",user).param("agent","11").header("Authorization",auth))
            .andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());
    }
}
