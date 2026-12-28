package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.core.ApiException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.core.io.ClassPathResource;
import java.util.concurrent.*;
import static org.assertj.core.api.Assertions.*;

class SharedAuthenticationTest {
    private final DriverManagerDataSource source=new DriverManagerDataSource("jdbc:h2:mem:shared-auth;DB_CLOSE_DELAY=-1","sa","");
    private final JdbcTemplate db=new JdbcTemplate(source);
    private AuthAttempts node(){return new AuthAttempts(db,new DataSourceTransactionManager(source));}
    private LoginExchanges store(){return new LoginExchanges(db,new DataSourceTransactionManager(source),new ObjectMapper(),new TokenService());}
    @Test void sharedAcrossInstancesAndRestarts() throws Exception {
        new ResourceDatabasePopulator(new ClassPathResource("schema.sql")).execute(source);
        for(String transition:java.util.List.of("otp_required","password_change_required")) {
            assertThatThrownBy(()->node().attempt("web","bob",()->{
                throw new ApiException(org.springframework.http.HttpStatus.FORBIDDEN,transition,"next step");
            })).isInstanceOf(ApiException.class);
            assertThat(db.queryForObject("SELECT COUNT(*) FROM auth_attempts",Integer.class)).isZero();
        }
        for(int i=0;i<5;i++){
            String ip="site"+i;
            assertThatThrownBy(()->node().attempt(ip,"bob",()->{throw new IllegalArgumentException();})).isInstanceOf(IllegalArgumentException.class);
        }
        assertThatThrownBy(()->node().attempt("other","bob",()->true)).isInstanceOf(ApiException.class);
        db.update("UPDATE auth_attempts SET expires_at=CURRENT_TIMESTAMP");
        assertThat(node().attempt("other","bob",()->true)).isTrue();
        for(int i=0;i<60;i++){
            String user="user"+i;
            assertThatThrownBy(()->node().attempt("site",user,()->{throw new IllegalArgumentException();})).isInstanceOf(IllegalArgumentException.class);
        }
        assertThatThrownBy(()->node().attempt("site","other",()->true)).isInstanceOf(ApiException.class);
        store().put("desktop","ticket", "value",60);
        assertThat(store().take("pending","ticket",String.class)).isNull();
        try(var pool=Executors.newFixedThreadPool(2)){
            Callable<String> read=()->store().take("desktop","ticket",String.class);
            var first=pool.submit(read); var second=pool.submit(read);
            assertThat(java.util.Arrays.asList(first.get(),second.get())).containsExactlyInAnyOrder("value",null);
        }
        try(var pool=Executors.newFixedThreadPool(2)){
            var left=pool.submit(()->store().claimBrowser("left",java.util.List.of("left","right")));
            var right=pool.submit(()->store().claimBrowser("right",java.util.List.of("right","left")));
            assertThat(java.util.List.of(left.get(),right.get())).containsExactlyInAnyOrder(true,false);
        }
        // A entered its callback before B existed. B finished validating first.
        assertThat(store().claimBrowser("fast",java.util.List.of("slow","fast"))).isTrue();
        assertThat(store().claimBrowser("slow",java.util.List.of("slow"))).isFalse();
        // The browser has cleared fast. An abandoned cookie must not poison a fresh flow.
        assertThat(store().claimBrowser("fresh",java.util.List.of("slow","fresh","slow"))).isTrue();
        assertThat(store().claimBrowser("slow",java.util.List.of("slow","fresh"))).isFalse();
        assertThat(store().claimBrowser("outside",java.util.List.of("outside"))).isTrue();
        store().put("pending","state","secret",-1);
        assertThat(store().take("pending","state",String.class)).isNull();
        db.update("DROP TABLE auth_attempts");
        assertThatThrownBy(()->node().attempt("site","other",()->true)).isInstanceOf(org.springframework.dao.DataAccessException.class);
    }
}
