package com.autumnharvestc.server.execution.notifications;

import org.apache.hc.client5.http.classic.methods.HttpPost;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class WebhookCancellationTest {
    private final ApacheWebhookTransport.Call call =
            new ApacheWebhookTransport.Call(System.nanoTime() + TimeUnit.MINUTES.toNanos(1));
    private final HttpPost request = new HttpPost("http://127.0.0.1/");
    private final FutureTask<Void> worker = new FutureTask<>(() -> null);

    @Test
    void cancellationDoesNotTouchAnAlreadyClosedConnectionPool() {
        var closes = new AtomicInteger();
        call.bind(request, closes::incrementAndGet);
        call.finish();
        call.cancel(worker);

        assertThat(request.isCancelled()).isFalse();
        assertThat(closes).hasValue(1);
        assertThat(worker.isCancelled()).isTrue();
    }

    @Test
    void workerFinishingInsideAbortCannotCloseThePoolDuringEndpointRelease() {
        var order = new ArrayList<String>();
        request.setDependency(() -> {
            order.add("abort");
            // Force the worker's finally between abort and endpoint release.
            call.finish();
            order.add("released");
            return true;
        });
        call.bind(request, () -> order.add("close"));
        call.cancel(worker);
        call.finish();

        assertThat(order).containsExactly("abort", "released", "close");
        assertThat(worker.isCancelled()).isTrue();
    }

    @Test
    void endpointAlreadyReleasedCannotTurnTimeoutIntoAServerError() {
        var closes = new AtomicInteger();
        request.setDependency(() -> {
            throw new IllegalStateException("Pool entry is not present in the set of leased entries");
        });
        call.bind(request, closes::incrementAndGet);
        call.cancel(worker);
        call.finish();

        assertThat(request.isCancelled()).isTrue();
        assertThat(closes).hasValue(1);
        assertThat(worker.isCancelled()).isTrue();
        assertThatThrownBy(call::check).hasMessage("timeout");
    }

    @Test
    void lateRegistrationCannotDispatchAndIsStillReleased() {
        var closes = new AtomicInteger();
        call.cancel(worker);
        try {
            assertThatThrownBy(() -> call.bind(request, closes::incrementAndGet)).hasMessage("timeout");
        } finally {
            call.finish();
        }

        assertThat(request.isCancelled()).isFalse();
        assertThat(closes).hasValue(1);
    }
}
