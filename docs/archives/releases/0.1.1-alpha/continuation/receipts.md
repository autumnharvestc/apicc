# 业务收件顺序对账

2026-12-27，基线 `5ca09483`。[返回实机补验](verification.md)。以下是本次七个有业务请求的独立会话的模拟目标回执摘录。逐场从 1 重新编号，不能跨场用订单号关联。按接收端记录顺序列出，不能据相邻行推断并发、耗时或锁行为。时间为 UTC，仅在线接收端提供。路径、订单号、字段和示例均为合成值。隐藏连接端口、请求头原文、正文及私有日志。

计数含中止和预期失败。只计业务目标收件，不包括登录、读写定义、调度、读取收件日志或模拟模型返回。每场读取累积数组，逐次核对前缀，最后一份完整数组计一次。

## A　132 条

| 场次序号 | 位置 | 方法与路径 | 收件结果 | 参数或对照标记 | 时间 |
| --- | --- | --- | --- | --- | --- |
| A1 | 本地 | POST /orders | 201 | — | — |
| A2 | 本地 | GET /orders/ORD-1001 | 200 | — | — |
| A3 | 本地 | GET /health | 200 | — | — |
| A4 | 本地 | GET /health | 200 | — | — |
| A5 | 本地 | GET /health | 200 | — | — |
| A6 | 本地 | GET /health | 200 | — | — |
| A7 | 本地 | GET /health | 200 | — | — |
| A8 | 本地 | POST /echo/lab-graphql/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=143 · qty=missing · operation=Search | — |
| A9 | 本地 | POST /echo/lab-text/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=2 · text=ab | — |
| A10 | 本地 | POST /echo/lab-text/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=6 · text=abcdef | — |
| A11 | 本地 | POST /echo/lab-json/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=0 | — |
| A12 | 本地 | POST /echo/lab-none/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=0 | — |
| A13 | 本地 | POST /echo/lab-multipart/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=425 · amount=7 · file=sample | — |
| A14 | 本地 | POST /echo/lab-urlencoded/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=44 · amount=001 | — |
| A15 | 本地 | POST /echo/lab-urlencoded/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=41 · amount=empty | — |
| A16 | 本地 | POST /echo/lab-urlencoded/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=33 · amount=missing | — |
| A17 | 本地 | POST /echo/lab-json/5 | 200 | pageSize=6 · X-QA-Header=2 · bytes=37 · qty=3 | — |
| A18 | 本地 | POST /echo/lab-json/3 | 200 | pageSize=empty · X-QA-Header=2 · bytes=37 · qty=3 | — |
| A19 | 本地 | POST /echo/lab-json/3 | 200 | pageSize=missing · X-QA-Header=2 · bytes=37 · qty=3 | — |
| A20 | 本地 | GET /health | 200 | — | — |
| A21 | 本地 | POST /echo/CASE-ONLY | 200 | — | — |
| A22 | 本地 | POST /echo/CASE-ONLY | 200 | — | — |
| A23 | 本地 | POST /echo/lab-json/5 | 200 | pageSize=6 · X-QA-Header=2 · bytes=37 · qty=3 | — |
| A24 | 本地 | POST /echo/lab-json/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=37 · qty=3 | — |
| A25 | 本地 | POST /orders | 201 | — | — |
| A26 | 本地 | GET /orders/ORD-1002 | 200 | — | — |
| A27 | 本地 | POST /orders | 201 | — | — |
| A28 | 本地 | GET /orders/ORD-1003 | 200 | — | — |
| A29 | 本地 | POST /orders | 201 | — | — |
| A30 | 本地 | GET /orders/ORD-1004 | 200 | — | — |
| A31 | 本地 | POST /orders | 201 | — | — |
| A32 | 本地 | GET /orders/ORD-1005 | 200 | — | — |
| A33 | 本地 | POST /orders | 201 | — | — |
| A34 | 本地 | GET /orders/ORD-1006 | 200 | — | — |
| A35 | 本地 | POST /echo/alpha | 200 | — | — |
| A36 | 本地 | GET /health | 200 | — | — |
| A37 | 本地 | POST /echo/alpha | 200 | — | — |
| A38 | 本地 | GET /health | 200 | — | — |
| A39 | 本地 | POST /echo/alpha | 200 | — | — |
| A40 | 本地 | POST /orders | 201 | — | — |
| A41 | 本地 | GET /orders/ORD-1007 | 200 | — | — |
| A42 | 本地 | GET /health | 200 | — | — |
| A43 | 本地 | POST /echo/alpha | 200 | — | — |
| A44 | 本地 | POST /echo/alpha | 200 | — | — |
| A45 | 本地 | POST /echo/alpha | 200 | — | — |
| A46 | 本地 | POST /orders | 201 | — | — |
| A47 | 本地 | GET /orders/ORD-1008 | 200 | — | — |
| A48 | 本地 | POST /echo/alpha | 200 | — | — |
| A49 | 本地 | POST /echo/alpha | 200 | — | — |
| A50 | 本地 | POST /echo/alpha | 200 | — | — |
| A51 | 本地 | POST /echo/alpha | 200 | — | — |
| A52 | 本地 | POST /orders | 201 | — | — |
| A53 | 本地 | GET /orders/ORD-1009 | 200 | — | — |
| A54 | 本地 | POST /echo/alpha | 200 | — | — |
| A55 | 本地 | POST /echo/alpha | 200 | — | — |
| A56 | 本地 | POST /echo/alpha | 200 | — | — |
| A57 | 本地 | POST /echo/alpha | 200 | — | — |
| A58 | 本地 | POST /echo/alpha | 200 | — | — |
| A59 | 本地 | POST /echo/alpha | 200 | — | — |
| A60 | 本地 | POST /orders | 201 | — | — |
| A61 | 本地 | GET /orders/ORD-1010 | 200 | — | — |
| A62 | 本地 | POST /echo/alpha | 200 | — | — |
| A63 | 本地 | POST /echo/alpha | 200 | — | — |
| A64 | 本地 | POST /echo/alpha | 200 | — | — |
| A65 | 本地 | POST /refund-demo | 200 | — | — |
| A66 | 本地 | POST /echo/alpha | 200 | — | — |
| A67 | 本地 | POST /echo/alpha | 200 | — | — |
| A68 | 本地 | POST /echo/alpha | 200 | — | — |
| A69 | 本地 | POST /refund-demo | 200 | — | — |
| A70 | 本地 | POST /echo/alpha | 200 | — | — |
| A71 | 本地 | POST /orders | 201 | — | — |
| A72 | 本地 | GET /orders/ORD-1011 | 200 | — | — |
| A73 | 本地 | POST /echo/alpha | 200 | — | — |
| A74 | 本地 | POST /echo/alpha | 200 | — | — |
| A75 | 本地 | POST /echo/alpha | 200 | — | — |
| A76 | 本地 | POST /echo/alpha | 200 | — | — |
| A77 | 本地 | POST /echo/alpha | 200 | — | — |
| A78 | 本地 | POST /echo/alpha | 200 | — | — |
| A79 | 本地 | POST /echo/alpha | 200 | — | — |
| A80 | 本地 | POST /echo/alpha | 200 | — | — |
| A81 | 本地 | POST /orders | 201 | — | — |
| A82 | 本地 | GET /orders/ORD-1012 | 200 | — | — |
| A83 | 本地 | POST /echo/alpha | 200 | — | — |
| A84 | 本地 | POST /echo/alpha | 200 | — | — |
| A85 | 本地 | POST /echo/alpha | 200 | — | — |
| A86 | 本地 | POST /echo/alpha | 200 | — | — |
| A87 | 本地 | POST /echo/alpha | 200 | — | — |
| A88 | 本地 | POST /echo/alpha | 200 | — | — |
| A89 | 本地 | POST /echo/alpha | 200 | — | — |
| A90 | 本地 | POST /echo/alpha | 200 | — | — |
| A91 | 本地 | POST /orders | 201 | — | — |
| A92 | 本地 | GET /orders/ORD-1013 | 200 | — | — |
| A93 | 本地 | POST /echo/alpha | 200 | — | — |
| A94 | 本地 | POST /echo/alpha | 200 | — | — |
| A95 | 本地 | POST /echo/alpha | 200 | — | — |
| A96 | 本地 | POST /echo/alpha | 200 | — | — |
| A97 | 本地 | POST /echo/alpha | 200 | — | — |
| A98 | 本地 | POST /echo/alpha | 200 | — | — |
| A99 | 本地 | POST /echo/alpha | 200 | — | — |
| A100 | 本地 | POST /echo/alpha | 200 | — | — |
| A101 | 本地 | POST /orders | 201 | — | — |
| A102 | 本地 | GET /orders/ORD-1014 | 200 | — | — |
| A103 | 本地 | POST /echo/alpha | 200 | — | — |
| A104 | 本地 | POST /echo/alpha | 200 | — | — |
| A105 | 本地 | POST /echo/alpha | 200 | — | — |
| A106 | 本地 | GET /health | 200 | — | — |
| A107 | 本地 | POST /orders | 201 | — | — |
| A108 | 本地 | GET /orders/ORD-1015 | 200 | — | — |
| A109 | 本地 | GET /health | 200 | — | — |
| A110 | 本地 | GET /health | 200 | — | — |
| A111 | 本地 | POST /orders | 201 | — | — |
| A112 | 本地 | GET /orders/ORD-1016 | 200 | — | — |
| A113 | 本地 | GET /health | 200 | — | — |
| A114 | 本地 | POST /orders | 201 | — | — |
| A115 | 本地 | PUT /orders/ORD-1017 | 200 | — | — |
| A116 | 本地 | DELETE /orders/ORD-1017 | 200 | — | — |
| A117 | 本地 | POST /orders | 201 | — | — |
| A118 | 本地 | POST /orders | 201 | — | — |
| A119 | 本地 | POST /orders | 201 | — | — |
| A120 | 本地 | PUT /orders/ORD-1018 | 200 | — | — |
| A121 | 本地 | PUT /orders/ORD-1019 | 200 | — | — |
| A122 | 本地 | PUT /orders/ORD-1020 | 200 | — | — |
| A123 | 本地 | PUT /orders/ORD-1018 | 200 | — | — |
| A124 | 本地 | PUT /orders/ORD-1019 | 200 | — | — |
| A125 | 本地 | PUT /orders/ORD-1020 | 200 | — | — |
| A126 | 本地 | PUT /orders/ORD-1018 | 200 | — | — |
| A127 | 本地 | PUT /orders/ORD-1019 | 200 | — | — |
| A128 | 本地 | PUT /orders/ORD-1020 | 200 | — | — |
| A129 | 本地 | PUT /orders/ORD-1018 | 200 | — | — |
| A130 | 本地 | DELETE /orders/ORD-1019 | 200 | — | — |
| A131 | 本地 | DELETE /orders/ORD-1020 | 200 | — | — |
| A132 | 本地 | DELETE /orders/ORD-1018 | 200 | — | — |

