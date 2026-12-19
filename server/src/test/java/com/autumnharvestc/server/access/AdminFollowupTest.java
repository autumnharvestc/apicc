package com.autumnharvestc.server.access;

import com.autumnharvestc.server.admin.AdminController;
import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.store.*;
import com.autumnharvestc.server.workspace.*;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@TestPropertySource(properties={"apicc.governance.confidential-workspaces=*","apicc.governance.allow-workspace-creation=false",
        "spring.datasource.url=jdbc:h2:mem:admin-followup;DB_CLOSE_DELAY=-1"})
class AdminFollowupTest extends AccessHttpFixture {
    @MockitoSpyBean UserRepo users;
    @Autowired AdminController admin;
    @Autowired JdbcTemplate db;
    @Autowired WorkspaceService workspaces;
    @Autowired GroupService groups;

    UserAccount promote(Actor actor) {
        db.update("UPDATE users SET role='SUPERADMIN' WHERE id=?",Long.valueOf(actor.id()));
        return users.findById(Long.valueOf(actor.id())).orElseThrow();
    }

    @Test void listReadsCurrentVersionsInTheSameProjectionWithoutOneQueryPerAccount() throws Exception {
        var operator=promote(newActor());
        db.update("""
                INSERT INTO users(username,password_hash,display_name,role,disabled,created_at,state_revision)
                  SELECT CONCAT('team-',x),'test','Test','USER',FALSE,CURRENT_TIMESTAMP,x FROM SYSTEM_RANGE(1,1000)
                """);
        clearInvocations(users);
        var rows=admin.list(operator);
        assertThat(rows.stream().filter(u->u.username().startsWith("team-"))).hasSize(1000)
                .allMatch(u->u.revision()==Long.parseLong(u.username().substring(5)));
        verify(users,never()).stateRevision(anyLong());
    }

    @Test void createChecksTheCurrentAccountEvenAfterRequestAuthentication() throws Exception {
        var presented=promote(newActor());
        var name="restricted-"+presented.id();
        db.update("UPDATE users SET role='USER' WHERE id=?",presented.id());
        assertThatThrownBy(()->workspaces.create(presented,new CreateWorkspaceRequest(name)))
                .isInstanceOfSatisfying(ApiException.class,error->assertThat(error.getCode()).isEqualTo("workspace_creation_disabled"));
        db.update("UPDATE users SET role='SUPERADMIN',disabled=TRUE WHERE id=?",presented.id());
        assertThatThrownBy(()->workspaces.create(presented,new CreateWorkspaceRequest(name))).isInstanceOf(ApiException.class);
        assertThat(db.queryForObject("SELECT COUNT(*) FROM workspaces WHERE name=?",Integer.class,name)).isZero();
        db.update("UPDATE users SET disabled=FALSE WHERE id=?",presented.id());
        assertThat(workspaces.create(presented,new CreateWorkspaceRequest(name)).name()).isEqualTo(name);
    }

    @Test void confidentialEmptyGroupsRemainAvailableToCreatorsWithoutRevealingDeniedGroups() throws Exception {
        var actor=newActor();
        var owner=promote(actor);
        var viewer=newActor();
        var ws=workspaces.create(owner,new CreateWorkspaceRequest("private-"+owner.id())).id();
        String base="/api/v1/workspaces/"+ws,auth="Bearer "+actor.token();
        String group=body(mvc.perform(post(base+"/groups").header("Authorization",auth)
                .contentType("application/json").content("{\"name\":\"Empty\"}")).andExpect(status().isCreated())).path("id").asText();
        var f=new Scope(actor,viewer,ws,"");
        member(f,"VIEWER",0).andExpect(status().isOk());
        assertThat(groups.list(owner,ws)).extracting(GroupService.GroupView::id).contains(group);
        assertThat(groups.list(users.findById(Long.valueOf(viewer.id())).orElseThrow(),ws))
                .extracting(GroupService.GroupView::id).doesNotContain(group);
        String project=body(mvc.perform(post(base+"/projects").header("Authorization",auth)
                .contentType("application/json").content(json.writeValueAsBytes(Map.of("groupId",group,"name","Hidden"))))
                .andExpect(status().isCreated())).path("id").asText();
        acl(new Scope(actor,actor,ws,project),"NONE",0).andExpect(status().isOk());
        assertThat(groups.list(owner,ws)).extracting(GroupService.GroupView::id).doesNotContain(group);
    }
}
