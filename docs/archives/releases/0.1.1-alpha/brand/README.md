# ApiTern 图标定稿与分发许可

2026-12-29 · 开发与交付基线 dc66ca68，CI171 · [范围](requirements.md) · [验证](evidence.md)

## 选型与授权

![用户选定的 D 版](../../../../../apps/brand/icon-64.png)

用户在比较原 D 版、北极燕鸥与普通燕鸥的四份变体后，明确选用 **D 原版**。本次用它替代琥珀色桌面图标及两个 Web 页面的临时品牌标记。源文件为本轮模型生成的[透明 PNG](../../../../../apps/brand/ApiTern.png)，1254 × 1254，SHA-256 为 `7c081641d32ca95e8dc5491af1f01ce517248f5bcb96584905f1fdc0a366dd49`。保留青绿底、白鸟、薄荷色翼面与橙色喙，没有把后来生成的变体拼入原图。小尺寸优先看鸟形，眼点和喙色可能消失。

[本地转换器](../../../../../apps/desktop/scripts/gen-icon.mjs)只做透明度加权缩放和格式封装。执行 `node apps/desktop/scripts/gen-icon.mjs --check` 核对当前编码环境的输出。桌面工作台、Windows 目录版、管理台和分享页共用原稿。只读页通过自己的脚本绘制内置标识，维持现有 CSP 和三文件白名单。离线用户报告不新增图标、链接或脚本。显示名称改为 ApiTern，原包名、可执行文件名、协议、凭证存储和仓库地址保留。

[代码许可](../../../../../LICENSE)继续采用标准 MIT。图形单独排除，适用[声明](../../../../../NOTICE)和[图标说明](../../../../../apps/brand/README.md)。本次边界不追溯旧版本，不限制第三方业务图标。落款是项目代码的署名，不能证明图形由该主体独立创作或已取得排他权。

## 商标检索进度

截至本次核查，早先的工作只覆盖名称在网页、GitHub 仓库和 npm 的初筛。本次补查 ApiTern、Api Tern、燕鸥与软件关键词及公开图形线索。没有从上述名称结果中确认同名 API 平台。没有向外部图片检索服务上传未公开图稿。**当前没有来自国家商标库的图形近似结果清单，不具备出具无冲突结论的证据。**

**待复核线索**　[App Store 的 Tern for Travelers](https://apps.apple.com/us/app/tern-for-travelers/id6476008962) 同样出现 Tern、蓝绿色底和白色飞鸟。实看图标为俯冲线描鸟，本图为侧飞实心鸟，翼尾、眼点和喙均有区别。该应用面向旅行领域。美国申请号 [98430248](https://tsdr.uspto.gov/#caseNumber=98430248&caseSearchType=US_APPLICATION&caseType=DEFAULT&searchType=statusSearch) 为[公开索引线索](https://trademarks.justia.com/984/30/tern-98430248.html)，不能据此推断该应用图标已经注册、在中国有效或与本项目冲突。对照图只在本机查看。

1. 中国大陆首看第 9 类下载软件及相似商品。实际提供软件服务时，再核对第 42 类等相关服务。以后续实际地域、商品服务和类似群为准。参考 [WIPO 第 9 类](https://nclpub.wipo.int/enfr/pdf-download.pdf?classNumber=9&dateInForce=20260101&lang=enfr&tab=&viewMode=flat)和[第 42 类](https://nclpub.wipo.int/enfr/pdf-download.pdf?classNumber=42&dateInForce=20260101&lang=enfr&tab=&viewMode=flat)。
2. 使用[国家知识产权局说明的图形要素检索](https://www.cnipa.gov.cn/jact/front/mailpubdetail.do?sysid=13&transactId=54689)，分开查飞鸟、燕科或海鸟、侧飞剪影、叉尾、圆角方底及组合。再查文字及读音近似。核对整体构图和具体商品，不能仅以颜色不同排除。境外用 [WIPO 图像相似度](https://www.wipo.int/en/web/global-brand-database)及目标国家数据库补查，上传图样须先获得授权。
3. 保存查询时间、类别、申请号、在先日、法律状态、权利人、指定商品及逐图比对理由。公开推广前仍要复核高相似结果。普通搜索结果无法排除在先权利、检索滞后或用户混淆。参见[现行商标法](https://www.cnipa.gov.cn/art/2019/7/30/art_95_28179.html)第 57 条和[2027 年起施行的修订法](https://www.cnipa.gov.cn/art/2026/6/26/art_95_206942.html)。

## 创作记录与美术作品登记

图稿来自 AI 辅助生成，项目方决定产品名和最终选型。工程记录能说明使用了哪一份文件及其转换过程。不能把选稿或缩放写成人工独立绘制。是否具备可保护的独创性及人的创作投入，须按实际证据判断。[最高人民法院知识产权法庭的相关说明](https://ipc.court.gov.cn/zh-cn/news/view-6039.html)

- 私下保留实际生成时间、原始文件、提示和各轮调整、可核对的人工选择与修改、工具及当时适用的账户条款。补充真实作者与拟主张权利主体、平台账户和项目署名的关系。有合作、职务或委托创作时按实保存合同和授权链。个人身份、合同及私有会话不随仓库公开。
- 首次公开后留存版本、日期、页面及文件摘要。记录无法确认的项目，不倒签或虚构过程。若希望加强保护，可在此基础上由设计者进行有独创性的再设计并保留分层源文件，单纯描摹不能保证取得权利。
- 美术作品登记是就符合条件的图形向著作权登记机构自愿申请作品登记。按当地要求提交登记表、作品样本、身份证明、权属材料和创作说明，核查后可取得登记证，用于初步举证。登记不会产生原先不存在的独创性或商标专用权，也不证明没有侵犯在先权利。当前先保留材料，图形权属不明时不建议仓促申报。参见[著作权法](https://ipc.court.gov.cn/zh-cn/news/view-6244.html)第 2、3、11、12、18、19 条和[作品自愿登记试行办法](https://www.ncac.gov.cn/xxfb/flfg/bmgz/202410/t20241015_869484.html)第 1 至 9、15 条。
