package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.admin.AdminRequests;
import com.autumnharvestc.server.admin.AdminService;
import com.autumnharvestc.server.admin.AdminController;
import com.autumnharvestc.server.access.AccessMutationService;
import com.autumnharvestc.server.access.AccessRepo;
import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.store.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.junit.jupiter.SpringJUnitConfig;
import org.springframework.transaction.annotation.EnableTransactionManagement;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import com.autumnharvestc.server.core.GlobalExceptionHandler;
import javax.sql.DataSource;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.junit.jupiter.api.Assertions.assertAll;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;

/** Real service proxies, JDBC repositories and H2; latches control only a read snapshot boundary. */
@SpringJUnitConfig(AuthPasswordLifecycleTest.Config.class)
class AuthPasswordLifecycleTest {
    @Configuration @EnableTransactionManagement(proxyTargetClass = true)
    @Import({IdentityConfiguration.class, LocalFactors.class})
    static class Config {
        @Bean TransactionTemplate transactions(DataSourceTransactionManager manager) { return new TransactionTemplate(manager); }
        @Bean DataSource source() { return new DriverManagerDataSource("jdbc:h2:mem:auth-lifecycle-" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1", "sa", ""); }
        @Bean DataSourceTransactionManager transactionManager(DataSource source) { return new DataSourceTransactionManager(source); }
        @Bean JdbcTemplate jdbc(DataSource source) { return new JdbcTemplate(source); }
        @Bean ObservedUsers users(JdbcTemplate jdbc) { return new ObservedUsers(jdbc); }
        @Bean ObservedTokens tokens(JdbcTemplate jdbc, TokenRepo.OidcIssuers issuers) { return new ObservedTokens(jdbc, issuers); }
        @Bean TokenService tokenService() { return new TokenService(); }
        @Bean AuthService auth(ObservedUsers users, ObservedTokens tokens, TokenService service) { return new AuthService(users, tokens, service, true, 30); }
        @Bean AdminService admin(ObservedUsers users, ObservedTokens tokens) { return new AdminService(users, tokens, mock(MembershipRepo.class), mock(WorkspaceRepo.class), mock(AccessMutationService.class), mock(AccessRepo.class)); }
    }
    static class ObservedUsers extends UserRepo {
        volatile CountDownLatch captured, resume;
        ObservedUsers(JdbcTemplate jdbc) { super(jdbc, new IdGeneration() { public boolean appAssigned() { return false; } public long nextId() { throw new UnsupportedOperationException(); } }); }
        @Override public Optional<UserAccount> findByUsername(String username) {
            var snapshot = super.findByUsername(username); var gate = captured;
            if (gate != null && username.equals("synthetic-user")) { captured = null; gate.countDown(); try { if (!resume.await(5, TimeUnit.SECONDS)) throw new AssertionError("snapshot harness timeout"); } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new AssertionError(e); } }
            return snapshot;
        }
    }
    static class ObservedTokens extends TokenRepo {
        volatile boolean failAfterRevoke;
        volatile CountDownLatch beforeInsert, continueInsert;
        ObservedTokens(JdbcTemplate jdbc, OidcIssuers issuers) { super(jdbc, issuers); }
        @Override public void insert(TokenRecord token) {
            var gate = beforeInsert;
            if (gate != null) { beforeInsert = null; gate.countDown(); try { if (!continueInsert.await(10, TimeUnit.SECONDS)) throw new AssertionError("insert harness timeout"); } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new AssertionError(e); } }
            super.insert(token);
        }
        @Override public void revokeAllByUser(Long id, Revocation reason) {
            super.revokeAllByUser(id, reason);
            if (failAfterRevoke) {
                assertThat(reason).isEqualTo(Revocation.PASSWORD_CHANGED);
                throw new IllegalStateException("synthetic revoke failure");
            }
        }
    }
    @Autowired JdbcTemplate jdbc; @Autowired ObservedUsers users; @Autowired ObservedTokens tokens;
    @Autowired TokenService tokenService; @Autowired AuthService auth; @Autowired AdminService admin;
    final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder(4);
    UserAccount administrator() { return users.findById(1L).orElseThrow(); }
    @BeforeEach void reset() {
        users.captured = null; users.resume = null; tokens.failAfterRevoke = false; tokens.beforeInsert = null; tokens.continueInsert = null;
        new org.springframework.jdbc.datasource.init.ResourceDatabasePopulator(
                new org.springframework.core.io.ClassPathResource("schema.sql")).execute(jdbc.getDataSource());
        jdbc.update("DELETE FROM local_factors"); jdbc.update("DELETE FROM tokens"); jdbc.update("DELETE FROM users");
        jdbc.update("INSERT INTO users(id,username,password_hash,display_name,role,disabled,created_at) VALUES(1,'synthetic-admin',?,'Admin','SUPERADMIN',FALSE,CURRENT_TIMESTAMP)", encoder.encode("synthetic-admin-password"));
        jdbc.update("INSERT INTO users(id,username,password_hash,display_name,role,disabled,created_at) VALUES(2,'synthetic-user',?,'User','USER',FALSE,CURRENT_TIMESTAMP)", encoder.encode("synthetic-old-password"));
    }
    @Test void existingFactorStillRequiresChallengeWhenNoNewEnrollmentIsConfigured() {
        jdbc.update("INSERT INTO local_factors(user_id,secret) VALUES(2,'synthetic-enrolled')");
        assertThatThrownBy(() -> auth.login(new LoginRequest("synthetic-user","synthetic-old-password")))
                .isInstanceOfSatisfying(ApiException.class, ex -> assertThat(ex.getCode()).isEqualTo("otp_required"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM tokens",Integer.class)).isZero();
    }
    @Test void resetInvalidatesOldSnapshotBeforeIssuance() throws Exception {
        users.captured = new CountDownLatch(1); users.resume = new CountDownLatch(1); var captured = users.captured;
        try (var pool = Executors.newSingleThreadExecutor()) {
            var pending = pool.submit(() -> auth.login(new LoginRequest("synthetic-user", "synthetic-old-password")));
            try { assertThat(captured.await(5, TimeUnit.SECONDS)).isTrue(); admin.resetPassword(administrator(), "2", "synthetic-new-password"); }
            finally { users.resume.countDown(); }
            assertThatThrownBy(() -> pending.get(5, TimeUnit.SECONDS)).hasCauseInstanceOf(ApiException.class)
                    .satisfies(error -> assertThat(((ApiException) error.getCause()).getCode()).isEqualTo("invalid_credentials"));
            assertThatThrownBy(() -> auth.login(new LoginRequest("synthetic-user", "synthetic-new-password")))
                    .isInstanceOfSatisfying(ApiException.class, ex -> assertThat(ex.getCode()).isEqualTo("password_change_required"));
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM tokens", Integer.class)).isZero();
        }
    }
    @Test void disableInvalidatesAlreadyReadLoginSnapshot() throws Exception {
        users.captured = new CountDownLatch(1); users.resume = new CountDownLatch(1); var captured = users.captured;
        try (var pool = Executors.newSingleThreadExecutor()) {
            var pending = pool.submit(() -> auth.login(new LoginRequest("synthetic-user", "synthetic-old-password")));
            try { assertThat(captured.await(5, TimeUnit.SECONDS)).isTrue(); users.setDisabled(2L, true); }
            finally { users.resume.countDown(); }
            assertThatThrownBy(() -> pending.get(5, TimeUnit.SECONDS)).hasCauseInstanceOf(ApiException.class)
                    .satisfies(error -> assertThat(((ApiException) error.getCause()).getCode()).isEqualTo("account_disabled"));
        }
    }
    @Test void revokeFailureRollsBackBothPasswordAndExistingTokenRevocation() {
        var old = auth.login(new LoginRequest("synthetic-user", "synthetic-old-password"));
        tokens.failAfterRevoke = true;
        assertThatThrownBy(() -> admin.resetPassword(administrator(), "2", "synthetic-new-password")).isInstanceOf(IllegalStateException.class);
        assertThat(encoder.matches("synthetic-old-password", users.findById(2L).orElseThrow().passwordHash())).isTrue();
        assertThat(tokens.findActiveByHash(tokenService.sha256Hex(old.token()))).isPresent();
    }
    @Test void completedLoginTokenIsRevokedByLaterReset() {
        var old = auth.login(new LoginRequest("synthetic-user", "synthetic-old-password"));
        admin.resetPassword(administrator(), "2", "synthetic-new-password");
        assertThat(tokens.findActiveByHash(tokenService.sha256Hex(old.token()))).isEmpty();
    }
    @Test void issuanceAndResetShareTheSameUserLockUntilTokenCommit() throws Exception {
        tokens.beforeInsert = new CountDownLatch(1); tokens.continueInsert = new CountDownLatch(1); var beforeInsert = tokens.beforeInsert;
        try (var pool = Executors.newFixedThreadPool(2)) {
            var login = pool.submit(() -> auth.login(new LoginRequest("synthetic-user", "synthetic-old-password")));
            try {
                assertThat(beforeInsert.await(5, TimeUnit.SECONDS)).isTrue();
                var reset = pool.submit(() -> admin.resetPassword(administrator(), "2", "synthetic-new-password"));
                long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5); boolean blocked = false;
                while (!reset.isDone() && !(blocked = jdbc.queryForObject("SELECT COUNT(*) FROM INFORMATION_SCHEMA.SESSIONS WHERE BLOCKER_ID IS NOT NULL", Long.class) > 0)) {
                    if (System.nanoTime() >= deadline) throw new AssertionError("reset neither completed nor reached the held row lock");
                    Thread.sleep(5);
                }
                tokens.continueInsert.countDown();
                var issued = login.get(5, TimeUnit.SECONDS); reset.get(5, TimeUnit.SECONDS);
                assertThat(blocked).as("reset waits for the login transaction's actual user lock").isTrue();
                assertThat(tokens.findActiveByHash(tokenService.sha256Hex(issued.token()))).isEmpty();
            } finally { tokens.continueInsert.countDown(); }
        }
    }
    @ParameterizedTest @ValueSource(strings = {"界界界界界界界界界界界界界界界界界界界界界界界界界", "😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀😀", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"})
    void oversizedUtf8IsValidationFailureForEveryWriteEntry(String password) {
        String before = users.findById(2L).orElseThrow().passwordHash();
        assertAll(
            () -> assertValidation(() -> auth.register(new RegisterRequest("synthetic-register", password, "Register"))),
            () -> assertValidation(() -> admin.create(administrator(), new AdminRequests.CreateUserRequest("synthetic-create", password, "Create"))),
            () -> assertValidation(() -> admin.resetPassword(administrator(), "2", password)));
        assertThat(users.findById(2L).orElseThrow().passwordHash()).isEqualTo(before);
        assertThat(users.findByUsername("synthetic-register")).isEmpty();
        assertThat(users.findByUsername("synthetic-create")).isEmpty();
    }
    @Test void exactly72Utf8BytesRemainSupportedWithoutTrimming() {
        String password = " " + "界".repeat(23) + " x";
        admin.resetPassword(administrator(), "2", password);
        assertThat(encoder.matches(password, users.findById(2L).orElseThrow().passwordHash())).isTrue();
        assertThatThrownBy(() -> auth.login(new LoginRequest("synthetic-user",password)))
                .isInstanceOfSatisfying(ApiException.class, ex -> assertThat(ex.getCode()).isEqualTo("password_change_required"));
    }
    @Test void httpWriteEndpointsReturnFieldValidationAndKeepExistingCredentials() throws Exception {
        var mvc = MockMvcBuilders.standaloneSetup(new AuthController(auth), new AdminController(admin))
                .setControllerAdvice(new GlobalExceptionHandler(mock(com.autumnharvestc.server.core.ConsoleLocator.class))).build();
        var old = auth.login(new LoginRequest("synthetic-user", "synthetic-old-password"));
        String oversized = "界".repeat(25);
        mvc.perform(post("/api/v1/auth/register").contentType("application/json")
                .content("{\"username\":\"synthetic-register\",\"password\":\"" + oversized + "\",\"displayName\":\"Synthetic\"}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("validation_failed"));
        mvc.perform(post("/api/v1/admin/users").requestAttr(AuthFilter.ATTR_USER, administrator()).contentType("application/json")
                .content("{\"username\":\"synthetic-create\",\"password\":\"" + oversized + "\",\"displayName\":\"Synthetic\"}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("validation_failed"));
        mvc.perform(post("/api/v1/admin/users/2/password-reset").requestAttr(AuthFilter.ATTR_USER, administrator()).contentType("application/json")
                .content("{\"newPassword\":\"" + oversized + "\"}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("validation_failed"));
        assertThat(tokens.findActiveByHash(tokenService.sha256Hex(old.token()))).isPresent();
        assertThat(encoder.matches("synthetic-old-password", users.findById(2L).orElseThrow().passwordHash())).isTrue();
    }
    static void assertValidation(ThrowingCallable action) {
        assertThatThrownBy(action).isInstanceOfSatisfying(ApiException.class, error -> {
            assertThat(error.getStatus()).isEqualTo(HttpStatus.BAD_REQUEST); assertThat(error.getCode()).isEqualTo("validation_failed");
        });
    }
}