## B　7 条

| 场次序号 | 位置 | 方法与路径 | 收件结果 | 参数或对照标记 | 时间 |
| --- | --- | --- | --- | --- | --- |
| B1 | 本地 | GET /items/alpha | 200 | — | — |
| B2 | 本地 | GET /items/beta | 200 | — | — |
| B3 | 本地 | GET /items/beta | 200 | — | — |
| B4 | 本地 | GET /items/alpha | 200 | — | — |
| B5 | 本地 | GET /health | 200 | — | — |
| B6 | 本地 | GET /health | 200 | — | — |
| B7 | 本地 | GET /health | 200 | — | — |

## C　5 条

| 场次序号 | 位置 | 方法与路径 | 收件结果 | 参数或对照标记 | 时间 |
| --- | --- | --- | --- | --- | --- |
| C1 | 本地 | POST /echo/lab-urlencoded/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=42 · amount=3 | — |
| C2 | 本地 | POST /echo/lab-urlencoded/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=42 · amount=4 | — |
| C3 | 本地 | POST /echo/lab-urlencoded/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=42 · amount=5 | — |
| C4 | 本地 | GET /health | 200 | — | — |
| C5 | 本地 | POST /echo/lab-urlencoded/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=42 · amount=5 | — |

## D　21 条

| 场次序号 | 位置 | 方法与路径 | 收件结果 | 参数或对照标记 | 时间 |
| --- | --- | --- | --- | --- | --- |
| D1 | 本地 | POST /echo/lab-binary/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=3 | — |
| D2 | 本地 | POST /echo/lab-binary/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=4 | — |
| D3 | 本地 | POST /echo/lab-binary/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=6 | — |
| D4 | 本地 | GET /items/beta | 200 | — | — |
| D5 | 本地 | GET /items/alpha | 200 | — | — |
| D6 | 本地 | GET /items/beta | 200 | — | — |
| D7 | 本地 | GET /items/alpha | 200 | — | — |
| D8 | 本地 | GET /items/beta | 200 | — | — |
| D9 | 本地 | GET /items/beta | 200 | — | — |
| D10 | 本地 | GET /items/beta | 200 | — | — |
| D11 | 本地 | GET /health | 200 | — | — |
| D12 | 本地 | POST /echo/lab-json/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=37 · qty=3 | — |
| D13 | 本地 | POST /echo/lab-json/3 | 200 | pageSize=5 · X-QA-Header=2 · bytes=37 · qty=3 | — |
| D14 | 本地 | POST /echo/lab-json/4 | 200 | pageSize=4 · X-QA-Header=4 · bytes=55 · qty=4 | — |
| D15 | 本地 | POST /echo/lab-json/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=37 · qty=3 | — |
| D16 | 本地 | POST /echo/lab-json/3 | 200 | pageSize=5 · X-QA-Header=2 · bytes=37 · qty=3 | — |
| D17 | 本地 | POST /echo/lab-json/3 | 200 | pageSize=4 · X-QA-Header=2 · bytes=37 · qty=3 | — |
| D18 | 本地 | POST /echo/lab-json/3 | 200 | pageSize=3 · X-QA-Header=3 · bytes=55 · qty=3 | — |
| D19 | 本地 | POST /echo/lab-json/1 | 200 | pageSize=1 · X-QA-Header=1 · bytes=55 · qty=1 | — |
| D20 | 本地 | GET /health | 200 | — | — |
| D21 | 本地 | GET /health | 200 | — | — |

