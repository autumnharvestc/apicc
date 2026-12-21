package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.store.UserAccount;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.net.URI;
import java.util.*;
import java.util.regex.Pattern;

/** RFC 7643 / 7644 identity lifecycle subset. Provisioning is opt-in and requires a platform administrator. */
@RestController
@ConditionalOnProperty(name="apicc.scim.enabled",havingValue="true")
@RequestMapping(path="/api/v1/scim/v2/{source}",produces=ScimController.MEDIA)
class ScimController {
    static final String MEDIA="application/scim+json";
    private static final String CORE="urn:ietf:params:scim:schemas:core:2.0:";
    private static final String MSG="urn:ietf:params:scim:api:messages:2.0:";
    private static final Pattern FILTER=Pattern.compile("(?i)(externalId|userName|displayName|id)\\s+eq\\s+\"([^\"\\p{Cntrl}]{1,255})\"");
    private static final Pattern MEMBER=Pattern.compile("(?i)members\\[value\\s+eq\\s+\"([\\da-f-]{36})\"\\]");
    private final JdbcTemplate db;
    private final EnterpriseAccounts accounts;
    private final EnterpriseIdentity config;
    private final JsonNodeFactory json=JsonNodeFactory.instance;

    ScimController(JdbcTemplate db,EnterpriseAccounts accounts,EnterpriseIdentity config) {
        this.db=db; this.accounts=accounts; this.config=config;
    }

    private record Item(String id,String externalId,String name,String display,boolean active,boolean removed,long revision) {
        String etag(){return "W/\""+revision+"\"";}
    }
    private record Scope(String source,String issuer,String kind,URI origin) {
        boolean user(){return kind.equals("Users");}
        String type(){return user()?"User":"Group";}
        String location(String id){return origin+"/api/v1/scim/v2/"+source+"/"+kind+"/"+id;}
    }
    private Scope authorize(HttpServletRequest req,String source,String kind,boolean write) {
        var actor=(UserAccount)req.getAttribute(AuthFilter.ATTR_USER);
        if(req.getHeader("Authorization")==null || actor==null)throw error(403,"forbidden");
        if(write)accounts.directoryLock(actor);
        else accounts.requireAdmin(actor);
        var cfg=config.source(source).orElseThrow(()->error(404,"notFound"));
        return new Scope(source,cfg.issuer().toString(),kind,cfg.publicOrigin());
    }
    private static ApiException error(int status,String code) {
        return new ApiException(HttpStatus.valueOf(status),code,"Directory request refused");
    }
    @ExceptionHandler(ApiException.class)
    ResponseEntity<Object> denied(ApiException e) {
        var result=new LinkedHashMap<String,Object>();
        result.put("schemas",List.of(MSG+"Error"));
        result.put("status",Integer.toString(e.getStatus().value()));
        if(Set.of("invalidFilter","invalidPath","mutability","uniqueness","invalidValue","noTarget","invalidSyntax").contains(e.getCode()))
            result.put("scimType",e.getCode());
        result.put("detail",e.getCode());
        return ResponseEntity.status(e.getStatus()).contentType(MediaType.parseMediaType(MEDIA)).body(result);
    }
    @ExceptionHandler(DuplicateKeyException.class)
    ResponseEntity<Object> conflict() {return denied(error(409,"uniqueness"));}

