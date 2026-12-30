package com.autumnharvestc.server;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.env.EnvironmentPostProcessor;
import org.springframework.boot.origin.OriginLookup;
import org.springframework.boot.origin.OriginTrackedResource;
import org.springframework.boot.origin.TextResourceOrigin;
import org.springframework.core.env.ConfigurableEnvironment;
import org.springframework.core.env.EnumerablePropertySource;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.SystemEnvironmentPropertySource;
import org.springframework.core.io.ClassPathResource;

import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

/** Keep the existing internal property names and Spring's source order for both public prefixes. */
public final class DeploymentAliases implements EnvironmentPostProcessor {
    @Override
    public void postProcessEnvironment(ConfigurableEnvironment environment, SpringApplication application) {
        var sources = environment.getPropertySources();
        Map<String,String> current = new HashMap<>(), legacy = new HashMap<>();
        for (var source : sources) {
            if (!(source instanceof EnumerablePropertySource<?> entries)) continue;
            var aliases = new LinkedHashMap<String,Object>();
            for (String key : entries.getPropertyNames()) {
                boolean modern = key.startsWith("apitern.") || key.startsWith("APITERN_");
                if (!modern && !key.startsWith("apicc.") && !key.startsWith("APICC_")) continue;
                Object value = entries.getProperty(key);
                if (value == null) continue;
                String suffix = key.substring(modern ? "apitern.".length() : "apicc.".length());
                if (modern) aliases.put((key.startsWith("APITERN_") ? "APICC_" : "apicc.") + suffix, value);
                // The shipped defaults aren't an operator-supplied second setting.
                if (OriginLookup.getOrigin(source, key) instanceof TextResourceOrigin origin) {
                    var file = origin.getResource();
                    if (file instanceof OriginTrackedResource tracked) file = tracked.getResource();
                    if (file instanceof ClassPathResource path && path.getPath().equals("application.yml")) continue;
                }
                (modern ? current : legacy).putIfAbsent(identity(suffix), value.toString());
            }
            if (aliases.isEmpty()) continue;
            String name = "apitern-" + source.getName();
            // Boot needs the systemEnvironment suffix for compact relaxed names and indexed properties.
            sources.addAfter(source.getName(), source instanceof SystemEnvironmentPropertySource
                ? new SystemEnvironmentPropertySource(name, aliases) : new MapPropertySource(name, aliases));
        }
        for (var entry : current.entrySet()) {
            String previous = legacy.get(entry.getKey());
            if (previous != null && !previous.equals(entry.getValue())) {
                throw new IllegalStateException("APITERN_CONFIGURATION_CONFLICT");
            }
        }
    }

    private static String identity(String suffix) {
        // application.yml has shorter deployment spellings for the public listener.
        String name = suffix.toLowerCase(Locale.ROOT).replaceAll("[._-]", "");
        return switch (name) {
            case "shareviewerdir" -> "collaborationpublicaccessviewerdir";
            case "collaborationmanagementbaseurl" -> "collaborationpublicaccessmanagementbaseurl";
            case "collaborationpublicenabled", "collaborationpublicbindaddress",
                 "collaborationpublicport", "collaborationpublicbaseurl" ->
                name.replace("collaborationpublic", "collaborationpublicaccess");
            default -> name;
        };
    }
}
