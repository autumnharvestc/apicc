package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.core.ApiException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.util.HashMap;
import java.util.Map;
import java.util.function.Supplier;

/** Single-node deployment. Reserve before bcrypt to bound concurrent failures. */
@Component
public class AuthAttempts {
    private final Map<String,Integer> counts=new HashMap<>();
    private long window=System.nanoTime();

    public <T> T attempt(String remote, String name, Supplier<T> operation) {
        String ip="ip:"+remote;
        String key="account:"+name;
        synchronized (counts) {
            long now=System.nanoTime();
            if (now-window>=60_000_000_000L) {
                counts.clear();
                window=now;
            }
            if(counts.size()>=10000 || counts.getOrDefault(key,0)>=5 || counts.getOrDefault(ip,0)>=60)
                throw new ApiException(HttpStatus.TOO_MANY_REQUESTS,"auth_rate_limited","尝试次数过多，请在一分钟后重试");
            counts.merge(ip,1,Integer::sum);
            counts.merge(key,1,Integer::sum);
        }
        T result=operation.get();
        synchronized (counts) {
            counts.remove(key);
            counts.computeIfPresent(ip,(source,total) -> total==1?null:total-1);
        }
        return result;
    }
}
