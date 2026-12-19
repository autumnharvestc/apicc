package com.autumnharvestc.server.core;

import org.springframework.boot.availability.ApplicationAvailability;
import org.springframework.boot.availability.ReadinessState;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/**
 * 无认证就绪探测。监听端口早于管理员、默认工作区等 ApplicationRunner 就绪。
 */
@RestController
public class PingController {
    private final ApplicationAvailability availability;

    public PingController(ApplicationAvailability availability) {
        this.availability = availability;
    }

    @GetMapping("/api/v1/ping")
    public Map<String, String> ping() {
        if (availability.getReadinessState() != ReadinessState.ACCEPTING_TRAFFIC) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "server_not_ready", "服务尚未就绪");
        }
        return Map.of("status", "ok");
    }
}
