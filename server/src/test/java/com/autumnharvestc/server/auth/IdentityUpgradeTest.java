package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.store.TokenRecord;
import com.autumnharvestc.server.store.TokenRepo;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties={
        "spring.datasource.url=jdbc:h2:mem:upgrade;DB_CLOSE_DELAY=-1;LOCK_TIMEOUT=1500",
        "spring.datasource.hikari.maximum-pool-size=1","spring.datasource.hikari.connection-timeout=1500",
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
    @Autowired PlatformTransactionManager transactions;
    @Autowired EnterpriseAccounts identities;
    @Autowired org.springframework.context.ApplicationContext application;

    // Simulate rows persisted before switching deployment policy, without using the new login endpoint.
    String persisted(String device, String method) { return persisted(1L,device,method); }
    String persisted(long user,String device,String method) {
        String token=secrets.issue();
        var now=Instant.now();
        tokens.insert(new TokenRecord(secrets.sha256Hex(token),user,now.plusSeconds(600),false,now,
                UUID.randomUUID().toString(),device,method));
        return token;
    }

    // The previous single-provider implementation persisted a subject binding before issuing any OIDC session.
    void bindPreviousIdentity() {
        db.update("INSERT INTO external_identity(issuer,subject,user_id) VALUES('https://issuer.invalid','previous-subject',1)");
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
        bindPreviousIdentity();
        desktop(persisted("desktop","oidc"),200);
    }

    @Test void previousBrowserPasswordSessionCannotResumeOrAppearActive() throws Exception {
        web(persisted("web","password"),401);
        assertThat(tokens.devices(1L,"")).allMatch(device->!device.active());
        bindPreviousIdentity();
        web(persisted("web","oidc"),200);
    }

    @ParameterizedTest @ValueSource(strings={"unbound","retired","manual-hold","removed-provider"})
    void invalidIssuerCannotResumeThroughADeviceOrDirectRepositoryConsumer(String reason) throws Exception {
        bindPreviousIdentity();
        var app=persisted("desktop","oidc");
        var browser=persisted("web","oidc");
        // Keep the HTTP pair independent: denied direct lookups revoke the presented credentials.
        var desktopSession=persisted("desktop","oidc");
        var webSession=persisted("web","oidc");
        var appHash=secrets.sha256Hex(app);
        var browserHash=secrets.sha256Hex(browser);
        assertThat(tokens.findActiveByHash(appHash)).isPresent();
        assertThat(tokens.findBrowser(browserHash)).isPresent();
        assertThat(tokens.devices(1L,appHash)).hasSize(4).allMatch(TokenRepo.Device::active);
        switch(reason) {
            case "unbound" -> db.update("DELETE FROM external_identity WHERE user_id=1");
            case "retired" -> db.update("UPDATE external_identity SET departed=true WHERE user_id=1");
            case "manual-hold" -> db.update("UPDATE external_identity SET manual_hold=true WHERE user_id=1");
            case "removed-provider" -> db.update("UPDATE external_identity SET issuer='https://removed.invalid' WHERE user_id=1");
            default -> throw new AssertionError(reason);
        }
        assertThat(tokens.devices(1L,appHash)).hasSize(4).noneMatch(TokenRepo.Device::active);
        assertThat(tokens.findActiveByHash(appHash)).isEmpty();
        assertThat(tokens.findBrowser(browserHash)).isEmpty();
        desktop(desktopSession,401);
        web(webSession,401);
        db.update("DELETE FROM external_identity WHERE user_id=1");
        bindPreviousIdentity();
        desktop(app,401);
        web(browser,401);
        desktop(desktopSession,401);
        web(webSession,401);
        desktop(persisted("desktop","oidc"),200);
        web(persisted("web","oidc"),200);
    }

    @Test void manualHoldRejectsDiscoveryAndANewLoginEvenForAnEnabledUser() {
        bindPreviousIdentity();
        assertThat(identities.sourceOf(1L)).isPresent();
        db.update("UPDATE external_identity SET manual_hold=true WHERE user_id=1");
        assertThat(identities.sourceOf(1L)).isEmpty();
        var subject=new EnterpriseAccounts.Subject("previous-subject","Previous",java.util.Set.of());
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> identities.login(
                "https://issuer.invalid",subject,"desktop",null))
                .isInstanceOfSatisfying(com.autumnharvestc.server.core.ApiException.class,
                        failure->assertThat(failure.getCode()).isEqualTo("identity_denied"));
        assertThat(tokens.devices(1L,"")).isEmpty();
    }

    @Test void removingAnIssuerRevokesSessionsThatWereNeverPresentedWithoutDisablingTheAccount() throws Exception {
        bindPreviousIdentity();
        db.update("""
            INSERT INTO users(id,username,password_hash,display_name,role,disabled,created_at)
            VALUES(2,'synthetic-employee','unusable','Employee','USER',FALSE,CURRENT_TIMESTAMP)
            """);
        db.update("INSERT INTO external_identity(issuer,subject,user_id) VALUES('https://removed.invalid','previous-subject',2)");
        String valid=persisted("desktop","oidc");
        String emergency=persisted("desktop","emergency");
        String password=persisted(2L,"desktop","password");
        String neverPresented=persisted(2L,"web","oidc");
        String missingLink=persisted(3L,"desktop","oidc");
        var startup=application.getBean("reconcileOidcSessions",org.springframework.boot.ApplicationRunner.class);
        startup.run(null);
        startup.run(null);
        assertThat(db.queryForList("SELECT token_hash FROM tokens WHERE revoked",String.class))
                .containsExactlyInAnyOrder(secrets.sha256Hex(neverPresented),secrets.sha256Hex(missingLink));
        assertThat(db.queryForObject("SELECT revoked FROM tokens WHERE token_hash=?",Boolean.class,secrets.sha256Hex(password))).isFalse();
        desktop(valid,200);
        desktop(emergency,200);
        var restored=new TokenRepo(db,issuer -> issuer.equals("https://removed.invalid"));
        assertThat(restored.findBrowser(secrets.sha256Hex(neverPresented))).isEmpty();
        assertThat(restored.findBrowser(secrets.sha256Hex(persisted(2L,"web","oidc")))).isPresent();
        assertThat(restored.findActiveByHash(secrets.sha256Hex(password))).isPresent();
    }

    @Test void disablingTheLastSourceDoesNotRevokePasswordOrEmergencySessions() {
        bindPreviousIdentity();
        var previouslyValid=persisted("desktop","oidc");
        var emergency=persisted("desktop","emergency");
        var password=persisted("web","password");
        tokens.revokeUntrustedOidc(java.util.Set.of());
        assertThat(tokens.findActiveByHash(secrets.sha256Hex(previouslyValid))).isEmpty();
        assertThat(tokens.findActiveByHash(secrets.sha256Hex(emergency))).isPresent();
        assertThat(db.queryForObject("SELECT revoked FROM tokens WHERE token_hash=?",Boolean.class,
                secrets.sha256Hex(password))).isFalse();
    }

    @ParameterizedTest @ValueSource(strings={"rollback","read-only-rollback","read-only-commit","commit","autocommit"})
    @Transactional(propagation=Propagation.NOT_SUPPORTED)
    void refusalSurvivesTheCallersTransaction(String mode) throws Exception {
        bindPreviousIdentity();
        var app=persisted("desktop","oidc");
        var browser=persisted("web","oidc");
        var appHash=secrets.sha256Hex(app);
        var browserHash=secrets.sha256Hex(browser);
        try {
            db.update("UPDATE external_identity SET issuer='https://removed.invalid' WHERE user_id=1");
            Runnable denied=()->{
                assertThat(tokens.findActiveByHash(appHash)).isEmpty();
                assertThat(tokens.findBrowser(browserHash)).isEmpty();
            };
            if(mode.equals("autocommit")) denied.run();
            else {
                var tx=new TransactionTemplate(transactions);
                tx.setReadOnly(mode.startsWith("read-only"));
                Runnable caller=()->tx.executeWithoutResult(status->{
                    if(!tx.isReadOnly()) db.queryForObject("SELECT 1 FROM tokens WHERE token_hash=? FOR UPDATE",Integer.class,appHash);
                    denied.run();
                    if(tx.isReadOnly())assertThat(db.queryForObject("SELECT COUNT(*) FROM tokens WHERE revoked",Integer.class)).isZero();
                    if(mode.endsWith("rollback"))throw new IllegalStateException("rejected");
                });
                if(mode.endsWith("rollback")) org.assertj.core.api.Assertions.assertThatThrownBy(caller::run)
                        .isInstanceOf(IllegalStateException.class).hasMessage("rejected");
                else caller.run();
            }
            db.update("UPDATE external_identity SET issuer='https://issuer.invalid' WHERE user_id=1");
            assertThat(db.queryForObject("SELECT COUNT(*) FROM tokens WHERE token_hash IN (?,?) AND revoked",Integer.class,
                    appHash,browserHash)).isEqualTo(2);
            desktop(app,401);
            web(browser,401);
        } finally {
            db.update("DELETE FROM tokens WHERE token_hash IN (?,?)",appHash,browserHash);
            db.update("DELETE FROM external_identity WHERE user_id=1");
        }
    }

    @Test @Transactional(propagation=Propagation.NOT_SUPPORTED)
    void failedCompensationPreservesTheOriginalRefusalAndReleasesTheOnlyConnection() {
        var hash=secrets.sha256Hex(persisted("desktop","oidc"));
        try {
            db.execute("ALTER TABLE tokens ADD CONSTRAINT synthetic_revocation_failure CHECK (NOT revoked)");
            var tx=new TransactionTemplate(transactions);
            tx.setReadOnly(true);
            var refusal=new IllegalArgumentException("synthetic refusal");
            org.assertj.core.api.Assertions.assertThatThrownBy(() -> tx.executeWithoutResult(status->{
                assertThat(tokens.findActiveByHash(hash)).isEmpty();
                throw refusal;
            })).isSameAs(refusal);
            db.execute((org.springframework.jdbc.core.ConnectionCallback<Void>) connection -> {
                assertThat(connection.getAutoCommit()).isTrue();
                assertThat(connection.isReadOnly()).isFalse();
                return null;
            });
            assertThat(db.queryForObject("SELECT revoked FROM tokens WHERE token_hash=?",Boolean.class,hash)).isFalse();
            db.execute("ALTER TABLE tokens DROP CONSTRAINT synthetic_revocation_failure");
            assertThat(tokens.findActiveByHash(hash)).isEmpty();
            assertThat(db.queryForObject("SELECT revoked FROM tokens WHERE token_hash=?",Boolean.class,hash)).isTrue();
        } finally {
            db.execute("ALTER TABLE tokens DROP CONSTRAINT IF EXISTS synthetic_revocation_failure");
            db.update("DELETE FROM tokens WHERE token_hash=?",hash);
        }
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
