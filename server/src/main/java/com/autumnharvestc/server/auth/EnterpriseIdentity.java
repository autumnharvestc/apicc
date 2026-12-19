package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.access.Capability;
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
class IdentityConfiguration {}

@ConfigurationProperties("apicc.identity")
record EnterpriseIdentity(URI issuer, URI publicOrigin, URI authorizeUrl, URI tokenUrl, URI jwksUrl, URI logoutUrl,
                          String clientId, String clientSecret, String acr, boolean provision, boolean requireOidc,
                          @DefaultValue List<Mapping> mappings) {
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
        if(issuer==null && requireOidc) throw new IllegalArgumentException("强制企业登录需要配置身份源");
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
