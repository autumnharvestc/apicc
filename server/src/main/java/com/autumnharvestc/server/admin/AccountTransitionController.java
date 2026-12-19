package com.autumnharvestc.server.admin;

import com.autumnharvestc.server.access.AccessRequests;
import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.core.EntityIds;
import com.autumnharvestc.server.store.UserAccount;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import java.util.*;

@RestController
@RequestMapping("/api/v1")
public class AccountTransitionController {
    private final AccountTransitionService service;
    AccountTransitionController(AccountTransitionService service){this.service=service;}

    @GetMapping("/admin/users/{id}/transition")
    public AccountTransitionService.Preview preview(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount user,@PathVariable String id) {
        return service.preview(user,EntityIds.parse(id));
    }
    @PostMapping("/admin/users/{id}/depart")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void depart(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount user,@PathVariable String id,@RequestBody JsonNode body) {
        service.depart(user,EntityIds.parse(id),AccessRequests.accountState(body));
    }
    @PostMapping("/governance/requests")
    public Map<String,String> request(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount user,
                                      @Valid @RequestBody AccountTransitionService.Input input) {
        return Map.of("id",service.request(user,input));
    }
    @GetMapping("/governance/requests")
    public List<AccountTransitionService.Notice> inbox(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount user) {
        return service.inbox(user);
    }
    public record Decision(@NotNull Boolean approve) {}
    @PostMapping("/governance/requests/{id}/decision")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void decide(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount user,@PathVariable String id,@Valid @RequestBody Decision decision) {
        service.decide(user,EntityIds.parse(id),decision.approve());
    }
}
