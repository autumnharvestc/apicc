package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.core.GlobalExceptionHandler;
import com.autumnharvestc.server.core.ProtocolHeaders;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.List;

/** Validate before the browser, agent or automation path can accept a credential or renew a session. */
@Component
@Order(5)
public final class ProtocolHeaderFilter extends OncePerRequestFilter {
    private final ObjectMapper json;

    public ProtocolHeaderFilter(ObjectMapper json) { this.json = json; }

    @Override protected boolean shouldNotFilter(HttpServletRequest request) {
        return !request.getRequestURI().startsWith("/api/v1/");
    }

    @Override protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        try {
            for (String field : List.of("Web","Session","CSRF","Call","Gateway")) ProtocolHeaders.read(request,field);
            for (String name : List.of("Authorization","Origin","Sec-Fetch-Site","X-Report-Hash")) ProtocolHeaders.single(request,name);
            ProtocolHeaders.cookie(request,WebSessions.COOKIE);
        } catch (ApiException invalid) {
            response.setStatus(invalid.getStatus().value());
            response.setHeader("Cache-Control","no-store");
            response.setContentType("application/json;charset=UTF-8");
            json.writeValue(response.getOutputStream(),new GlobalExceptionHandler.ApiError(invalid.getCode(),invalid.getMessage()));
            return;
        }
        chain.doFilter(request,response);
    }
}
