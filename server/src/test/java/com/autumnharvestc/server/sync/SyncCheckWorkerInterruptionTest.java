package com.autumnharvestc.server.sync;

import com.autumnharvestc.server.collaboration.runtime.CollaborationRuntimeClient;
import com.autumnharvestc.server.collaboration.runtime.RuntimeProtocol;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;

import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

class SyncCheckWorkerInterruptionTest {
    private final SyncCheckService checks = mock(SyncCheckService.class);
    private final CollaborationRuntimeClient runtime = mock(CollaborationRuntimeClient.class);
    private final SyncRepo.Dispatch claim = new SyncRepo.Dispatch("1", "2", "check", "owner", "token");
    private final CountDownLatch entered = new CountDownLatch(1), release = new CountDownLatch(1), exited = new CountDownLatch(1);
    private final AtomicBoolean interrupted = new AtomicBoolean();
    private SyncCheckWorker worker;

    @BeforeEach
    @SuppressWarnings("unchecked")
    void prepare() {
        ObjectProvider<SyncCheckService> provider = mock(ObjectProvider.class);
        when(provider.getObject()).thenReturn(checks);
        var deployment = new SyncPolicyService.Deployment();
        deployment.setCeilings(Map.of("hostConcurrency", 1L));
        var properties = new SyncCheckProperties();
        properties.setMonitorIntervalMs(50);
        worker = new SyncCheckWorker(provider, runtime, mock(RuntimeProtocol.class), deployment, properties);
        when(checks.claim()).thenReturn(Optional.of(claim)).thenReturn(Optional.empty());
        when(checks.refreshOwnership(eq(claim), any())).thenReturn(SyncCheckService.Observation.RUNNING);
    }

    @AfterEach
    void close() {
        release.countDown();
        worker.close();
    }

    private void databaseWrite() {
        entered.countDown();
        try {
            if (!release.await(10, TimeUnit.SECONDS)) throw new AssertionError("No database release");
            interrupted.set(Thread.currentThread().isInterrupted());
        } catch (InterruptedException failure) {
            interrupted.set(true);
        } finally {
            exited.countDown();
        }
    }

    private void releaseAndCheck() throws InterruptedException {
        release.countDown();
        assertThat(exited.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(interrupted.get()).as("file-backed JDBC must never receive an interrupt").isFalse();
    }

    private SyncCheckService.Snapshot snapshot() {
        var body = JsonNodeFactory.instance.objectNode();
        return new SyncCheckService.Snapshot(1, 2, "check", 3, body, body, body, body,
            System.currentTimeMillis() + 30000, "hash", Map.of());
    }

    @Test
    void ownershipLostWhileReturningFromCommitDoesNotInterruptDatabase() throws Exception {
        var snapshot = snapshot();
        var body = snapshot.readPayload();
        when(checks.prepare(claim)).thenReturn(new SyncCheckService.Prepared(snapshot, null));
        when(checks.resolveMaterials(snapshot)).thenReturn(body);
        when(runtime.call(anyString(), any(), anyLong(), anyInt())).thenReturn(body);
        doAnswer(call -> { databaseWrite(); return null; }).when(checks).complete(snapshot, body, claim);

        // After the terminal row becomes visible, a renewal can observe LOST before commit returns.
        var observed = new AtomicBoolean();
        var decision = new CountDownLatch(1);
        when(checks.refreshOwnership(eq(claim), any())).thenAnswer(call -> {
            if (entered.getCount() > 0) return SyncCheckService.Observation.RUNNING;
            observed.set(true);
            return SyncCheckService.Observation.LOST;
        });
        doAnswer(call -> { if (observed.get()) decision.countDown(); return null; }).when(checks).recover();
        worker.start();
        assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(decision.await(5, TimeUnit.SECONDS)).isTrue();
        releaseAndCheck();
    }

    @Test
    void userCancellationDuringPreparationStopsBeforeRemoteRead() throws Exception {
        var snapshot = snapshot();
        when(checks.prepare(claim)).thenAnswer(call -> { databaseWrite(); return new SyncCheckService.Prepared(snapshot, null); });
        worker.start();
        assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
        assertThat(worker.cancel("1", "2", "check")).isTrue();
        releaseAndCheck();
        verify(checks, timeout(5000)).finish(claim, "cancelled", false, null);
        verify(checks, never()).resolveMaterials(any());
        verifyNoInteractions(runtime);
    }

    @Test
    void shutdownDoesNotInterruptClaimTransaction() throws Exception {
        when(checks.claim()).thenAnswer(call -> { databaseWrite(); return Optional.of(claim); });
        worker.start();
        assertThat(entered.await(5, TimeUnit.SECONDS)).isTrue();
        worker.close();
        releaseAndCheck();
        verify(checks, timeout(5000)).finish(claim, "cancelled", false, null);
        verify(checks, never()).prepare(any());
        verifyNoInteractions(runtime);
    }
}
