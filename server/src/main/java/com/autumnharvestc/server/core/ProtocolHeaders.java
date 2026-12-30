package com.autumnharvestc.server.core;

import com.sun.net.httpserver.Headers;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpStatus;

import java.util.function.BiConsumer;

/** A single value per spelling. During migration the two spellings must agree exactly. */
public final class ProtocolHeaders {
    private static final String CURRENT = "X-ApiTern-";
    private static final String LEGACY = "X-Apicc-";

    private ProtocolHeaders() {}

    public static String read(HttpServletRequest request, String field) {
        return resolve(single(request, CURRENT + field), single(request, LEGACY + field));
    }

    public static String read(Headers headers, String field) {
        return resolve(single(headers, CURRENT + field), single(headers, LEGACY + field));
    }

    public static String single(HttpServletRequest request, String name) {
        var values = request.getHeaders(name);
        if (values == null || !values.hasMoreElements()) return null;
        String value = values.nextElement();
        if (values.hasMoreElements()) throw ambiguous();
        return value;
    }

    public static String single(Headers headers, String name) {
        var values = headers.get(name);
        if (values == null || values.isEmpty()) return null;
        if (values.size() != 1) throw ambiguous();
        return values.getFirst();
    }

    public static String cookie(HttpServletRequest request, String name) {
        var cookies = request.getCookies();
        if (cookies == null) return null;
        String value = null;
        for (var cookie : cookies) {
            if (!name.equals(cookie.getName())) continue;
            if (value != null) throw ambiguous();
            value = cookie.getValue();
        }
        return value;
    }

    private static String resolve(String current, String legacy) {
        if (current != null && legacy != null && !current.equals(legacy)) throw ambiguous();
        return current == null ? legacy : current;
    }

    private static ApiException ambiguous() {
        return new ApiException(HttpStatus.BAD_REQUEST, "ambiguous_header", "请求头重复或新旧名称的值不一致");
    }

    public static boolean reserved(String name) {
        return name.regionMatches(true, 0, CURRENT, 0, CURRENT.length())
            || name.regionMatches(true, 0, LEGACY, 0, LEGACY.length());
    }

    public static void write(BiConsumer<String,String> set, String field, String value) {
        set.accept(CURRENT + field, value);
        set.accept(LEGACY + field, value);
    }
}
