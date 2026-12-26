package com.autumnharvestc.server;

import com.zaxxer.hikari.HikariDataSource;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.TestContext;
import org.springframework.test.context.TestContextManager;
import org.springframework.test.context.TestPropertySource;

import java.util.ArrayList;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** Exercise the real test cache, including destruction of a pool when a configuration is evicted. */
class TestContextRetentionTest {
    @TestConfiguration(proxyBeanMethods = false)
    static class Pool {
        @Bean(destroyMethod = "close")
        HikariDataSource dataSource() {
            var pool = new HikariDataSource();
            pool.setMaximumPoolSize(1);
            pool.setJdbcUrl("jdbc:h2:mem:cache-" + UUID.randomUUID());
            return pool;
        }
    }

    @ContextConfiguration(classes = Pool.class)
    static class First {}
    @TestPropertySource(properties = "variant=2") static class Second extends First {}
    @TestPropertySource(properties = "variant=3") static class Third extends First {}
    @TestPropertySource(properties = "variant=4") static class Fourth extends First {}
    @TestPropertySource(properties = "variant=5") static class Fifth extends First {}

    @Test
    void reusesOneConfigurationAndClosesEvictedResourcesWithinFourResidentContexts() throws Exception {
        var cases = new ArrayList<TestContext>();
        try {
            var first = new TestContextManager(First.class).getTestContext();
            cases.add(first);
            var context = (ConfigurableApplicationContext) first.getApplicationContext();
            var pool = context.getBean(HikariDataSource.class);
            try (var connection = pool.getConnection()) {
                assertThat(connection.isValid(1)).isTrue();
            }
            assertThat(new TestContextManager(First.class).getTestContext().getApplicationContext())
                    .isSameAs(context);
            assertThat(pool.isClosed()).isFalse();
            for (var type : new Class<?>[]{Second.class, Third.class, Fourth.class, Fifth.class}) {
                var next = new TestContextManager(type).getTestContext();
                cases.add(next);
                assertThat(next.getApplicationContext()).isNotSameAs(context);
            }
            assertThat(context.isActive()).as("evicted Spring test context").isFalse();
            assertThat(pool.isClosed()).as("evicted connection pool").isTrue();
        } finally {
            for (var test : cases) {
                test.markApplicationContextDirty(DirtiesContext.HierarchyMode.CURRENT_LEVEL);
            }
        }
    }
}
