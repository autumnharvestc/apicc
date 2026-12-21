package com.autumnharvestc.server.execution;

import java.util.*;
import com.fasterxml.jackson.databind.JsonNode;
import com.autumnharvestc.server.execution.scheduling.NotificationProperties;
import com.autumnharvestc.server.execution.notifications.NotificationTimer;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import static org.assertj.core.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@org.springframework.test.context.TestPropertySource(properties="spring.datasource.url=jdbc:h2:mem:apicc-t5-delivery;DB_CLOSE_DELAY=-1")
class NotificationDeliveryTest extends OccurrenceFixture {
    @MockitoBean NotificationTimer notificationTimer;
    @Autowired NotificationProperties outbound;
    @Autowired com.autumnharvestc.server.execution.notifications.NotificationOutboxService outbox;
    @Autowired com.autumnharvestc.server.execution.notifications.NotificationRetentionService notificationRetention;
    @Autowired com.autumnharvestc.server.execution.notifications.NotificationEventService events;
    @Autowired com.autumnharvestc.server.execution.scheduling.ScheduleRetentionService retention;
    @Autowired com.autumnharvestc.server.execution.scheduling.ScheduleOccurrenceRepo occurrenceRows;
    @Autowired com.autumnharvestc.server.execution.scheduling.ScheduledJobSubmission submission;
    @org.junit.jupiter.api.BeforeEach void isolateOldSources(){jdbc.update("UPDATE execution_schedules SET notifications_json=?","{\"inApp\":false,\"eventKinds\":[],\"channelIds\":[]}");jdbc.update("UPDATE execution_notification_outbox SET state='failed',reason_code='fixture-finished',lease_until_utc=NULL WHERE state IN ('pending','sending')");}
    Map<String,Object> limits(){return Map.of("requestTimeoutMs",1000,"maxAttempts",2,"retryMinMs",1000,"retryMaxMs",2000,"jitterRatio",0.0,"deliveryTtlMs",10000,"maxPayloadBytes",16384,"maxResponseBytes",128);}
    String channel(F f,String origin)throws Exception{outbound.setAllowedWebhookOrigins(List.of(origin));outbound.setAllowHttpOrigins(List.of(origin));outbound.setAllowedWebhookCidrs(List.of("127.0.0.1/32"));return body(member(f,post("/api/v1/workspaces/"+f.ws()+"/notification-channels"),Map.of("expectedVersion","0","name","合成通知端","url",origin+"/private?key=synthetic-channel-secret","hmacSecret","synthetic-hmac-secret","enabled",true,"limits",limits())).andExpect(status().isCreated())).path("id").asText();}
    String source(F f,String channel)throws Exception{String plan=once(f);member(f,put(f.url()+"/schedules/"+plan),Map.of("expectedVersion","2","notifications",Map.of("inApp",true,"eventKinds",List.of("expired"),"channelIds",List.of(channel)))).andExpect(status().isOk());now(origin.plusSeconds(60));occurrences.scan("outbox-source");now(origin.plusSeconds(361));occurrences.scan("outbox-expired");return plan;}
    JsonNode notification(F f)throws Exception{var page=body(member(f,get("/api/v1/workspaces/"+f.ws()+"/notifications"),Map.of()).andExpect(status().isOk()));for(var item:page.path("items"))if(item.path("projectId").asText().equals(f.project()))return item;throw new AssertionError("Current project notification missing");}
    @org.junit.jupiter.api.AfterEach void resetOutbound(){outbound.setAllowedWebhookOrigins(List.of());outbound.setAllowHttpOrigins(List.of());outbound.setAllowedWebhookCidrs(List.of());}
    @Test void realProbeHasSeparateReceiptsNoBlindRetryAndNoDeliveryRecords() throws Exception {
        now(origin);
        var drained=new java.util.concurrent.CountDownLatch(1);
        var count=new java.util.concurrent.atomic.AtomicInteger();
        var requests=new java.util.concurrent.CopyOnWriteArrayList<String>();
        try(var endpoint=new WebhookTransportTest.Endpoint("127.0.0.1",e->{
            requests.add(new String(e.getRequestBody().readAllBytes(),java.nio.charset.StandardCharsets.UTF_8));
            var sequence=count.incrementAndGet();
            if(sequence==3)try{Thread.sleep(1700);}catch(InterruptedException stopped){Thread.currentThread().interrupt();}
            try {e.sendResponseHeaders(sequence==2?403:204,-1);} finally {e.close();if(sequence==3)drained.countDown();}
        })){
            var f=fixture();String channel=channel(f,endpoint.origin("127.0.0.1"));
            String path="/api/v1/workspaces/"+f.ws()+"/notification-channels/"+channel+"/test";
            member(f,post(path),Map.of("expectedVersion","1","confirmed",false)).andExpect(status().isBadRequest());
            assertThat(count).hasValue(0);
            for(String expected:List.of("acknowledged","rejected","unknown","acknowledged")){
                var response=body(member(f,post(path),Map.of("expectedVersion","1","confirmed",true)).andExpect(status().isOk()));
                assertThat(response.path("reason").asText()).as("request %d",count.get()).isEqualTo(expected);
                if(expected.equals("unknown"))assertThat(drained.await(5,java.util.concurrent.TimeUnit.SECONDS)).isTrue();
                assertThat(response.toString()).doesNotContain("private","synthetic","hmac","body","url");
            }
            assertThat(count).hasValue(4);
            assertThat(requests).containsOnly("{\"kind\":\"channel-test\"}");
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM execution_notification_outbox WHERE channel_id=?",Integer.class,Long.valueOf(channel))).isZero();
        }
    }
    @Test void manualRecoveryRequiresMatchingFailedReceiptAndDoesNotDuplicate() throws Exception {
        var received=new java.util.concurrent.atomic.AtomicInteger();
        var eventIds=new ArrayList<String>();
        try(var endpoint=new WebhookTransportTest.Endpoint("127.0.0.1",e->{
            eventIds.add(e.getRequestHeaders().getFirst("X-Apicc-Event-Id"));
            e.sendResponseHeaders(received.incrementAndGet()==1?403:204,-1);e.close();
        })){
            var f=fixture();String ch=channel(f,endpoint.origin("127.0.0.1"));source(f,ch);
            var event=notification(f);assertThat(outbox.deliverOne()).isTrue();
            var path=f.url()+"/notification-deliveries";
            var page=body(member(f,get(path),Map.of()).andExpect(status().isOk()));
            assertThat(page.toString()).doesNotContain("synthetic","private","hmac","body","hash","url");
            var row=page.at("/items/0");assertThat(row.path("retryable").asBoolean()).isTrue();
            String retry=path+"/"+row.path("id").asText()+"/retry";
            var input=new HashMap<String,Object>(Map.of("channelId",ch,"version","1","attempts",1,"eventId",event.path("id").asText(),"confirmed",false));
            member(f,post(retry),input).andExpect(status().isBadRequest());
            assertThat(received).hasValue(1);
            input.put("confirmed",true);input.put("attempts",2);
            member(f,post(retry),input).andExpect(status().isConflict());
            input.put("attempts",1);
            member(f,post(retry),input).andExpect(status().isAccepted());
            member(f,post(retry),input).andExpect(status().isConflict());
            assertThat(outbox.deliverOne()).isTrue();
            member(f,post(retry),input).andExpect(status().isConflict());
            assertThat(received).hasValue(2);
            assertThat(eventIds).containsExactly(event.path("id").asText(),event.path("id").asText());
            assertThat(notification(f).at("/deliveries/0/state").asText()).isEqualTo("acknowledged");
        }
    }
    @Test void observedSourceAtomicallyCreatesOneVersionedFixedBodyDelivery()throws Exception{
        try(var endpoint=new WebhookTransportTest.Endpoint("127.0.0.1",e->{e.sendResponseHeaders(204,-1);e.close();})){var f=fixture();String channel=channel(f,endpoint.origin("127.0.0.1"));source(f,channel);var event=notification(f);
            assertThat(event.path("notificationState").asText()).isEqualTo("pending");assertThat(event.path("deliveries").size()).isEqualTo(1);assertThat(event.at("/deliveries/0/channelVersion").asText()).isEqualTo("1");assertThat(endpoint.count).hasValue(0);
            var row=jdbc.queryForMap("SELECT event_id,body_json,body_hash,channel_version,attempts FROM execution_notification_outbox WHERE event_id=?",Long.valueOf(event.path("id").asText()));assertThat(row.get("event_id").toString()).isEqualTo(event.path("id").asText());assertThat(row.get("body_hash")).isEqualTo(com.autumnharvestc.server.core.Hashes.sha256Hex(row.get("body_json").toString().getBytes(java.nio.charset.StandardCharsets.UTF_8)));assertThat(row.get("attempts")).isEqualTo(0);
            notification(f);assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM execution_notification_outbox WHERE event_id=?",Long.class,Long.valueOf(event.path("id").asText()))).isEqualTo(1);
        }
    }
    @Test void deploymentReductionClampsNewDeliveriesWithoutRewritingTheExistingFixedBudget()throws Exception{
        int attempts=outbound.getMaxAttempts(),response=outbound.getMaxResponseBytes();long ttl=outbound.getDeliveryTtlMs();try(var endpoint=new WebhookTransportTest.Endpoint("127.0.0.1",e->{e.sendResponseHeaders(204,-1);e.close();})){var f=fixture();String ch=channel(f,endpoint.origin("127.0.0.1"));source(f,ch);String first=notification(f).path("id").asText();outbound.setMaxAttempts(1);outbound.setDeliveryTtlMs(5000);outbound.setMaxResponseBytes(64);source(f,ch);String second=notification(f).path("id").asText();var fixed=json.readTree(jdbc.queryForObject("SELECT limits_json FROM execution_notification_outbox WHERE event_id=?",String.class,Long.valueOf(second)));assertThat(fixed.path("maxAttempts").asInt()).isEqualTo(1);assertThat(fixed.path("deliveryTtlMs").asLong()).isEqualTo(5000);assertThat(fixed.path("maxResponseBytes").asInt()).isEqualTo(64);var old=json.readTree(jdbc.queryForObject("SELECT limits_json FROM execution_notification_outbox WHERE event_id=?",String.class,Long.valueOf(first)));assertThat(old.path("maxAttempts").asInt()).isEqualTo(2);assertThat(old.path("deliveryTtlMs").asLong()).isEqualTo(10000);assertThat(endpoint.count).hasValue(0);
        }finally{outbound.setMaxAttempts(attempts);outbound.setDeliveryTtlMs(ttl);outbound.setMaxResponseBytes(response);}
    }
    @Test void realSenderAcknowledgesWithoutHoldingAnyDatabaseGate()throws Exception{
        try(var endpoint=new WebhookTransportTest.Endpoint("127.0.0.1",e->{gatedTransactions.executeWithoutResult(s->jdbc.queryForObject("SELECT id FROM execution_notification_gate WHERE id=1 FOR UPDATE",Long.class));e.sendResponseHeaders(204,-1);e.close();})){var f=fixture();String ch=channel(f,endpoint.origin("127.0.0.1"));source(f,ch);notification(f);outbox.deliverOne();assertThat(endpoint.count).hasValue(1);assertThat(notification(f).path("notificationState").asText()).isEqualTo("acknowledged");}
    }
    @Test void anOldPendingDeliveryStillUsesTheCurrentDeploymentSingleSendDeadline()throws Exception{
        long timeout=outbound.getRequestTimeoutMs();try(var endpoint=new WebhookTransportTest.Endpoint("127.0.0.1",e->{try{Thread.sleep(2200);e.sendResponseHeaders(204,-1);}catch(Exception ignored){}finally{e.close();}})){var f=fixture();now(origin);String ch=channel(f,endpoint.origin("127.0.0.1"));var config=new LinkedHashMap<>(limits());config.put("requestTimeoutMs",3000);member(f,put("/api/v1/workspaces/"+f.ws()+"/notification-channels/"+ch),Map.of("expectedVersion","1","limits",config)).andExpect(status().isOk());source(f,ch);String event=notification(f).path("id").asText();outbound.setRequestTimeoutMs(1000);long start=System.nanoTime();outbox.deliverOne();assertThat(java.util.concurrent.TimeUnit.NANOSECONDS.toMillis(System.nanoTime()-start)).isLessThan(1800);assertThat(notification(f).at("/deliveries/0/reasonCode").asText()).isEqualTo("timeout");assertThat(json.readTree(jdbc.queryForObject("SELECT limits_json FROM execution_notification_outbox WHERE event_id=?",String.class,Long.valueOf(event))).path("requestTimeoutMs").asInt()).isEqualTo(3000);
        }finally{outbound.setRequestTimeoutMs(timeout);}
    }
    @Test void anAmbientDatabaseTransactionCannotBecomeASendingScope(){assertThatThrownBy(()->gatedTransactions.execute(s->{outbox.deliverOne();return null;})).isInstanceOf(IllegalStateException.class);}
    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(strings={"lost-ack","408","429","500","302"})
    void retryIsBoundedAndUsesTheSameEventAndBodyWithoutBusinessResubmission(String mode)throws Exception{
        var received=new java.util.concurrent.CopyOnWriteArrayList<byte[]>();var ids=new java.util.concurrent.CopyOnWriteArrayList<String>();
        try(var endpoint=new WebhookTransportTest.Endpoint("127.0.0.1",e->{received.add(e.getRequestBody().readAllBytes());ids.add(e.getRequestHeaders().getFirst("X-Apicc-Event-Id"));if(received.size()==1&&mode.equals("lost-ack")){e.close();return;}e.getResponseHeaders().set("Location","/must-not-follow");e.sendResponseHeaders(received.size()==1?Integer.parseInt(mode):204,-1);e.close();})){var f=fixture();String ch=channel(f,endpoint.origin("127.0.0.1"));source(f,ch);String event=notification(f).path("id").asText();outbox.deliverOne();assertThat(endpoint.count).hasValue(1);var first=notification(f);assertThat(first.at("/deliveries/0/attempts").asInt()).isEqualTo(1);
            if(mode.equals("302")){assertThat(first.path("notificationState").asText()).isEqualTo("failed");now(origin.plusSeconds(363));outbox.deliverOne();assertThat(endpoint.count).hasValue(1);}else{assertThat(first.path("notificationState").asText()).isEqualTo("pending");outbox.deliverOne();assertThat(endpoint.count).hasValue(1);now(origin.plusSeconds(363));outbox.deliverOne();assertThat(endpoint.count).hasValue(2);assertThat(notification(f).path("notificationState").asText()).isEqualTo("acknowledged");assertThat(received.get(1)).isEqualTo(received.get(0));assertThat(ids).containsExactly(event,event);}
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM execution_jobs WHERE project_id=?",Long.class,Long.valueOf(f.project()))).isZero();
        }
    }
    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(strings={"address","key","disabled","deleted"})
    void channelChangesImmediatelyStopTheOldUnconfirmedVersion(String change)throws Exception{
        try(var endpoint=new WebhookTransportTest.Endpoint("127.0.0.1",e->{e.sendResponseHeaders(204,-1);e.close();})){var f=fixture();String ch=channel(f,endpoint.origin("127.0.0.1"));source(f,ch);notification(f);String path="/api/v1/workspaces/"+f.ws()+"/notification-channels/"+ch;
            if(change.equals("deleted"))member(f,delete(path+"?expectedVersion=1"),Map.of()).andExpect(status().isNoContent());else{var update=new LinkedHashMap<String,Object>();update.put("expectedVersion","1");update.put(change.equals("address")?"url":change.equals("key")?"hmacSecret":"enabled",change.equals("address")?endpoint.origin("127.0.0.1")+"/new-address":change.equals("key")?"new-synthetic-signature-secret":false);member(f,put(path),update).andExpect(status().isOk());}
            var event=notification(f);assertThat(event.at("/deliveries/0/state").asText()).isEqualTo("stopped");assertThat(event.at("/deliveries/0/reasonCode").asText()).isEqualTo("channel-changed");outbox.deliverOne();assertThat(endpoint.count).hasValue(0);
        }
    }
    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(strings={"global","workspace","project"})
    void capacityRejectionIsTerminalAndCannotBeRecreatedWhenCapacityFrees(String scope)throws Exception{
        long old=outbound.getMaxPendingDeliveries();String policy=null;String next=null;
        try(var endpoint=new WebhookTransportTest.Endpoint("127.0.0.1",e->{e.sendResponseHeaders(204,-1);e.close();})){var f=fixture();String ch=channel(f,endpoint.origin("127.0.0.1"));
            if(scope.equals("global"))outbound.setMaxPendingDeliveries(1);else{policy=scope.equals("workspace")?"/api/v1/workspaces/"+f.ws()+"/schedule-policy":f.url()+"/schedule-policy";String version=body(member(f,get(policy),Map.of()).andExpect(status().isOk())).path("version").asText();next=body(member(f,put(policy),Map.of("expectedVersion",version,"policy",Map.of("maxPendingDeliveries",1))).andExpect(status().isOk())).path("version").asText();}
            try{source(f,ch);notification(f);source(f,ch);var second=notification(f);assertThat(second.path("notificationState").asText()).isEqualTo("failed");assertThat(second.at("/deliveries/0/reasonCode").asText()).isEqualTo("notification-capacity");String id=second.path("id").asText();outbox.deliverOne();assertThat(endpoint.count).hasValue(1);notification(f);assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM execution_notification_outbox WHERE event_id=?",Long.class,Long.valueOf(id))).isEqualTo(1);assertThat(notification(f).path("id").asText()).isEqualTo(id);}
            finally{outbound.setMaxPendingDeliveries(old);if(policy!=null)member(f,put(policy),Map.of("expectedVersion",next,"policy",Map.of("maxPendingDeliveries",scope.equals("workspace")?1000:100))).andExpect(status().isOk());}
        }finally{outbound.setMaxPendingDeliveries(old);}
    }
    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(strings={"ttl","attempts"})
    void expiredOrExhaustedPersistedDeliveryCannotStartANewRequest(String exhausted)throws Exception{
        try(var endpoint=new WebhookTransportTest.Endpoint("127.0.0.1",e->{e.sendResponseHeaders(204,-1);e.close();})){var f=fixture();String ch=channel(f,endpoint.origin("127.0.0.1"));source(f,ch);String id=notification(f).path("id").asText();if(exhausted.equals("ttl"))now(origin.plusSeconds(380));else jdbc.update("UPDATE execution_notification_outbox SET attempts=2 WHERE event_id=?",Long.valueOf(id));outbox.deliverOne();var event=notification(f);assertThat(event.path("notificationState").asText()).isEqualTo("failed");assertThat(event.at("/deliveries/0/reasonCode").asText()).isEqualTo(exhausted.equals("ttl")?"delivery-expired":"delivery-exhausted");assertThat(endpoint.count).hasValue(0);}
    }
    @Test void projectHistoryReadsExternalCapacityFailureEvenWhenInAppIsDisabled()throws Exception{
        long cap=outbound.getMaxPendingDeliveries();try(var endpoint=new WebhookTransportTest.Endpoint("127.0.0.1",e->{e.sendResponseHeaders(204,-1);e.close();})){var f=fixture();String ch=channel(f,endpoint.origin("127.0.0.1"));outbound.setMaxPendingDeliveries(1);source(f,ch);notification(f);String plan=source(f,ch);member(f,put(f.url()+"/schedules/"+plan),Map.of("expectedVersion","3","notifications",Map.of("inApp",false,"eventKinds",List.of("expired"),"channelIds",List.of(ch)))).andExpect(status().isOk());notification(f);
            var history=body(member(f,get(f.url()+"/schedules/"+plan+"/notification-history"),Map.of()).andExpect(status().isOk()));assertThat(history.at("/items/0/notificationState").asText()).isEqualTo("failed");assertThat(history.at("/items/0/reasonCodes/0").asText()).isEqualTo("notification-capacity");assertThat(history.at("/items/0/detailState").asText()).isEqualTo("available");assertThat(history.toString()).doesNotContain("synthetic-channel-secret","synthetic-hmac-secret","body_json","lease_token");wire("t5-notification-history",history);
        }finally{outbound.setMaxPendingDeliveries(cap);}
    }
    @Test void historyRechecksTheOriginalProjectPermissionEvenWhenHeadersRemain()throws Exception{
        var f=fixture();String plan=once(f);now(origin.plusSeconds(60));occurrences.scan("history-auth");now(origin.plusSeconds(361));occurrences.scan("history-auth-end");events.observe(Long.valueOf(f.ws()));member(f,get(f.url()+"/schedules/"+plan+"/notification-history"),Map.of()).andExpect(status().isOk());long user=scheduleUsers.findByUsername("admin").orElseThrow().id();jdbc.update("INSERT INTO project_acl(workspace_id,project_id,user_id,role,updated_at) VALUES(?,?,?,'NONE',CURRENT_TIMESTAMP)",Long.valueOf(f.ws()),Long.valueOf(f.project()),user);member(f,get(f.url()+"/schedules/"+plan+"/notification-history"),Map.of()).andExpect(status().isForbidden());
    }
    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(booleans={true,false})
    void historySeparatesUnobservedConsumedUnselectedAndDisabledInAppFacts(boolean selected)throws Exception{
        var f=fixture();String plan=once(f);member(f,put(f.url()+"/schedules/"+plan),Map.of("expectedVersion","2","notifications",Map.of("inApp",false,"eventKinds",List.of(selected?"expired":"failed"),"channelIds",List.of()))).andExpect(status().isOk());now(origin.plusSeconds(60));occurrences.scan("history-observation");now(origin.plusSeconds(361));occurrences.scan("history-observation-expiry");String route=f.url()+"/schedules/"+plan+"/notification-history";var before=body(member(f,get(route),Map.of()).andExpect(status().isOk()));assertThat(before.at("/sources/0/observationState").asText()).isEqualTo("not-observed");assertThat(before.path("items").size()).isZero();events.observe(Long.valueOf(f.ws()));var after=body(member(f,get(route),Map.of()).andExpect(status().isOk()));assertThat(after.at("/sources/0/observationState").asText()).isEqualTo(selected?"recorded":"not-selected");if(selected){assertThat(after.at("/items/0/inApp").asBoolean(true)).isFalse();assertThat(after.at("/items/0/notificationState").asText()).isEqualTo("not-requested");assertThat(after.at("/sources/0/eventId").asText()).isEqualTo(after.at("/items/0/eventId").asText());}else{assertThat(after.path("items").size()).isZero();assertThat(after.at("/sources/0/eventId").isNull()).isTrue();}wire(selected?"t5-notification-history-in-app-disabled":"t5-notification-history-unselected",after);
    }
    @Test void sourceObservationHistoryHasItsOwnBoundedCursor()throws Exception{
        var f=fixture();String plan=cron(f,"skip",300000);now(origin.plusSeconds(60));occurrences.scan("source-page-first");now(origin.plusSeconds(120));occurrences.scan("source-page-second");String route=f.url()+"/schedules/"+plan+"/notification-history";var first=body(member(f,get(route+"?limit=1"),Map.of()).andExpect(status().isOk()));assertThat(first.path("sources").size()).isEqualTo(1);String cursor=first.path("nextSourceBeforeId").asText();assertThat(cursor).matches("[1-9][0-9]*");var second=body(member(f,get(route+"?limit=1&sourceBeforeId="+cursor),Map.of()).andExpect(status().isOk()));assertThat(second.path("sources").size()).isEqualTo(1);assertThat(second.at("/sources/0/sourceId").asText()).isNotEqualTo(first.at("/sources/0/sourceId").asText());assertThat(second.at("/sources/0/observationState").asText()).isEqualTo("not-ready");member(f,get(route+"?sourceBeforeId=0"),Map.of()).andExpect(status().isBadRequest());
    }
    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(strings={"recorded","not-selected","legacy-unknown"})
    void pauseSourceHistoryPostHocValidationUsesOnlyRealKnownProvenance(String mode)throws Exception{
        var f=fixture();now(origin);var input=save(f);input.put("notifications",Map.of("inApp",false,"eventKinds",List.of(mode.equals("not-selected")?"failed":"paused"),"channelIds",List.of()));String plan=body(member(f,post(f.url()+"/schedules"),input).andExpect(status().isCreated())).path("id").asText();if(mode.equals("legacy-unknown"))jdbc.update("UPDATE execution_schedules SET notification_pause_source_version=NULL WHERE id=?",Long.valueOf(plan));String route=f.url()+"/schedules/"+plan+"/notification-history";var before=body(member(f,get(route),Map.of()).andExpect(status().isOk()));assertThat(before.at("/pauseSource/observationState").asText()).isEqualTo(mode.equals("legacy-unknown")?"unknown":"not-observed");events.observe(Long.valueOf(f.ws()));var after=body(member(f,get(route),Map.of()).andExpect(status().isOk()));assertThat(after.at("/pauseSource/observationState").asText()).isEqualTo(mode.equals("legacy-unknown")?"unknown":mode);assertThat(after.at("/pauseSource/sourceId").asText()).isEqualTo("schedule/"+plan);if(mode.equals("legacy-unknown")){assertThat(after.at("/pauseSource/sourceVersion").isNull()).isTrue();assertThat(after.path("items").size()).isZero();}else{assertThat(after.at("/pauseSource/sourceVersion").asText()).isEqualTo("1");if(mode.equals("recorded")){assertThat(after.at("/pauseSource/inApp").asBoolean(true)).isFalse();assertThat(after.at("/pauseSource/eventId").asText()).isEqualTo(after.at("/items/0/eventId").asText());assertThat(after.at("/items/0/notificationState").asText()).isEqualTo("not-requested");}else{assertThat(after.at("/pauseSource/eventId").isNull()).isTrue();assertThat(after.path("items").size()).isZero();}}wire("t5-notification-history-pause-"+mode,after);
    }
    @Test void realReleasedJobAndConsumedSourceAllowPruningWithoutReemittingItsRemainingJob()throws Exception{
        var f=fixture();String plan=once(f);now(origin.plusSeconds(60));var claim=occurrences.scan("retention-job").getFirst();String job=submission.submit(claim).orElseThrow().jobId();now(origin.plusSeconds(31L*86400));
        assertThat(retention.prune(List.of(claim.id()),notificationRetention)).isZero();assertThat(occurrenceRows.hasReleasedJob(occurrenceRows.row(Long.valueOf(claim.id()),false))).isFalse();
        member(f,post("/api/v1/jobs/"+job+"/cancel"),Map.of()).andExpect(status().isOk());now(origin.plusSeconds(61));occurrences.scan("retention-release");events.observe(Long.valueOf(f.ws()));long count=jdbc.queryForObject("SELECT COUNT(*) FROM execution_notification_events WHERE project_id=?",Long.class,Long.valueOf(f.project()));now(origin.plusSeconds(31L*86400));
        assertThat(retention.prune(List.of(claim.id()),notificationRetention)).isEqualTo(1);assertThat(occurrenceRows.find(Long.valueOf(claim.id()),false)).isEmpty();events.observe(Long.valueOf(f.ws()));occurrences.scan("after-prune");assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM execution_notification_events WHERE project_id=?",Long.class,Long.valueOf(f.project()))).isEqualTo(count);assertThat(jdbc.queryForObject("SELECT schedule_occurrence_id FROM execution_jobs WHERE id=?",String.class,Long.valueOf(job))).isEqualTo(claim.id());assertThat(jdbc.queryForObject("SELECT last_admitted_planned_at_utc FROM execution_schedules WHERE id=?",java.time.OffsetDateTime.class,Long.valueOf(plan))).isNotNull();
    }
    @Test void unselectedConsumedSourcesCanBePrunedInBoundedPagesAndNeverBackfilled()throws Exception{
        var f=fixture();var ids=new ArrayList<String>();var plans=new ArrayList<String>();for(int i=0;i<2;i++){String plan=once(f);plans.add(plan);member(f,put(f.url()+"/schedules/"+plan),Map.of("expectedVersion","2","notifications",Map.of("inApp",true,"eventKinds",List.of("succeeded"),"channelIds",List.of()))).andExpect(status().isOk());now(origin.plusSeconds(60));occurrences.scan("unselected-retention");now(origin.plusSeconds(361));occurrences.scan("unselected-expiry");ids.add(jdbc.queryForObject("SELECT id FROM execution_schedule_occurrences WHERE schedule_id=?",String.class,Long.valueOf(plan)));}events.observe(Long.valueOf(f.ws()));now(origin.plusSeconds(31L*86400));int batch=schedulerProperties.getBatchSize();try{schedulerProperties.setBatchSize(1);assertThat(retention.prune(ids,notificationRetention)).isEqualTo(1);}finally{schedulerProperties.setBatchSize(batch);}assertThat(retention.prune(ids,notificationRetention)).isEqualTo(1);for(String plan:plans)member(f,put(f.url()+"/schedules/"+plan),Map.of("expectedVersion","3","notifications",Map.of("inApp",true,"eventKinds",List.of("expired"),"channelIds",List.of()))).andExpect(status().isOk());events.observe(Long.valueOf(f.ws()));occurrences.scan("after-unselected-prune");assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM execution_notification_events WHERE project_id=?",Long.class,Long.valueOf(f.project()))).isZero();
    }
    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(strings={"exhausted","retry-after","revoked"})
    void actualRetryBudgetAndRevocationCannotProduceAFurtherRequest(String mode)throws Exception{
        try(var endpoint=new WebhookTransportTest.Endpoint("127.0.0.1",e->{if(mode.equals("retry-after"))e.getResponseHeaders().set("Retry-After","120");e.sendResponseHeaders(500,-1);e.close();})){var f=fixture();String ch=channel(f,endpoint.origin("127.0.0.1"));source(f,ch);notification(f);if(mode.equals("revoked"))outbound.setAllowedWebhookOrigins(List.of());outbox.deliverOne();if(mode.equals("exhausted")){now(origin.plusSeconds(363));outbox.deliverOne();}now(origin.plusSeconds(370));outbox.deliverOne();assertThat(endpoint.count).hasValue(mode.equals("exhausted")?2:mode.equals("revoked")?0:1);var event=notification(f);assertThat(event.at("/deliveries/0/reasonCode").asText()).isEqualTo(mode.equals("exhausted")?"delivery-exhausted":mode.equals("revoked")?"outbound-denied":"delivery-expired");
        }
    }
    @Test void unobservedSourceAndPendingDeliveryBlockPruningUntilBothRealProofsExist()throws Exception{
        try(var endpoint=new WebhookTransportTest.Endpoint("127.0.0.1",e->{e.sendResponseHeaders(204,-1);e.close();})){var f=fixture();String ch=channel(f,endpoint.origin("127.0.0.1"));String plan=source(f,ch);String occurrence=jdbc.queryForObject("SELECT id FROM execution_schedule_occurrences WHERE schedule_id=?",String.class,Long.valueOf(plan));now(origin.plusSeconds(31L*86400));assertThat(retention.prune(List.of(occurrence),notificationRetention)).isZero();
            now(origin.plusSeconds(361));events.observe(Long.valueOf(f.ws()));now(origin.plusSeconds(31L*86400));assertThat(retention.prune(List.of(occurrence),notificationRetention)).isZero();outbox.deliverOne();assertThat(endpoint.count).hasValue(0);assertThat(retention.prune(List.of(occurrence),notificationRetention)).isEqualTo(1);
        }
    }
    @Test void detailCleanupKeepsDeduplicationHeadsAndHistoryAfterOccurrenceDeletion()throws Exception{
        try(var endpoint=new WebhookTransportTest.Endpoint("127.0.0.1",e->{e.sendResponseHeaders(204,-1);e.close();})){var f=fixture();String ch=channel(f,endpoint.origin("127.0.0.1"));String plan=source(f,ch);String event=notification(f).path("id").asText();outbox.deliverOne();now(origin.plusSeconds(31L*86400));notificationRetention.clean();
            assertThat(jdbc.queryForObject("SELECT body_json FROM execution_notification_events WHERE id=?",String.class,Long.valueOf(event))).isNull();assertThat(jdbc.queryForObject("SELECT body_json FROM execution_notification_outbox WHERE event_id=?",String.class,Long.valueOf(event))).isNull();assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM execution_schedule_occurrences WHERE schedule_id=?",Long.class,Long.valueOf(plan))).isZero();
            events.observe(Long.valueOf(f.ws()));occurrences.scan("after-cleanup");assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM execution_notification_events WHERE source_id=(SELECT source_id FROM execution_notification_events WHERE id=?)",Long.class,Long.valueOf(event))).isEqualTo(1);assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM execution_notification_outbox WHERE event_id=?",Long.class,Long.valueOf(event))).isEqualTo(1);assertThat(endpoint.count).hasValue(1);
            var history=body(member(f,get(f.url()+"/schedules/"+plan+"/notification-history"),Map.of()).andExpect(status().isOk()));assertThat(history.at("/items/0/detailState").asText()).isEqualTo("expired");assertThat(history.at("/items/0/notificationState").asText()).isEqualTo("acknowledged");wire("t5-notification-history-expired",history);
        }
    }
    @org.junit.jupiter.params.ParameterizedTest @org.junit.jupiter.params.provider.ValueSource(strings={"owner","token","lease","expired"})
    void aStaleSenderCannotOverwriteAChangedLeaseOrItsExpiry(String changed)throws Exception{
        var entered=new java.util.concurrent.CountDownLatch(1);var release=new java.util.concurrent.CountDownLatch(1);var pool=java.util.concurrent.Executors.newSingleThreadExecutor();
        try(var endpoint=new WebhookTransportTest.Endpoint("127.0.0.1",e->{entered.countDown();try{release.await(3,java.util.concurrent.TimeUnit.SECONDS);}catch(InterruptedException ignored){}e.sendResponseHeaders(204,-1);e.close();})){var f=fixture();String ch=channel(f,endpoint.origin("127.0.0.1"));source(f,ch);String event=notification(f).path("id").asText();var sending=pool.submit(()->outbox.deliverOne());assertThat(entered.await(2,java.util.concurrent.TimeUnit.SECONDS)).isTrue();
            if(changed.equals("owner"))jdbc.update("UPDATE execution_notification_outbox SET owner_id='new-owner' WHERE event_id=?",Long.valueOf(event));else if(changed.equals("token"))jdbc.update("UPDATE execution_notification_outbox SET lease_token='new-token' WHERE event_id=?",Long.valueOf(event));else if(changed.equals("lease"))jdbc.update("UPDATE execution_notification_outbox SET lease_until_utc=? WHERE event_id=?",origin.plusSeconds(400).atOffset(java.time.ZoneOffset.UTC),Long.valueOf(event));else now(origin.plusSeconds(400));release.countDown();sending.get(3,java.util.concurrent.TimeUnit.SECONDS);assertThat(jdbc.queryForObject("SELECT state FROM execution_notification_outbox WHERE event_id=?",String.class,Long.valueOf(event))).isEqualTo("sending");
        }finally{release.countDown();pool.shutdownNow();}
    }
}