    private List<Item> query(Scope s,String where,Object... args) {
        List<Object> values=new ArrayList<>(List.of(s.issuer(),s.kind()));
        values.addAll(List.of(args));
        return db.query("""
            SELECT id,external_id,canonical_name,display_name,active,removed,revision
            FROM scim_resources WHERE issuer=? AND kind=?
            """+where,(rs,i)->new Item(rs.getString(1),rs.getString(2),rs.getString(3),rs.getString(4),
                rs.getBoolean(5),rs.getBoolean(6),rs.getLong(7)),values.toArray());
    }
    private Item item(Scope s,String id) {
        return query(s," AND removed=false AND id=?",id).stream().findFirst().orElseThrow(()->error(404,"notFound"));
    }
    private Set<String> members(String group) {
        return new TreeSet<>(db.queryForList("SELECT user_id FROM scim_members WHERE group_id=?",String.class,group));
    }
    private ObjectNode view(Scope s,Item it) {
        var result=json.objectNode();
        result.putArray("schemas").add(CORE+s.type());
        result.put("id",it.id()).put("externalId",it.externalId()).put("displayName",it.display());
        result.putObject("meta").put("resourceType",s.type()).put("version",it.etag()).put("location",s.location(it.id()));
        if(s.user())result.put("userName",it.name()).put("active",it.active());
        else {
            var values=result.putArray("members");
            members(it.id()).forEach(id->values.addObject().put("value",id));
        }
        return result;
    }
    @GetMapping("/{kind:Users|Groups}/{id}")
    ResponseEntity<?> read(@PathVariable String source,@PathVariable String kind,@PathVariable String id,HttpServletRequest req) {
        var s=authorize(req,source,kind,false);
        var it=item(s,id);
        return ResponseEntity.ok().eTag(it.etag()).body(view(s,it));
    }
    @GetMapping("/{kind:Users|Groups}")
    ObjectNode list(@PathVariable String source,@PathVariable String kind,HttpServletRequest req,
                    @RequestParam(required=false)String filter,@RequestParam(defaultValue="1")int startIndex,
                    @RequestParam(defaultValue="100")int count) {
        var s=authorize(req,source,kind,false);
        String where=" AND removed=false";
        List<Object> args=new ArrayList<>();
        if(filter!=null) {
            var match=FILTER.matcher(filter.trim());
            if(!match.matches())throw error(400,"invalidFilter");
            where+=" AND "+switch(match.group(1).toLowerCase(Locale.ROOT)) {
                case "externalid" -> "external_id=?";
                case "displayname" -> "LOWER(display_name)=LOWER(?)";
                case "username" -> {if(!s.user())throw error(400,"invalidFilter");yield "LOWER(canonical_name)=LOWER(?)";}
                default -> "id=?";
            };
            args.add(match.group(2));
        }
        int start=Math.max(1,startIndex);
        var result=json.objectNode();
        result.putArray("schemas").add(MSG+"ListResponse");
        Object[] totalArgs=new Object[]{s.issuer(),s.kind()};
        if(filter!=null)totalArgs=new Object[]{s.issuer(),s.kind(),args.getFirst()};
        result.put("totalResults",db.queryForObject("SELECT COUNT(*) FROM scim_resources WHERE issuer=? AND kind=?"+where,Integer.class,totalArgs));
        args.add(Math.clamp(count,0,200));
        args.add(start-1);
        var page=query(s,where+" ORDER BY id LIMIT ? OFFSET ?",args.toArray());
        result.put("startIndex",start).put("itemsPerPage",page.size());
        var list=result.putArray("Resources");
        page.forEach(it->list.add(view(s,it)));
        return result;
    }

    private static String field(JsonNode json,String key,int max) {
        var value=json.path(key);
        if(!value.isTextual() || value.asText().isBlank() || value.asText().length()>max
                || value.asText().chars().anyMatch(Character::isISOControl))throw error(400,"invalidValue");
        return value.asText();
    }
    private static Set<String> values(JsonNode list) {
        if(!list.isArray() || list.size()>1000)throw error(400,"invalidValue");
        var ids=new TreeSet<String>();
        for(var entry:list)ids.add(field(entry,"value",36));
        return ids;
    }
    private ObjectNode patch(Scope scope,Item current,JsonNode input) {
        var doc=view(scope,current);
        var operations=input.path("Operations");
        if(!operations.isArray() || operations.isEmpty() || operations.size()>100)throw error(400,"invalidSyntax");
        for(var node:operations) {
            String op=field(node,"op",10).toLowerCase(Locale.ROOT);
            if(!Set.of("add","replace","remove").contains(op))throw error(400,"invalidSyntax");
            String path=node.path("path").asText("");
            var val=node.path("value");
            var match=MEMBER.matcher(path);
            if(!scope.user() && (path.equalsIgnoreCase("members") || match.matches())) {
                var ids=values(doc.path("members"));
                if(match.matches()) {
                    if(!op.equals("remove"))throw error(400,"invalidPath");
                    ids.remove(match.group(1));
                } else if(op.equals("remove")) {
                    if(val.isMissingNode())ids.clear();
                    else ids.removeAll(values(val));
                } else {
                    if(op.equals("replace"))ids.clear();
                    ids.addAll(values(val));
                }
                var array=doc.putArray("members");
                ids.forEach(id->array.addObject().put("value",id));
            } else if(op.equals("remove"))throw error(400,"mutability");
            else if(path.isEmpty() && val.isObject()) {
                if(!scope.user() && val.has("members") && op.equals("add")) {
                    var ids=values(doc.path("members"));
                    ids.addAll(values(val.path("members")));
                    var target=doc.putArray("members");
                    ids.forEach(id->target.addObject().put("value",id));
                }
                for(var entry:val.properties()) {
                    if(!scope.user() && "members".equals(entry.getKey()) && op.equals("add"))continue;
                    replace(scope,doc,entry.getKey(),entry.getValue());
                }
            } else replace(scope,doc,path,val);
        }
        return doc;
    }
    private static void replace(Scope s,ObjectNode doc,String raw,JsonNode value) {
        var fields=s.user()?List.of("userName","displayName","active"):List.of("displayName","members");
        String key=fields.stream().filter(raw::equalsIgnoreCase).findAny().orElseThrow(()->error(400,"invalidPath"));
        if(value.isMissingNode())throw error(400,"invalidValue");
        doc.set(key,value);
    }
    @Transactional
    @PostMapping("/{kind:Users|Groups}")
    public ResponseEntity<?> create(@PathVariable String source,@PathVariable String kind,
                                     @RequestBody ObjectNode input,HttpServletRequest req) {
        Scope scope=authorize(req,source,kind,true);
        var external=field(input,"externalId",255);
        var removed=query(scope," AND external_id=?",external).stream().findFirst().orElse(null);
        if(removed!=null && !removed.removed())throw error(409,"uniqueness");
        return persist(scope,removed,input,true,false,req);
    }
    @Transactional
    @RequestMapping(path="/{kind:Users|Groups}/{id}",method={RequestMethod.PUT,RequestMethod.PATCH,RequestMethod.DELETE})
    public ResponseEntity<?> update(@PathVariable String source,@PathVariable String kind,@PathVariable String id,
                                    @RequestBody(required=false)ObjectNode input,HttpServletRequest req) {
        Scope scope=authorize(req,source,kind,true);
        var current=item(scope,id);
        String condition=req.getHeader("If-Match");
        if(condition==null)throw error(428,"versionRequired");
        if(!current.etag().equals(condition))throw error(412,"versionMismatch");
        boolean deleted="DELETE".equals(req.getMethod());
        if(!deleted && input==null)throw error(400,"invalidSyntax");
        var doc=deleted?view(scope,current):"PATCH".equals(req.getMethod())?patch(scope,current,input):input;
        if(doc.has("externalId") && !current.externalId().equals(doc.path("externalId").asText()))throw error(400,"mutability");
        doc.put("externalId",current.externalId());
        return persist(scope,current,doc,false,deleted,req);
    }

