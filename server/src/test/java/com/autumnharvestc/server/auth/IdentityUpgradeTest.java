package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.store.TokenRecord;
import com.autumnharvestc.server.store.TokenRepo;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties={
        "spring.datasource.url=jdbc:h2:mem:upgrade;DB_CLOSE_DELAY=-1",
        "apicc.server.admin-password=synthetic-upgrade","apicc.identity.require-oidc=true",
        "apicc.identity.emergency-admin=admin","apicc.identity.issuer=https://issuer.invalid",
        "apicc.identity.authorize-url=https://issuer.invalid/auth","apicc.identity.token-url=https://issuer.invalid/token",
        "apicc.identity.jwks-url=https://issuer.invalid/keys","apicc.identity.public-origin=https://console.invalid",
        "apicc.identity.client-id=demo","apicc.identity.client-secret=sample"})
@AutoConfigureMockMvc
@Transactional
class IdentityUpgradeTest {
    @Autowired MockMvc mvc;
    @Autowired TokenRepo tokens;
    @Autowired TokenService secrets;
    @Autowired JdbcTemplate db;

    // Simulate rows persisted before switching deployment policy, without using the new login endpoint.
    String persisted(String device, String method) {
        String token=secrets.issue();
        var now=Instant.now();
        tokens.insert(new TokenRecord(secrets.sha256Hex(token),1L,now.plusSeconds(600),false,now,
                UUID.randomUUID().toString(),device,method));
        return token;
    }

    void desktop(String token,int expected) throws Exception {
        mvc.perform(get("/api/v1/me").header("Authorization","Bearer "+token)).andExpect(status().is(expected));
    }

    void web(String token,int expected) throws Exception {
        mvc.perform(get("/api/v1/auth/web/session").secure(true).header("X-APICC-Web","1")
                .cookie(new Cookie(WebSessions.COOKIE,token))).andExpect(status().is(expected));
    }

    @Test void previousDesktopPasswordSessionCannotBecomeEmergencyByConfiguration() throws Exception {
        desktop(persisted("desktop","password"),401);
        desktop(persisted("desktop","oidc"),200);
    }

    @Test void previousBrowserPasswordSessionCannotResumeOrAppearActive() throws Exception {
        web(persisted("web","password"),401);
        assertThat(tokens.devices(1L,"")).allMatch(device->!device.active());
        web(persisted("web","oidc"),200);
    }

    @Test void emergencySessionsMustStillMatchTheCurrentNamedEnabledAdministrator() throws Exception {
        var app=persisted("desktop","emergency");
        var browser=persisted("web","emergency");
        desktop(app,200);
        web(browser,200);
        db.update("UPDATE users SET username='former' WHERE id=1");
        desktop(app,401);
        web(browser,401);
        db.update("UPDATE users SET username='admin',role='USER' WHERE id=1");
        desktop(app,401);
        web(browser,401);
        assertThat(tokens.devices(1L,"")).allMatch(device->!device.active());
    }
}
