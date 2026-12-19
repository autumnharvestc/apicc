package com.autumnharvestc.server.execution.notifications;

import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.execution.agent.AgentRepo;
import com.autumnharvestc.server.execution.scheduling.ScheduleTimeSource;
import com.autumnharvestc.server.store.UserAccount;
import com.autumnharvestc.server.workspace.WorkspaceGuard;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;
import java.net.URI;
import java.util.Arrays;
import java.util.UUID;

import static com.autumnharvestc.server.execution.agent.AgentRepo.*;

/** Send one fixed test message through the same authorized transport as scheduled deliveries.
 * No outbox item, schedule mutation, caller URL, custom body or automatic retries. */
@RestController
@RequestMapping("/api/v1/workspaces/{ws}/notification-channels")
public class NotificationProbeController {
    private final WorkspaceGuard guard;
    private final NotificationChannelRepo channels;
    private final NotificationChannelService service;
    private final ChannelCipher cipher;
    private final NotificationTransport transport;
    private final ScheduleTimeSource time;
    private final AgentRepo audit;

    public NotificationProbeController(WorkspaceGuard guard, NotificationChannelRepo channels,
            NotificationChannelService service, ChannelCipher cipher, NotificationTransport transport,
            ScheduleTimeSource time, AgentRepo audit) {
        this.guard=guard;
        this.channels=channels;
        this.service=service;
        this.cipher=cipher;
        this.transport=transport;
        this.time=time;
        this.audit=audit;
    }

    public record Result(String channelId, String version, boolean acknowledged, String reason, Integer status) {}

    @PostMapping("/{channel}/test")
    public Result test(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount actor,
            @PathVariable String ws, @PathVariable String channel, @RequestBody JsonNode input) {
        long workspace = id(ws);
        guard.requireAdmin(workspace, actor);
        if (!input.isObject() || input.size() != 2 || !input.path("confirmed").isBoolean()
                || !input.path("confirmed").booleanValue() || !input.path("expectedVersion").isTextual()) {
            throw error(HttpStatus.BAD_REQUEST, "validation_failed", "请确认向已保存的通知渠道试发一条消息");
        }
        var expected = version(input.get("expectedVersion").textValue());
        var row = channels.find(workspace, id(channel), false)
                .filter(r -> !r.deleted() && r.enabled() && r.version() == expected)
                .orElseThrow(() -> error(HttpStatus.CONFLICT, "version_conflict", "请重新核对渠道状态与版本"));
        var limits = service.limits(row);
        var destination = cipher.open(row);
        try {
            // Older rows may retain an upper-case host or an explicit default port.
            // Compare the same canonical origins the channel list showed at confirmation.
            try {
                String origin = NotificationChannelService.origin(destination.uri());
                if (!origin.equals(NotificationChannelService.origin(URI.create(row.origin())))) {
                    throw ChannelCipher.unavailable();
                }
            }
            catch (IllegalArgumentException ignored) { throw ChannelCipher.unavailable(); }
            guard.requireAdmin(workspace, actor);
            audit.audit(actor.id(), "notification-channel.test", "notify-channel", row.id(), row.version());
            var result = transport.send(destination, "{\"kind\":\"channel-test\"}".getBytes(StandardCharsets.UTF_8),
                    "test-" + UUID.randomUUID(), time.now(), limits);
            String reason = result.acknowledged() ? "acknowledged" : switch (result.reasonCode()) {
                case "outbound-denied" -> "blocked";
                case "channel-changed" -> "changed";
                case "response-too-large", "http-retryable", "http-terminal" -> "rejected";
                default -> "unknown";
            };
            return new Result(channel, String.valueOf(row.version()), result.acknowledged(), reason, result.status());
        } finally {
            Arrays.fill(destination.hmacSecret(), (byte)0);
        }
    }
}
