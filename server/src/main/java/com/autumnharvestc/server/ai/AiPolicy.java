package com.autumnharvestc.server.ai;

import com.autumnharvestc.server.core.ApiException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import org.springframework.http.HttpStatus;

/** Only deployment route IDs and member IDs can be approved. No arbitrary strings are persisted. */
final class AiPolicy {
    static final Set<String> PURPOSES = Set.of("case-suggestion","assertion-suggestion","report-analysis");
    static final Set<String> PROTOCOLS = Set.of("openai-chat-completions","openai-responses","anthropic-messages");
    record Intent(String purpose, boolean withBody, boolean history, String baseUrl, String model, String protocol) {
        static Intent parse(JsonNode node,ObjectMapper json) {
            Intent intent = strict(node,Intent.class,json);
            if (!PURPOSES.contains(intent.purpose) || !PROTOCOLS.contains(intent.protocol)
                    || intent.baseUrl.isBlank() || intent.baseUrl.length()>2048 || intent.model.isBlank()
                    || intent.model.length()>256 || intent.purpose.equals("report-analysis") && !intent.history)
                throw invalid();
            return intent;
        }
    }
    record Rule(String mode, List<String> targets, List<String> purposes, boolean allowBody, boolean allowEditors,
                boolean viewerAnalysis, boolean approvalRequired, List<String> approved,
                int monthlyCalls, int monthlyCents, int retentionDays) {
        boolean enabled() { return mode.equals("approved") || mode.equals("gateway"); }
        void validate(Rule parent,boolean project) {
            if (!Set.of("disabled","inherit","approved","gateway").contains(mode)
                    || !project && mode.equals("inherit") || monthlyCalls < 1 || monthlyCents < 0
                    || retentionDays < 1 || retentionDays > 365 || targets.size()>128 || approved.size()>1000
                    || !PURPOSES.containsAll(purposes) || !distinct(purposes) || !distinct(targets) || !distinct(approved)
                    || !approvalRequired && !approved.isEmpty()
                    || enabled() && (targets.isEmpty() || purposes.isEmpty())) throw invalid();
            if (!project || !enabled()) return;
            // The unconfigured workspace permits personal editing roles only.
            if (parent == null ? viewerAnalysis : !parent.enabled()
                    || parent.mode.equals("gateway") && !mode.equals("gateway")
                    || !parent.targets.containsAll(targets) || !parent.purposes.containsAll(purposes)
                    || !parent.allowBody && allowBody || !parent.viewerAnalysis && viewerAnalysis
                    || !parent.allowEditors && allowEditors
                    || parent.approvalRequired && (!approvalRequired || !parent.approved.containsAll(approved))
                    || monthlyCalls>parent.monthlyCalls || monthlyCents>parent.monthlyCents || retentionDays>parent.retentionDays)
                throw new ApiException(HttpStatus.BAD_REQUEST,"ai_ceiling","项目不能放宽工作区的 AI 外发限制");
        }
        private boolean distinct(List<String> list) {
            return list.stream().allMatch(Objects::nonNull) && new HashSet<>(list).size()==list.size();
        }
    }

    record Update(long expectedRevision, long parentRevision, Rule rule) {}
    record Document(Rule rule, Map<String,Long> approvals, Map<String,String> targets) {}
    record Scope(long revision, Document document) {
        Rule rule() { return document == null ? null : document.rule(); }
        boolean enforced() { return document!=null && !"inherit".equals(rule().mode()); }
    }
    enum Reason { DISABLED, MEMBER, APPROVAL, PURPOSE, BODY, TARGET, QUOTA, MULTIPLE }
    /** Safe for authenticated project members. Never include rule values, IDs or approval lists. */
    static final class Restriction extends ApiException {
        final String hint;
        Restriction(Reason workspace, Reason project) {
            this(workspace,project,workspace==Reason.QUOTA || project==Reason.QUOTA);
        }
        private Restriction(Reason workspace,Reason project,boolean quota) {
            super(quota ? HttpStatus.TOO_MANY_REQUESTS : HttpStatus.FORBIDDEN, quota ? "ai_quota" : "ai_denied",
                  quota ? "本月 AI 请求次数或费用已达上限" : "当前来源、用途或目标未经授权，请联系管理员");
            String source=workspace==null?"project":project==null?"workspace":"both";
            Reason reason=workspace==null?project:project==null || project==workspace?workspace:Reason.MULTIPLE;
            hint=source+"-"+Objects.requireNonNull(reason).name().toLowerCase(Locale.ROOT);
        }
    }
    static void checkRestrictions(Reason workspace, Reason project) {
        if(workspace!=null || project!=null) throw new Restriction(workspace,project);
    }
    record Policies(Scope workspace, Scope project) {
        List<Document> enforced() {
            return java.util.stream.Stream.of(workspace,project).map(Scope::document)
                    .filter(Objects::nonNull).filter(d->!d.rule().mode().equals("inherit")).toList();
        }
        int retention() { return enforced().stream().mapToInt(d->d.rule().retentionDays()).min().orElse(30); }
    }

    static <T> T strict(JsonNode value,Class<T> type,ObjectMapper json) {
        try {
            T record=json.readerFor(type).with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_NULL_CREATOR_PROPERTIES).readValue(value);
            if(record==null || !json.readTree(json.writeValueAsBytes(record)).equals(value)) throw invalid();
            return record;
        } catch (java.io.IOException|IllegalArgumentException e) { throw invalid(); }
    }
    static ApiException invalid() { return new ApiException(HttpStatus.BAD_REQUEST,"ai_invalid","请检查 AI 外发设置和已批准的成员、目标与用途"); }
    static ApiException denied() { return new ApiException(HttpStatus.FORBIDDEN,"ai_denied","当前来源、用途或目标未经授权，请联系管理员"); }
    static ApiException changed() { return new ApiException(HttpStatus.CONFLICT,"ai_changed","策略、会话或来源权限已变化，请刷新后重新预览"); }
}
