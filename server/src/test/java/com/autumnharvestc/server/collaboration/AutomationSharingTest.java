package com.autumnharvestc.server.collaboration;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@TestPropertySource(properties={"spring.datasource.url=jdbc:h2:mem:apicc-automation-links;DB_CLOSE_DELAY=-1",
    "apicc.collaboration.policy.defaults.external-sharing-allowed=true",
    "apicc.collaboration.public-access.enabled=true","apicc.collaboration.public-access.port=0",
    "apicc.collaboration.public-access.base-url=http://127.0.0.1:18794"})
class AutomationSharingTest extends GrantHttpFixture {
    ObjectNode link(){
        return json.createObjectNode().put("operationIntent",UUID.randomUUID().toString())
                .put("durationMs",600000).put("expectedRevision",1);
    }

    @Test void memberLinkChecksRecipientCurrentMembershipAndSingleGrantRevocation() throws Exception {
        var f=fixture();var doc=fixedDocument(f);
        var base=f.url()+"/automation/publications/"+doc.path("id").asText();
        var request=link().put("recipientId",f.editor().id());
        var receipt=body(request(f.owner().token(),post(base+"/members"),request).andExpect(status().isOk()));
        assertThat(receipt.toString()).doesNotContain("publicUrl","key");
        assertThat(receipt.path("recipientId").asText()).isEqualTo(f.editor().id());
        var open=base+"/links/"+receipt.path("id").asText();
        assertThat(body(request(f.editor().token(),get(open),null).andExpect(status().isOk())).path("id")).isEqualTo(doc.path("id"));
        request(f.viewer().token(),get(open),null).andExpect(status().isForbidden());
        request(f.owner().token(),delete(collaboration(f)+"/grants/"+receipt.path("id").asText()),Map.of("expectedRevision",1))
                .andExpect(status().isNoContent());
        request(f.editor().token(),get(open),null).andExpect(status().isForbidden());
    }

    @Test void externalLinkIsCollectedOnceByTheGrantOwnerWithoutAutomatedSecretOutput() throws Exception {
        var f=fixture();var doc=fixedDocument(f);
        var base=f.url()+"/automation/publications/"+doc.path("id").asText();
        var limits=body(request(f.owner().token(),get(base+"/limits"),null).andExpect(status().isOk()));
        assertThat(limits.path("externalSharingAllowed").path("value").asBoolean()).isTrue();
        assertThat(limits.has("items")).isFalse();
        request(f.viewer().token(),get(base+"/limits"),null).andExpect(status().isForbidden());
        var receipt=body(request(f.owner().token(),post(base+"/external"),link()).andExpect(status().isOk()));
        assertThat(receipt.toString()).doesNotContain("publicUrl","key");
        var pickup=f.url()+"/automation/links/"+receipt.path("id").asText()+"/pickup";
        request(f.editor().token(),post(pickup),Map.of("confirm",true)).andExpect(status().isForbidden());
        var result=body(request(f.owner().token(),post(pickup),Map.of("confirm",true))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control","no-store")));
        assertThat(result.path("key").asText()).hasSize(43);
        String path="/share-api/"+result.path("publicId").asText();
        var opened=readPath(path,"X-Apicc-Share-Key",result.path("key").asText(),null);
        assertThat(opened.statusCode()).isEqualTo(200);
        assertThat(json.readTree(opened.body()).path("kind").asText()).isEqualTo("document");
        request(f.owner().token(),post(pickup),Map.of("confirm",true)).andExpect(status().isForbidden());
        request(f.owner().token(),delete(collaboration(f)+"/grants/"+receipt.path("id").asText()),Map.of("expectedRevision",1))
                .andExpect(status().isNoContent());
        assertThat(readPath(path,"X-Apicc-Share-Key",result.path("key").asText(),null).statusCode()).isNotEqualTo(200);
    }
}