## E　7 条

| 场次序号 | 位置 | 方法与路径 | 收件结果 | 参数或对照标记 | 时间 |
| --- | --- | --- | --- | --- | --- |
| E1 | 本地 | GET /slow | cancelled | — | — |
| E2 | 本地 | GET /fail | 503 | — | — |
| E3 | 本地 | GET /slow | cancelled | — | — |
| E4 | 本地 | GET /items/alpha | 200 | — | — |
| E5 | 本地 | GET /items/beta | 200 | — | — |
| E6 | 本地 | POST /echo/alpha | 200 | — | — |
| E7 | 本地 | POST /echo/alpha | 200 | — | — |

## O　26 条

| 场次序号 | 位置 | 方法与路径 | 收件结果 | 参数或对照标记 | 时间 |
| --- | --- | --- | --- | --- | --- |
| O1 | 桌面本机 | POST /echo/lab-urlencoded/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=42 · amount=5 | 06:21:51.582Z |
| O2 | 桌面本机 | POST /echo/lab-urlencoded/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=42 · amount=3 | 06:22:39.311Z |
| O3 | 桌面本机 | POST /echo/lab-urlencoded/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=42 · amount=4 | 06:22:42.553Z |
| O4 | 桌面本机 | POST /echo/lab-urlencoded/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=42 · amount=5 | 06:23:16.206Z |
| O5 | Linux 代理 | POST /echo/lab-urlencoded/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=42 · amount=3 | 06:23:37.630Z |
| O6 | Linux 代理 | POST /echo/lab-urlencoded/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=42 · amount=4 | 06:23:45.313Z |
| O7 | Linux 代理 | POST /echo/lab-urlencoded/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=42 · amount=5 | 06:24:03.044Z |
| O8 | Linux 代理 | POST /echo/lab-graphql/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=143 · qty=missing · operation=Search | 06:24:21.169Z |
| O9 | Linux 代理 | POST /orders | 201 | ORD-1001 | 06:24:38.189Z |
| O10 | Linux 代理 | GET /orders/ORD-1001 | 200 | ORD-1001 | 06:24:38.254Z |
| O11 | 桌面本机 | POST /orders | 201 | ORD-1002 | 06:25:58.959Z |
| O12 | 桌面本机 | GET /orders/ORD-1002 | 200 | ORD-1002 | 06:25:58.977Z |
| O13 | 桌面本机 | GET /items/alpha | 200 | — | 06:27:03.235Z |
| O14 | 桌面本机 | GET /items/beta | 200 | — | 06:27:03.245Z |
| O15 | Linux 代理 | GET /health | 200 | — | 06:34:05.520Z |
| O16 | Linux 代理 | GET /health | 200 | — | 06:36:41.642Z |
| O17 | Linux 代理 | POST /orders | 201 | ORD-1003 | 06:37:43.966Z |
| O18 | Linux 代理 | GET /orders/ORD-1003 | 200 | ORD-1003 | 06:37:43.984Z |
| O19 | Linux 代理 | POST /orders | 201 | ORD-1004 | 06:37:43.994Z |
| O20 | Linux 代理 | GET /orders/ORD-1004 | 200 | ORD-1004 | 06:37:43.999Z |
| O21 | 桌面本机 | POST /orders | 201 | ORD-1005 | 06:38:41.323Z |
| O22 | 桌面本机 | GET /orders/ORD-1005 | 200 | ORD-1005 | 06:38:41.332Z |
| O23 | 桌面本机 | POST /orders | 201 | ORD-1006 | 06:38:41.337Z |
| O24 | 桌面本机 | GET /orders/ORD-1006 | 200 | ORD-1006 | 06:38:41.341Z |
| O25 | 桌面本机 | GET /slow | cancelled | — | 06:39:59.898Z |
| O26 | 桌面本机 | POST /echo/lab-graphql/3 | 200 | pageSize=2 · X-QA-Header=2 · bytes=143 · qty=missing · operation=Search | 06:41:07.367Z |

