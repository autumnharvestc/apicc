package com.autumnharvestc.server;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.WebApplicationType;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.env.SystemEnvironmentPropertySource;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@ExtendWith(OutputCaptureExtension.class)
class DeploymentAliasesTest {
    private ConfigurableApplicationContext start(Map<String,Object> variables, String... arguments) {
        var environment = new StandardEnvironment();
        var system = StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME;
        environment.getPropertySources().replace(system, new SystemEnvironmentPropertySource(system, variables));
        return new SpringApplicationBuilder(DeploymentAliasesTest.class).web(WebApplicationType.NONE)
            .environment(environment).logStartupInfo(false).run(arguments);
    }

    @Test void bindsBothPublicPrefixesThroughSpringAndPreservesExplicitSettings() {
        for (String prefix : new String[]{"APITERN_", "APICC_"}) {
            try (var context = start(Map.of(
                prefix+"SERVER_ADMIN_USERNAME", "synthetic-admin",
                prefix+"SERVER_CONSOLEDIR", "/private/console",
                prefix+"SHARE_VIEWER_DIR", "/private/viewer",
                prefix+"EXECUTION_DEPLOYMENT_MAXAGENTCONCURRENTJOBS", "5",
                prefix+"EXECUTION_MATERIALS_MASTER_KEY_FILE", "/private/key",
                prefix+"SCIM_ENABLED", "true"),
                "--apitern.server.token-ttl-days=7", "--apicc.server.idle-timeout-minutes=33")) {
                var env = context.getEnvironment();
                var binder = Binder.get(env);
                assertThat(env.getProperty("apicc.server.admin-username")).isEqualTo("synthetic-admin");
                assertThat(env.getProperty("apicc.server.console-dir")).isEqualTo("/private/console");
                assertThat(env.getProperty("apicc.collaboration.public-access.viewer-dir")).isEqualTo("/private/viewer");
                assertThat(env.getProperty("apicc.scim.enabled")).isEqualTo("true");
                assertThat(binder.bind("apicc.execution.deployment.max-agent-concurrent-jobs", Integer.class).get()).isEqualTo(5);
                assertThat(binder.bind("apicc.execution.materials.master-key-file", String.class).get()).isEqualTo("/private/key");
                assertThat(env.getProperty("apicc.server.token-ttl-days")).isEqualTo("7");
                assertThat(env.getProperty("apicc.server.idle-timeout-minutes")).isEqualTo("33");
                assertThat(env.getProperty("spring.application.name")).isEqualTo("apitern-server");
            }
        }
    }

    @Test void bothIdStrategySpellingsReachTheSameFailFastSetting() {
        for (var prefix : new String[]{"apitern", "apicc"}) {
            try (var context = start(Map.of(), "--" + prefix + ".id-generation=invalid-strategy")) {
                assertThat(context.getEnvironment().getProperty("apicc.id-generation")).isEqualTo("invalid-strategy");
            }
        }
    }

    @Test void equivalentAliasesAreAccepted() {
        try (var context = start(Map.of("APITERN_SERVER_ADMIN_PASSWORD", "shared", "APICC_SERVER_ADMIN_PASSWORD", "shared"))) {
            assertThat(context.getEnvironment().getProperty("apicc.server.admin-password")).isEqualTo("shared");
        }
    }

    @Test void imageDirectoriesAreDefaultsAndDoNotConflictWithLegacyOverrides() {
        try (var context = start(Map.of("APITERN_IMAGE_ROOT", "/app"))) {
            assertThat(context.getEnvironment().getProperty("apicc.server.console-dir")).isEqualTo("/app/console");
            assertThat(context.getEnvironment().getProperty("apicc.collaboration.public-access.viewer-dir")).isEqualTo("/app/share-viewer");
        }
        try (var context = start(Map.of("APITERN_IMAGE_ROOT", "/app", "APICC_SERVER_CONSOLEDIR", "/old/console",
                "APICC_SHARE_VIEWER_DIR", "/old/viewer"))) {
            assertThat(context.getEnvironment().getProperty("apicc.server.console-dir")).isEqualTo("/old/console");
            assertThat(context.getEnvironment().getProperty("apicc.collaboration.public-access.viewer-dir")).isEqualTo("/old/viewer");
        }
    }

    @Test void failsBeforeStartingWithAmbiguousSecretsWithoutLoggingEitherValue(CapturedOutput log) {
        assertThatThrownBy(() -> start(Map.of("APITERN_SERVER_ADMIN_PASSWORD", "new-private", "APICC_SERVER_ADMIN_PASSWORD", "old-private")))
            .hasMessageContaining("APITERN_CONFIGURATION_CONFLICT").hasMessageNotContaining("new-private").hasMessageNotContaining("old-private");
        assertThatThrownBy(() -> start(Map.of("APICC_IDENTITY_LOCALFACTORKEY", "old-private"),
            "--apitern.identity.local-factor-key=new-private"))
            .hasMessageContaining("APITERN_CONFIGURATION_CONFLICT").hasMessageNotContaining("new-private").hasMessageNotContaining("old-private");
        assertThatThrownBy(() -> start(Map.of(),
            "--apitern.automation.gateway=new-private", "--apicc.automation.gateway=old-private"))
            .hasMessageContaining("APITERN_CONFIGURATION_CONFLICT").hasMessageNotContaining("new-private").hasMessageNotContaining("old-private");
        assertThat(log.getAll()).doesNotContain("new-private", "old-private");
    }

    @Test void rejectsDisagreementBetweenPublicListenerShortcutsAndTheirFullProperties() {
        assertThatThrownBy(() -> start(Map.of("APITERN_COLLABORATION_PUBLIC_ENABLED", "false"),
            "--apicc.collaboration.public-access.enabled=true")).hasMessageContaining("APITERN_CONFIGURATION_CONFLICT");
        assertThatThrownBy(() -> start(Map.of("APICC_SHARE_VIEWER_DIR", "/old"),
            "--apitern.collaboration.public-access.viewer-dir=/new")).hasMessageContaining("APITERN_CONFIGURATION_CONFLICT");
    }
}
