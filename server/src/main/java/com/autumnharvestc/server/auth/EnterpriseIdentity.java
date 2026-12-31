package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.access.Capability;
import com.autumnharvestc.server.store.TokenRepo;
import org.springframework.context.annotation.Bean;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import com.autumnharvestc.server.core.Role;
import com.autumnharvestc.server.store.MembershipRepo.DirectoryScope;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.context.annotation.Configuration;
import org.springframework.boot.context.properties.EnableConfigurationProperties;

import java.net.URI;
import java.util.*;

@Configuration(proxyBeanMethods=false)
@EnableConfigurationProperties(EnterpriseIdentity.class)
@org.springframework.context.annotation.Import(SessionPolicies.class)
class IdentityConfiguration {
    @Bean @Order(0)
    ApplicationRunner reconcileSessionPolicy(SessionPolicies policies) {
        return args -> policies.reconcile();
    }
    @Bean
    TokenRepo.OidcIssuers sessionIssuers(EnterpriseIdentity identity) {
        return identity.trustedIssuers()::contains;
    }

    // Application runners execute after all configuration binding and database initialization.
    @Bean @Order(0)
    ApplicationRunner reconcileOidcSessions(EnterpriseIdentity identity, TokenRepo tokens) {
        return args -> tokens.revokeUntrustedOidc(identity.trustedIssuers());
    }
}

@ConfigurationProperties("apicc.identity")
record EnterpriseIdentity(URI issuer, URI publicOrigin, URI authorizeUrl, URI tokenUrl, URI jwksUrl, URI logoutUrl,
                          String clientId, String clientSecret, String acr, boolean provision, boolean requireOidc,
                          @DefaultValue List<Mapping> mappings, @DefaultValue List<Source> providers, String label) {
    record Source(String id,String label,URI issuer,URI authorizeUrl,URI tokenUrl,URI jwksUrl,URI logoutUrl,
                  String clientId,String clientSecret,String acr,boolean provision,@DefaultValue List<Mapping> mappings) {
        Source {
            if(id==null || !id.matches("[a-z][a-z0-9_-]{0,31}") || "default".equals(id)
                    || issuer==null || label==null || label.isBlank() || label.length()>64)
                throw new IllegalArgumentException("身份源名称或标识无效");
        }
        EnterpriseIdentity settings(URI origin,boolean required) {
            return new EnterpriseIdentity(issuer,origin,authorizeUrl,tokenUrl,jwksUrl,logoutUrl,
                    clientId,clientSecret,acr,provision,required,mappings,List.of(),label);
        }
        @Override public String toString() { return "Source["+id+"]"; }
    }
    Set<String> trustedIssuers() {
        var trusted=new HashSet<String>();
        if(issuer!=null)trusted.add(issuer.toString());
        for(var provider:providers)trusted.add(provider.issuer().toString());
        return Set.copyOf(trusted);
    }
    record Choice(String id,String label,boolean logout) {}
    List<Choice> choices() {
        if(issuer==null)return List.of();
        var entries=new ArrayList<Choice>();
        entries.add(new Choice("default",label,logoutUrl!=null));
        for(var it:providers) entries.add(new Choice(it.id(),it.label(),it.logoutUrl()!=null));
        return entries;
    }

    Optional<EnterpriseIdentity> source(String id) {
        if(issuer==null)return Optional.empty();
        if(id==null || "default".equals(id))return Optional.of(this);
        return providers.stream().filter(it->it.id().equals(id)).findFirst().map(it->it.settings(publicOrigin,requireOidc));
    }
    Optional<EnterpriseIdentity> byIssuer(String value) {
        if(issuer!=null && issuer.toString().equals(value))return Optional.of(this);
        return providers.stream().filter(it->it.issuer().toString().equals(value)).findFirst()
                .map(it->it.settings(publicOrigin,requireOidc));
    }
    record Mapping(String group, long workspace, Role role, Set<Long> projects, Set<String> capabilities) {
        Mapping {
            if(group==null || group.isBlank() || workspace<1 || !Set.of(Role.VIEWER,Role.EDITOR).contains(role)
                    || projects==null || projects.isEmpty() || projects.size()>256 || projects.stream().anyMatch(id->id<1))
                throw new IllegalArgumentException("目录组须指定工作区、项目及查看者或编辑者角色");
            if(capabilities==null) capabilities=Set.of();
            if(!Arrays.stream(Capability.values()).map(Capability::code).toList().containsAll(capabilities))
                throw new IllegalArgumentException("未知目录能力");
        }
    }

    EnterpriseIdentity {
        if(mappings==null) mappings=List.of();
        if(providers==null) providers=List.of();
        if(publicOrigin!=null) {
            check(publicOrigin);
            if(!publicOrigin.getPath().isEmpty() || publicOrigin.getQuery()!=null)
                throw new IllegalArgumentException("管理台地址不能包含路径或查询");
        }
        if(issuer!=null) {
            if(label==null || label.isBlank())label=issuer.getHost();
            var ids=new HashSet<String>();
            var names=new HashSet<>(Set.of(label));
            var issuers=new HashSet<>(Set.of(issuer));
            for(var provider:providers) {
                if(!ids.add(provider.id()) || !issuers.add(provider.issuer()) || !names.add(provider.label()))
                    throw new IllegalArgumentException("身份源重复");
                provider.settings(publicOrigin,requireOidc);
            }
        }
        if(issuer==null && (requireOidc || !providers.isEmpty())) throw new IllegalArgumentException("强制企业登录需要配置身份源");
        if(issuer!=null) {
            if(clientId==null || clientId.isBlank() || clientSecret==null || clientSecret.isBlank())
                throw new IllegalArgumentException("未配置企业身份客户端");
            for(URI endpoint:List.of(issuer,publicOrigin,authorizeUrl,tokenUrl,jwksUrl)) check(endpoint);
            if(logoutUrl!=null) check(logoutUrl);
            if(!publicOrigin.getPath().isEmpty() || publicOrigin.getQuery()!=null || issuer.getQuery()!=null)
                throw new IllegalArgumentException("请设置规范化的身份源与管理台地址");
        }
    }
    @Override public String toString(){return "EnterpriseIdentity[configured="+(issuer!=null)+"]";}
    private static void check(URI url) {
        if(url.getUserInfo()!=null || url.getFragment()!=null || url.getHost()==null ||
                !("https".equals(url.getScheme()) || ("http".equals(url.getScheme()) && "127.0.0.1".equals(url.getHost()))))
            throw new IllegalArgumentException("企业身份端点必须使用 HTTPS，隔离测试仅允许 127.0.0.1");
    }
    Map<Long,DirectoryScope> desired(Set<String> groups) {
        var result=new TreeMap<Long,DirectoryScope>();
        var conflicts=new HashSet<Long>();
        for(var rule:mappings) {
            if(!groups.contains(rule.group())) continue;
            DirectoryScope scope=new DirectoryScope(rule.role(),rule.projects(),rule.capabilities());
            var previous=result.putIfAbsent(rule.workspace(),scope);
            if(previous!=null && !previous.equals(scope)) conflicts.add(rule.workspace());
        }
        // Ambiguity must not retain an old grant or combine permissions.
        conflicts.forEach(result::remove);
        return result;
    }
}
