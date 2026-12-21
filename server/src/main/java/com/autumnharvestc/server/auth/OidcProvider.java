package com.autumnharvestc.server.auth;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.util.DefaultResourceRetriever;
import com.nimbusds.oauth2.sdk.*;
import com.nimbusds.oauth2.sdk.auth.ClientSecretBasic;
import com.nimbusds.oauth2.sdk.auth.Secret;
import com.nimbusds.oauth2.sdk.id.*;
import com.nimbusds.oauth2.sdk.pkce.*;
import com.nimbusds.openid.connect.sdk.*;
import com.nimbusds.openid.connect.sdk.claims.ACR;
import com.nimbusds.openid.connect.sdk.validators.IDTokenValidator;

import java.net.URI;
import java.time.Instant;
import java.util.*;

class OidcProvider {
    private final EnterpriseIdentity cfg;
    private final IDTokenValidator validator;

    private final String source;

    OidcProvider(EnterpriseIdentity cfg,String source) throws Exception {
        this.cfg=cfg;
        this.source=source;
        if(cfg.issuer()==null) {
            validator=null;
            return;
        }
        validator=new IDTokenValidator(new Issuer(cfg.issuer().toString()),new ClientID(cfg.clientId()),
                JWSAlgorithm.RS256,cfg.jwksUrl().toURL(),new DefaultResourceRetriever(3000,5000,256*1024));
        validator.setMaxClockSkew(30);
    }

    private URI callback() { return cfg.publicOrigin().resolve("/api/v1/auth/oidc/callback"+("default".equals(source)?"":"/"+source)); }

    URI authorize(State state,Nonce nonce,CodeVerifier verifier) {
        var builder=new AuthenticationRequest.Builder(new ResponseType(ResponseType.Value.CODE),
                Scope.parse("openid profile"),new ClientID(cfg.clientId()),callback())
                .endpointURI(cfg.authorizeUrl()).state(state).nonce(nonce)
                .codeChallenge(verifier,CodeChallengeMethod.S256);
        if(cfg.acr()!=null && !cfg.acr().isBlank())builder.acrValues(List.of(new ACR(cfg.acr())));
        return builder.build().toURI();
    }

    EnterpriseAccounts.Subject validate(String code,Nonce nonce,CodeVerifier verifier) throws Exception {
        var client=new ClientSecretBasic(new ClientID(cfg.clientId()),new Secret(cfg.clientSecret()));
        var grant=new AuthorizationCodeGrant(new AuthorizationCode(code),callback(),verifier);
        var request=new TokenRequest(cfg.tokenUrl(),client,grant).toHTTPRequest();
        request.setFollowRedirects(false);
        request.setConnectTimeout(3000);
        request.setReadTimeout(5000);
        var response=OIDCTokenResponseParser.parse(request.send());
        if(!(response instanceof OIDCTokenResponse success)) throw new IllegalArgumentException();
        var claims=validator.validate(success.getOIDCTokens().getIDToken(),nonce);
        var now=Instant.now();
        if(claims.getIssueTime().toInstant().isBefore(now.minusSeconds(330))
                || claims.getIssueTime().toInstant().isAfter(now.plusSeconds(30))
                || !claims.getExpirationTime().toInstant().isAfter(now)
                || claims.getAudience().size()!=1
                || claims.getAuthorizedParty()!=null && !cfg.clientId().equals(claims.getAuthorizedParty().getValue())
                || cfg.acr()!=null && !cfg.acr().isBlank() && !cfg.acr().equals(String.valueOf(claims.getACR())))
            throw new IllegalArgumentException();
        String subject=claims.getSubject().getValue();
        if(subject.isBlank() || subject.length()>255)throw new IllegalArgumentException();
        Set<String> groups=new HashSet<>();
        if(claims.getClaim("groups") instanceof List<?> list) {
            for(Object value:list)if(value instanceof String group)groups.add(group);
        }
        return new EnterpriseAccounts.Subject(subject,claims.getStringClaim("name"),groups);
    }
}
