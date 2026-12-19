package com.autumnharvestc.server.execution;

import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;

import static org.assertj.core.api.Assertions.assertThat;

/** Real background polling, isolated from tests which drive the observer at explicit times. */
@TestPropertySource(properties = "spring.datasource.url=jdbc:h2:mem:apicc-notification-polling;DB_CLOSE_DELAY=-1")
class ScheduleNotificationPollingTest extends OccurrenceFixture {
    @Override
    Map<String, Object> save(F f) {
        var input = super.save(f);
        // A scan before enable must not satisfy the wait for the expired occurrence.
        input.put("notifications", Map.of("inApp", true, "eventKinds", List.of("expired"), "channelIds", List.of()));
        return input;
    }

    @Test
    void observerPersistsWithoutAMemberReadingOrBeingOnline() throws Exception {
        var f = fixture();
        once(f);
        now(origin.plusSeconds(60));
        var claim = occurrences.scan("expiry").getFirst();
        now(origin.plusSeconds(361));
        occurrences.scan("expiry-finished");

        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(3);
        List<String> sources;
        do {
            sources = jdbc.queryForList(
                "SELECT event_kind || '/' || source_id FROM execution_notification_events WHERE project_id=?",
                String.class, Long.valueOf(f.project()));
            if (!sources.isEmpty()) break;
            Thread.sleep(20);
        } while (System.nanoTime() < end);
        assertThat(sources).as("durable polling runs without notification GET")
            .containsExactly("expired/occurrence/" + claim.id());
    }
}
