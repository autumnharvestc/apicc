package com.autumnharvestc.server.access;

import com.autumnharvestc.server.core.Role;
import com.autumnharvestc.server.store.MembershipRepo;
import com.autumnharvestc.server.store.UserRepo;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ManagedMembershipTest extends AccessHttpFixture {
    @Autowired AccessMutationService changes;
    @Autowired AccessRepo records;
    @Autowired MembershipRepo memberships;
    @Autowired UserRepo users;
    @Autowired JdbcTemplate db;

    private void sync(Scope f,Role role) {
        var actor=users.findById(Long.valueOf(f.owner().id())).orElseThrow();
        long ws=Long.parseLong(f.workspace());
        changes.directoryMemberships(actor,Long.valueOf(f.target().id()),role==null?Map.of():
                Map.of(ws,new MembershipRepo.DirectoryScope(role,Set.of(Long.valueOf(f.project())),Set.of("history.read"))));
    }

    @Test void allManualRoleWritersAndRemovalRejectTheSameManagedPosition() throws Exception {
        var f=scope();
        var auth="Bearer "+f.owner().token();
        long ws=Long.parseLong(f.workspace()), target=Long.parseLong(f.target().id()),owner=Long.parseLong(f.owner().id());
        db.update("UPDATE users SET role='SUPERADMIN' WHERE id=?",owner);
        sync(f,Role.EDITOR);
        String member=f.workspaceUrl()+"/members/"+target;
        for(var write:java.util.List.of(
                put(member).content("{\"role\":\"ADMIN\",\"expectedRevision\":1}"),
                put(member).content("{\"role\":\"OWNER\",\"expectedRevision\":1,\"expectedActorRevision\":1}"),
                put(f.workspaceUrl()+"/access-members/"+target).content("{\"role\":\"ADMIN\",\"expectedRevision\":1}"),
                put("/api/v1/admin/users/"+target+"/workspace-role").content(json.writeValueAsBytes(
                        Map.of("workspaceId",f.workspace(),"role","ADMIN","expectedRevision",1))),
                delete(member).param("expectedRevision","1"))) {
            mvc.perform(write.contentType("application/json").header("Authorization",auth))
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("managed_membership"));
            assertThat(records.memberRevision(ws,target)).isOne();
            assertThat(records.memberRevision(ws,owner)).isOne();
            assertThat(memberships.findRole(ws,owner)).contains(Role.OWNER);
            assertThat(memberships.findRole(ws,target)).contains(Role.EDITOR);
        }
        // Independent project denial remains possible and survives subsequent group changes.
        acl(f,"NONE",0).andExpect(status().isOk());
        sync(f,Role.VIEWER);
        assertThat(memberships.findRole(ws,target)).contains(Role.VIEWER);
        assertThat(access.resolve(target,ws,Long.valueOf(f.project())).effectiveRole()).isEmpty();
        sync(f,null);
        assertThat(memberships.findRole(ws,target)).isEmpty();
        sync(f,Role.EDITOR);
        assertThat(access.resolve(target,ws,Long.valueOf(f.project())).effectiveRole()).isEmpty();
        changes.depart(users.findById(owner).orElseThrow(),target,users.stateRevision(target));
        assertThat(memberships.findRole(ws,target)).isEmpty();
        assertThat(users.findById(target).orElseThrow().disabled()).isTrue();
    }

    @Test void independentMembershipStillAllowsOrdinaryRoleChangeAndRemoval() throws Exception {
        var f=scope();
        member(f,"VIEWER",0).andExpect(status().isOk());
        member(f,"EDITOR",1).andExpect(status().isOk());
        mvc.perform(delete(f.workspaceUrl()+"/members/"+f.target().id()).param("expectedRevision","2")
                        .header("Authorization","Bearer "+f.owner().token())).andExpect(status().isNoContent());
    }
}
