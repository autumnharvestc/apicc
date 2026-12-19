package com.autumnharvestc.server.core;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.boot.web.client.RestTemplateBuilder;
import org.springframework.boot.web.servlet.context.ServletWebServerApplicationContext;
import org.springframework.context.annotation.Import;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.test.annotation.DirtiesContext;

import java.time.Duration;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.http.HttpMethod.GET;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = {
        "server.address=127.0.0.1",
        "spring.datasource.url=jdbc:h2:mem:ping-readiness;DB_CLOSE_DELAY=-1",
        "apicc.server.admin-username=probe-owner",
        "apicc.server.admin-password=probe-password8"
})
@Import(PingReadinessTest.EarlyProbe.class)
@DirtiesContext
class PingReadinessTest {
    // 在首个管理员（顺序 1）和默认工作区（顺序 2）创建前，通过真实监听端口探测。
    @Order(0)
    static class EarlyProbe implements ApplicationRunner {
        private final ServletWebServerApplicationContext context;
        private ResponseEntity<JsonNode> response;

        EarlyProbe(ServletWebServerApplicationContext context) {
            this.context = context;
        }

        @Override
        public void run(ApplicationArguments args) {
            var url = "http://127.0.0.1:" + context.getWebServer().getPort() + "/api/v1/ping";
            var client = new TestRestTemplate(new RestTemplateBuilder()
                    .connectTimeout(Duration.ofSeconds(5)).readTimeout(Duration.ofSeconds(15)));
            response = client.getForEntity(url, JsonNode.class);
        }
    }

    @Test
    void pingWaitsForFirstLoginAndDefaultWorkspace(@Autowired EarlyProbe early,
                                                  @Autowired TestRestTemplate client) {
        assertThat(early.response.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(early.response.getBody().path("code").asText()).isEqualTo("server_not_ready");

        var ready = client.getForEntity("/api/v1/ping", JsonNode.class);
        assertThat(ready.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(ready.getBody().path("status").asText()).isEqualTo("ok");
        var login = client.postForEntity("/api/v1/auth/login",
                Map.of("username", "probe-owner", "password", "probe-password8"), JsonNode.class);
        assertThat(login.getStatusCode()).isEqualTo(HttpStatus.OK);
        var headers = new HttpHeaders();
        headers.setBearerAuth(login.getBody().path("token").asText());
        var request = new HttpEntity<>(headers);
        var connect = client.exchange("/api/v1/connect", GET, request, JsonNode.class);
        assertThat(connect.getStatusCode()).isEqualTo(HttpStatus.OK);
        var workspace = connect.getBody().path("workspaceId").asText();
        assertThat(workspace).isNotBlank();
        var groups = client.exchange("/api/v1/workspaces/{id}/groups", GET, request, JsonNode.class, workspace);
        assertThat(groups.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(groups.getBody().path(0).path("id").asText()).isNotBlank();
    }
}