## J　16 条

以下按时间顺序增加重启后调试历史中的短标识。J5、J6、J8 的历史名称均为自由请求，载荷内容另见[核对记录](verification.md)。

| 场次序号 | 位置 | 方法与路径 | 收件结果 | 参数或对照标记 | 历史标识 |
| --- | --- | --- | --- | --- | --- |
| J1 | 本地 | POST /echo/alpha | 200 | X-Fixture=module-169、source=first | b801a24b |
| J2 | 本地 | POST /echo/alpha | 200 | X-Fixture=folder-169、source=second | 898a1284 |
| J3 | 本地 | POST /echo/alpha | 200 | X-Fixture=api-169、source=second | 8f8321b1 |
| J4 | 本地 | POST /echo/alpha | 200 | X-Fixture=folder-169、source=second | a2f3cba7 |
| J5 | 本地 | POST /echo/alpha | 200 | mark=saved | 7baf7866 |
| J6 | 本地 | POST /echo/alpha | 200 | mark=draft | e4fce805 |
| J7 | 本地 | POST /echo/alpha | 200 | X-Fixture=folder-169、source=second、mark=saved | 04726170 |
| J8 | 本地 | POST /echo/alpha | 200 | mark=saved | 9a441b26 |
| J9 | 本地 | POST /echo/alpha | 200 | X-Fixture=folder-169、source=second、mark=saved | 749e345c |
| J10 | 本地 | POST /echo/alpha | 200 | X-Fixture=module-169、source=first、mark=saved | 62f28714 |
| J11 | 本地 | POST /echo/alpha | 200 | X-Fixture=api-169、source=first、mark=ui | 51de1ad7 |
| J12 | 本地 | POST /echo/CASE-ONLY | 200 | CASE-ONLY | 3c69335a |
| J13 | 本地 | POST /echo/CASE-ONLY | 200 | CASE-ONLY | 09ddb4bc |
| J14 | 本地 | GET /slow | 200 | — | d12b4d73 |
| J15 | 本地 | GET /slow | cancelled | — | e8317182 |
| J16 | 本地 | POST /echo/alpha | 200 | QA-query=OK、QA-cookie=OK、QA-body=OK | 10dd6366 |
