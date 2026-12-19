package com.autumnharvestc.server.execution;

import com.autumnharvestc.server.execution.notifications.*;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@TestPropertySource(properties="spring.datasource.url=jdbc:h2:mem:apicc-m12-probe;DB_CLOSE_DELAY=-1")
class NotificationProbeTest extends ScheduleFixture {
    @MockitoBean NotificationTimer timer;
    @MockitoBean ApacheWebhookTransport transport;

    @Test void probeRequiresExplicitConfirmationAndCurrentEnabledVersion() throws Exception {
        var f = fixture();
        var endpoint = "/api/v1/workspaces/" + f.ws() + "/notification-channels";
        var row = body(member(f,post(endpoint), Map.of("name","Probe","expectedVersion","0","enabled",true,
            "url","https://hook.example.test/private?key=synthetic-url-secret","hmacSecret","synthetic-hmac-secret")).andExpect(status().isCreated()));
        var channel = endpoint + "/" + row.get("id").asText();
        var path = channel + "/test";
        mvc.perform(post(path).contentType("application/json").content("{}")).andExpect(status().isUnauthorized());
        member(f,post(path),Map.of("expectedVersion","1","confirmed",false)).andExpect(status().isBadRequest());
        member(f,post(path),Map.of("expectedVersion","1","confirmed",true,"url","https://other.example.test"))
            .andExpect(status().isBadRequest());
        member(f,post(path),Map.of("expectedVersion","2","confirmed",true)).andExpect(status().isConflict());
        var updateOrigin = "UPDATE execution_notification_channels SET origin=? WHERE workspace_id=? AND id=?";
        jdbc.update(updateOrigin,"https://other.example.test",f.ws(),row.get("id").asText());
        member(f,post(path),Map.of("expectedVersion","1","confirmed",true)).andExpect(status().isServiceUnavailable());
        jdbc.update(updateOrigin,"https://HOOK.example.test:443",f.ws(),row.get("id").asText());
        verify(transport, never()).send(any(),any(),any(),any(),any());
        byte[][] key = new byte[1][];
        when(transport.send(any(),any(),any(),any(),any())).thenAnswer(c -> {
            key[0] = ((DeliveryChannel)c.getArgument(0)).hmacSecret();
            assertThat(new String((byte[])c.getArgument(1),StandardCharsets.UTF_8)).isEqualTo("{\"kind\":\"channel-test\"}");
            return new DeliveryResult("private-failure-secret",503,null,false);
        });
        var response = body(member(f,post(path),Map.of("expectedVersion","1","confirmed",true)).andExpect(status().isOk()));
        assertThat(response.get("acknowledged").asBoolean()).isFalse();
        assertThat(response.toString()).doesNotContain("secret","private","hmac","https:");
        assertThat(key[0]).containsOnly((byte)0);
        member(f,put(channel),Map.of("expectedVersion","1","enabled",false)).andExpect(status().isOk());
        member(f,post(path),Map.of("expectedVersion","2","confirmed",true)).andExpect(status().isConflict());
        verify(transport,times(1)).send(any(),any(),any(),any(),any());
    }
}
