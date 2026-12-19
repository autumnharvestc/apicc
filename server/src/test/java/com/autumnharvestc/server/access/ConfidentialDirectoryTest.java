package com.autumnharvestc.server.access;

import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@TestPropertySource(properties={"apicc.governance.confidential-workspaces=*"})
class ConfidentialDirectoryTest extends AccessHttpFixture {
    @Test void aWorkspaceAdminCannotQueryHiddenProjectMembershipOrOverrides() throws Exception {
        var f=scope();
        member(f,"ADMIN",0).andExpect(status().isOk());
        var header="Bearer "+f.target().token();
        String ws=f.workspaceUrl();
        mvc.perform(get(ws+"/access-projects").header("Authorization",header))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].name").value("T2 project"));
        acl(f,"NONE",0).andExpect(status().isOk());
        mvc.perform(get(ws+"/access-projects").header("Authorization",header))
                .andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());
        mvc.perform(get(ws+"/team").header("Authorization",header))
                .andExpect(status().isOk()).andExpect(jsonPath("$.total").value(2))
                .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("T2 project"))));
        for (String path:java.util.List.of("/team","/project-team")) {
            mvc.perform(get(ws+path).header("Authorization",header).param("project",f.project()))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("validation_failed"));
            mvc.perform(get(ws+path).header("Authorization","Bearer "+f.owner().token()).param("project",f.project()))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.items").isNotEmpty());
        }
    }

    @Test void explicitNoneRemovesDirectoryMetadataButNotTheOwnersOwnAccess() throws Exception {
        var f=scope();
        member(f,"VIEWER",0).andExpect(status().isOk());
        var path=f.workspaceUrl()+"/projects";
        var header="Bearer "+f.target().token();
        mvc.perform(get(path).header("Authorization",header)).andExpect(status().isOk()).andExpect(jsonPath("$[0].id").value(f.project()));
        acl(f,"NONE",0).andExpect(status().isOk());
        mvc.perform(get(path).header("Authorization",header)).andExpect(status().isOk()).andExpect(jsonPath("$").isEmpty());
        mvc.perform(get(path).header("Authorization","Bearer "+f.owner().token())).andExpect(status().isOk()).andExpect(jsonPath("$[0].id").value(f.project()));
    }
}