    private ResponseEntity<?> persist(Scope scope,Item current,ObjectNode doc,boolean created,boolean deleted,HttpServletRequest req) {
        String id=current==null?UUID.randomUUID().toString():current.id();
        String name=field(doc,scope.user()?"userName":"displayName",255);
        String display=doc.has("displayName")?field(doc,"displayName",scope.user()?32:255):name;
        if(scope.user() && display.length()>32)throw error(400,"invalidValue");
        if(scope.user() && doc.has("active") && !doc.path("active").isBoolean())throw error(400,"invalidValue");
        boolean active=!deleted && (doc.has("active")?doc.get("active").asBoolean():created || current.active());
        var prior=scope.user()?Set.<String>of():members(id);
        var next=scope.user() || deleted || !doc.has("members")?Set.<String>of():values(doc.get("members"));
        var subject=field(doc,"externalId",255);
        Item result=current;
        if(current==null || deleted || current.removed() || !Objects.equals(current.name(),name) ||
                !Objects.equals(current.display(),display) || current.active()!=active || !prior.equals(next)) {
            long rev=current==null?1:Math.incrementExact(current.revision());
            if(current==null) {
                db.update("INSERT INTO scim_resources(id,issuer,kind,external_id,canonical_name,display_name,active,removed,revision) VALUES(?,?,?,?,?,?,?,?,?)",
                        id,scope.issuer(),scope.kind(),subject,name,display,active,false,rev);
            } else {
                db.update("UPDATE scim_resources SET canonical_name=?,display_name=?,active=?,removed=?,revision=? WHERE id=?",
                        deleted?null:name,display,active,deleted,rev,id);
            }
            result=new Item(id,subject,name,display,active,deleted,rev);
            UserAccount actor=(UserAccount)req.getAttribute(AuthFilter.ATTR_USER);
            if(scope.user()) {
                if(deleted) {
                    db.update("UPDATE scim_resources SET revision=revision+1 WHERE id IN (SELECT group_id FROM scim_members WHERE user_id=?)",id);
                    db.update("DELETE FROM scim_members WHERE user_id=?",id);
                }
                sync(actor,scope,result);
            } else {
                var users=new Scope(scope.source(),scope.issuer(),"Users",scope.origin());
                db.update("DELETE FROM scim_members WHERE group_id=?",id);
                for(String user:next) {
                    item(users,user);
                    db.update("INSERT INTO scim_members(group_id,user_id) VALUES(?,?)",id,user);
                }
                var affected=new TreeSet<>(prior);
                affected.addAll(next);
                for(String user:affected)sync(actor,users,item(users,user));
            }
        }
        if(deleted)return ResponseEntity.noContent().build();
        return ResponseEntity.status(created?201:200).location(URI.create(scope.location(id))).eTag(result.etag()).body(view(scope,result));
    }
    private void sync(UserAccount actor,Scope scope,Item user) {
        var groups=new HashSet<>(db.queryForList("""
            SELECT g.display_name FROM scim_resources g JOIN scim_members m ON g.id=m.group_id
            WHERE g.issuer=? AND g.kind='Groups' AND g.removed=false AND m.user_id=?
            """,String.class,scope.issuer(),user.id()));
        accounts.directoryUser(actor,scope.issuer(),user.externalId(),user.active(),groups,user.display());
    }
}
