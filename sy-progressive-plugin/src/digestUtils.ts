import { IProtyle, Plugin } from "siyuan";
import { BlockNodeEnum, CONTENT_EDITABLE, DATA_NODE_ID, DATA_NODE_INDEX, DATA_TYPE, IN_BOOK_INDEX, MarkKey, PARAGRAPH_INDEX, PDIGEST_CTIME, PDIGEST_LAST_ID, PROG_ORIGIN_TEXT, RefIDKey, TEMP_CONTENT } from "../../sy-tomato-plugin/src/libs/gconst";
import { cleanDiv, get_siyuan_lnk_md, parseIAL, replaceAll, addCardSetDueTime, siyuan, getBlockOwnEditableText, cleanText } from "../../sy-tomato-plugin/src/libs/utils";
import { getBookID } from "../../sy-tomato-plugin/src/libs/progressive";
import { lastVerifyResult } from "../../sy-tomato-plugin/src/libs/user";
import { type RangeCoverItem } from "../../sy-tomato-plugin/src/libs/selection";
import { digestProgressiveBox } from "./DigestProgressiveBox";
import { invalidateDigestMarker, markDigests, refreshDigestTagBadgeFor } from "./digestMarker";
import { splitLines } from "./SplitSentence";
import { appendTailCard } from "./tailCardAppend";
import { isMultiLineElement, SingleTab } from "../../sy-tomato-plugin/src/libs/docUtils";
import { digestLanding, digestAddReadingpoint, digestGlobalSigle, windowOpenStyle } from "../../sy-tomato-plugin/src/libs/stores";
import { debugLog } from "../../sy-tomato-plugin/src/libs/logUtils";
import { withV2 } from "../../sy-tomato-plugin/src/libs/flashMode";
import { queryCardsByDoc, removeCards, THREE_SWITCHES_ON } from "../../sy-tomato-plugin/src/libs/flashApi";
import { syncCardMark } from "../../sy-tomato-plugin/src/libs/flashCardMark";
import { tomatoI18n } from "../../sy-tomato-plugin/src/tomatoI18n";
import { getDailyPath } from "./FlashBox";
import { readingPointBox } from "../../sy-tomato-plugin/src/ReadingPointBox";
import { progStorage } from "./ProgressiveStorage";
import { ReviewKey, PdigestReviewKey, markQuestion, nextIntervalDays } from "./reviewQueue";
import { notifyFleetChanged } from "./fleetNotify";
import { PIECE_IDX_KEY, buildPieceIdx, parsePieceIdx, piecePointFromMark, resolveDigestOrigin, validDigestMd, validDigestIdx } from "./originTrace";
import { parseBookIDFromCtime } from "./progData";
import { isDigestHostDoc } from "./progFloatState";
import { bookCommentsFromRows, type BookCommentItem, type BookCommentRow } from "./digestComments";
import { ownEditableChildrenHTML, stripBlockIAL } from "./splitInPlaceCore";
import { splitQuoteMd } from "./splitQuote";
import { sanitizeVolName } from "./splitCore";

// □12 摘抄标记零触碰统一（2026-08-30）：+ 链接（addPlusLnk）与写 style 背景（changeBG）
// 两个动正文路径退役，原文痕迹唯一机制=digestMarker span 渲染态（digestMarker.ts），
// 背景色并入 CSS div:has(> .prog-digest-mark)（index.scss，body 类总开关）。
// 存量正文里的 + 链接与 style 背景不清理（老政策：用户数据不动）。

export class DigestBuilder {
    protyle: IProtyle;
    element: HTMLElement;
    selected: HTMLElement[] = [];
    docID: string;
    docName: string;
    boxID: string;
    ids: string[];
    anchorID: string;
    plugin: Plugin;
    ctime: string;
    cardMode: string;
    bookID: string;
    allText: string;
    otab: SingleTab;
    attrs: AttrType;
    settings: TomatoSettings;
    /** □16：摘抄发起文档是片时的片序号（写片序号键用；null=非片发起） */
    piecePoint: number | null = null;
    /** v5：getBookID 结果是否为已注册的书——非书文本（含摘抄再摘抄）集中档同落摘抄总夹
     *  （liulfb □4 2026-09-21 统一：书/非书只是来源不同，摘抄层面统一资产） */
    inBook: boolean;
    /** writebook-next □4：落点去向级覆盖（"source"=书/源侧夹、"central"=摘抄总夹〔书/非书
     *  统一，liulfb □4〕）——
     *  浮条子排「挂书侧/归总夹」两钮逐次指定，不落盘不改 digestLanding 全局档（同
     *  cardMode 覆盖模式：intent 决定去向，saveCardMode 都不调）；undefined=跟全局档 */
    landingOverride?: "source" | "central";
    /** 智能默认（2026-10-12）：拖蓝 range 对 fine blocks 的整盖/部分盖分类（initDi 注入，
     *  事实源=selection.coverItemsUnderRange）。部分盖块走截句通道（getDigestMd covers
     *  参数——截选中文字按句切多块，行内样式保留+attrLine 带源块 custom-progref）；
     *  undefined/全整盖=块选/光标/整圈拖蓝，整块摘现行为不变 */
    covers?: RangeCoverItem[];
    /** 摘抄智能扩块时的标题取文块（缺省=selected 全部）：扩进来的下方内容不进标题——
     *  digestTitleTextOf 逐块拼装、标题取前 10 字，扩块后不钉首块标题会拖上正文 */
    titleEls?: Element[];
    /** 摘抄后设点的锚（缺省=末选中块）：智能扩块时钉回光标所在块（阅读点不漂到扩
     *  进来的末块——用户只把光标放在标题上，下面的内容未必读过） */
    readingAnchor?: { id: string; el: HTMLElement };

    /** 落点档求值唯一入口（□4 收口）：override 优先于全局设置——daily 档下显式点了
     *  落点变体钮也一样走指定侧（显式意志胜出），故三处读值点全走这里 */
    private landing(): string {
        return this.landingOverride ?? digestLanding.get();
    }

    /** □2 落点身份条件式（刘璐 v3.23.0 child 档无条件以当前文档为锚）：child
     *  只对「发起文档是摘抄」生效（再摘抄树状连续，liulfb □1 设计原意）；片/普通
     *  源文档发起退化为 source 档——片→落回原书 digest-（书夹链优先；身份解析见 init
     *  的 progref root 加固），普通文档→照旧 digest-源文档名。判据=isDigestHostDoc
     *  （宿主 wysiwyg 的 custom-pdigest-ctime，init 已读，与摘抄痕迹 gate 同通道）。
     *  needs0923-01 砍 sibling 档（UI 删除+loadStore 存量迁移 source）：此处对漏网
     *  存量值兜底退化 source，等价「档位从未存在」 */
    private landingForDispatch(): string {
        const landing = this.landing();
        if (landing === "sibling") return "source";
        if (landing === "child" && !isDigestHostDoc(this.ctime)) return "source";
        return landing;
    }

    async init() {
        // 标题取文（review #5）：渲染码块走 data-content 源码（画布 CSS 垃圾不进标题），
        // 其余块与 getBlocksOwnText 逐字节同款
        this.allText = digestTitleTextOf(this.titleEls ?? this.selected);
        this.ctime = this.element.getAttribute(PDIGEST_CTIME);

        const fallbackID = this.element.getAttribute(PDIGEST_LAST_ID);
        if (fallbackID) this.anchorID = fallbackID;

        const { bookID: markBookID } = await getBookID(this.docID);
        // 摘抄宿主发起（在摘抄里再摘抄）：归属只认宿主自己的 ctime。摘抄文档建档时也带
        // progmark（防删护栏形态，与片标记同形），getBookID 会把它当片标记解析出「书」；
        // 而换籍/转出历来只改 ctime，存量文档两者已经分叉——素材转出为摘抄后 progmark 仍指
        // 写作书，在它里面再摘一篇又成了那本书的素材（群反馈 650189 2026-12-10，fc390 实测）
        const hostBookID = isDigestHostDoc(this.ctime) ? parseBookIDFromCtime(this.ctime) : "";
        let refHit: { bookID: string; point: number } | null = null;
        let refRootBookID = "";
        if (!markBookID && !hostBookID) {
            // □29 属性窗口兜底：片文档 IAL custom-progmark 走 createDocWithMd 两步后补，
            // 巨书出片后实测 24s+ 仍读不到 → 此处解析空、旧逻辑 fallback 片 id 会让摘抄
            // ctime 挂错归属（清单查空）。片内容块的 custom-progref（书原文块 id，随
            // insert 事务内联落盘、无后补窗口）在 DOM 上直读可靠，用它扫本地分片索引
            // 反查归属书与片序号。书态原书块无 progref 不命中，行为不变；自由态同。
            // 光标态 selected 可能是嵌套块（列表项内段等），progref 只挂 wysiwyg 直接
            // 子级的复制块上——沿父链爬到直接子级再取（reasoning P2-1）
            const refOf = (el: HTMLElement): string | null => {
                let n: HTMLElement | null = el;
                while (n && n.parentElement && !n.parentElement.classList.contains("protyle-wysiwyg")) {
                    n = n.parentElement;
                }
                return n?.getAttribute?.(RefIDKey) ?? null;
            };
            const refID = (this.selected ?? []).map(refOf).find(v => !!v) ?? "";
            if (refID) {
                refHit = await progStorage.findPieceByBlockID(refID);
                if (!refHit) {
                    // □2 片身份加固（650189）：手动书索引恒空（期3）→ 反查恒 miss，mark 又
                    // 在读不到的窗口时旧链 self 兜底把片当新书——source 档在片下建 digest-
                    // 夹、再摘抄全落片私夹。progref 指向书原文块，其 root 文档即书本身
                    // （目录书=卷文档，docBookID 归书根），用它解析书身份优先于 self。
                    // 片序号此通道不可得（索引空）→ point=null，回原书链走 ref/parent
                    // 存活支路不受影响；warmVolOwner 幂等（出场链已建则直回）
                    await progStorage.warmVolOwner();
                    const rootRow = await siyuan.sqlOne(`select root_id from blocks where id='${refID}'`);
                    refRootBookID = progStorage.docBookID(rootRow?.root_id ?? "") ?? "";
                }
            }
        }
        // 归属判定链（mark → progref 反查/root 兜底 → □8 书态兜底 → 自指）收拢为纯函数，
        // 优先级语义与 inBook（含「书已删记录已清=转非书链路落总夹」）见 originTrace.resolveDigestOrigin
        const origin = resolveDigestOrigin({
            markBookID: hostBookID || markBookID || "",
            refHit,
            refRootBookID,
            docID: this.docID,
            isRegistered: (id) => progStorage.isRegisteredBook(id),
        });
        this.inBook = origin.inBook;
        this.bookID = origin.bookID;

        this.attrs = await siyuan.getBlockAttrs(this.bookID);
        // 获取当前文档的属性，用于继承优先级等设置
        const currentDocAttrs = await siyuan.getBlockAttrs(this.docID);
        this.cardMode = this.attrs["custom-book-single-card"] ?? digestGlobalSigle.get();
        // 优先继承当前文档的优先级（如果在分片/摘抄文档内）
        if (currentDocAttrs["custom-card-priority"]) {
            this.attrs["custom-card-priority"] = currentDocAttrs["custom-card-priority"];
        }
        // □16 片序号键：发起文档是片（IAL custom-progmark）时记下片序号，
        // digest 里 parent-id 锚的片删掉后按它重切同片（片=一次性餐具可领新的）；
        // mark 同在两步属性窗口内读不到（□29）→ 反查所得 origin.point 兜底。
        // 摘抄宿主发起：片序号取宿主自己记的出生片——宿主的 progmark 是建档毫秒不是片序号，
        // 此前照取会写出假片序键、徽章误标「片摘」；宿主没记=反查所得
        this.piecePoint = hostBookID
            ? (parsePieceIdx(currentDocAttrs[PIECE_IDX_KEY])?.point ?? origin.point)
            : (piecePointFromMark(currentDocAttrs[MarkKey]) ?? origin.point);
    }

    async saveCardMode() {
        const newAttrs = {} as AttrType;
        newAttrs["custom-book-single-card"] = this.cardMode;
        if (this.cardMode == "0") {
            siyuan.pushMsg(tomatoI18n.摘抄不加入闪卡);
        } else if (this.cardMode == "1") {
            siyuan.pushMsg(tomatoI18n.只有最新的一个摘抄加入闪卡);
        } else {
            siyuan.pushMsg(tomatoI18n.每个摘抄都加入闪卡);
        }
        await siyuan.setBlockAttrs(this.bookID, newAttrs);
    }

    /** 期1 □2 非日记档落点解析：书→digest 夹（源下档新建挂书下/集中档挂总夹下，已有夹 IAL 原位认回）；
     *  非书→源下档挂源文档下 digest-源文档名 夹/集中档同规则落摘抄总夹（liulfb □4 2026-09-21
     *  统一总夹：非书 digest-源文档名 与书并排，锚复用 digestdir 不因注册态换夹；老札记匣
     *  存量原地兼容读不迁移）。
     *  liulfb □1 child 档无夹概念：清卡域=发起文档子树（容器即 docID）。
     *  □2 条件式：child 只对摘抄文档发起生效（landingForDispatch 已退化片/普通
     *  文档到 source），片发起的清卡域跟着落点走=原书 digest- 夹子树。
     *  □8 摘抄宿主分叉（650189/刘璐 帖内追评收口）→ 0923regroup 推翻（两人 09-23 同向
     *  反馈：v3.24.0 落的「摘抄里再摘归自身 digest-」不是他们要的）：摘抄宿主发起改归
     *  出生原书（ctime bookID，书/非书源文档同构——非书源文档锚=liulfb □4 总夹同锚）
     *  的 digest-，不管几级摘、一本书的摘抄聚一处；已有夹 IAL 原位认回，v3.24.0 期间
     *  落在自身 digest- 的存量原地不动。出生原书已删时退回自身 free 夹兜底（资产不丢）。
     *  清卡域（cardMode=1）随夹走=原书维度「只留最新」与书摘抄语义一致（□8 曾防的
     *  「连坐」即该语义本身，随分叉推翻一并回归）。 */
    private async landingDirID(): Promise<string> {
        const landing = this.landingForDispatch();
        const source = landing === "source";
        if (landing === "child") return this.docID;
        // 归书锚：书/片发起=归属链 bookID（init 解析）；摘抄宿主发起=出生原书（ctime）
        const host = isDigestHostDoc(this.ctime);
        const homeBook = host ? parseBookIDFromCtime(this.ctime) : this.bookID;
        const home = host
            ? !!homeBook && await siyuan.checkBlockExist(homeBook)
            : this.inBook;
        if (home) {
            // □4 逐次 override：方向锚双夹（主力夹恰在该方向时 ensure 内复用，同位置不建双夹）
            if (this.landingOverride === "source") return progStorage.ensureDigestDirUnder(homeBook);
            if (this.landingOverride === "central") return progStorage.ensureDigestDirHub(homeBook);
            return progStorage.ensureDigestDir(homeBook, source);
        }
        return source ? progStorage.ensureFreeDigestDir(this.docID) : progStorage.ensureFreeDigestHubDir(this.docID);
    }

    private async setDigestCard(digestID: string) {
        if (this.landingForDispatch() === "daily") {
            addCardSetDueTime(digestID)
        } else {
            if (this.cardMode == "0") {
                return;
            } else if (this.cardMode == "1") {
                // v5：digest 夹位置无关（IAL 锚定），子树旧卡直接按夹 ID 取；
                // 非书文本没有书夹，按总夹内 digest-源文档名 夹子树清卡（liulfb □4）
                const dirID = await this.landingDirID();
                if (dirID) {
                    // 思源 3.9.0 新机制（v2-active）：按夹取全部卡（夹和子孙文档、带三开关——暂停的也清得掉），
                    // 非空才撤。按夹取卡的旧接口在新机制下对摘抄夹恒回 0 张（只取夹这一篇自己的块、不含子文档），
                    // 插件自己上一摘加的卡也一张撤不掉，「只留最新」实际成了「每摘必入卡」（对表实测）。
                    // 3.8 及更早照原来两行原样走。两条路都回「被清卡的摘抄文档号」给下面的胶囊刷新用。
                    // 新路抛错不退回老路，也不挡后面给新摘抄入卡（摘抄文档已经建好、打开了；老路这一步从来不会
                    // 中断入卡）——记一笔日志接着走（03 修订 0-1）
                    const cards = await withV2(
                        async () => {
                            try {
                                const cs = await queryCardsByDoc(dirID, { children: true, ...THREE_SWITCHES_ON });
                                if (cs.length) {
                                    await removeCards(cs.map(c => c.cardID));
                                    // 撤成才同步页面标记（撤卡抛错时卡没撤、标记也不动）。新接口撤卡不往前端推任何东西
                                    // （kernel/api/flashcard.go:440-450 → kernel/model/flashcard_v2.go:1089-1101），官方前端也只在
                                    // 制卡那条路同步标记（app/src/card/makeCard.ts:60-75）：不补的话，开着的旧摘抄上
                                    // data-flashcard-source="true"、内核金条和官方角标会留到文档重渲染（升级前撤卡走事务，内核
                                    // 当场推属性更新，金条立刻没）。老接口封装出口（siyuanApi.ts 的 removeRiffCards）、适配层
                                    // unmakeByBlocks 撤成功都清，这里跟它们对齐。传的是被撤那几张卡的块号（篇内的段落卡也算）
                                    syncCardMark(cs.map(c => c.blockID), false);
                                }
                                // 只回文档卡（摘抄文档自己是不是卡，才是胶囊要看的事；篇内的段落卡撤了不影响它）
                                return cs.filter(c => c.blockID === c.rootID).map(c => ({ id: c.blockID }));
                            } catch (e) {
                                debugLog("prog.digest", `「只留最新」清旧卡没做成 dir=${dirID}: ${e}`, "progressive");
                                return [];
                            }
                        },
                        async () => {
                            const cards = await siyuan.getTreeRiffCardsAll(dirID);
                            await siyuan.removeRiffCards(cards.map(card => card.id));
                            return cards;
                        },
                    );
                    // 清卡即时反映：被清卡的旧摘抄若开着，胶囊同步退「留档」（review P2-2）
                    cards.forEach(card => refreshDigestTagBadgeFor(card.id));
                }
            }
            addCardSetDueTime(digestID)
        }
    }

    private async newDigestDoc(idx: string, md: string, question = false, whole = false, forRecite = false) {
        const attr = {} as AttrType;
        const ct = new Date().getTime();
        attr["custom-pdigest-index"] = `${this.bookID}#${idx.padStart(10, "0")}`;
        attr["custom-pdigest-parent-id"] = this.docID;
        attr["custom-pdigest-last-id"] = this.anchorID;
        attr["custom-pdigest-ctime"] = `${this.bookID}#${ct}`;
        // □16：片发起的摘抄顺手写片序号键（parent-id 锚片 ID，片删后悬空；序号才可再生）
        if (this.piecePoint != null) attr[PIECE_IDX_KEY] = buildPieceIdx(this.bookID, this.piecePoint);
        attr["custom-card-priority"] = this.attrs["custom-card-priority"] ?? "60";
        attr["custom-off-tomatobacklink"] = "1";
        attr["custom-progmark"] = `${TEMP_CONTENT}#${this.bookID},${ct}`;
        // □2 review P1-2：仿写副本机读标记——retrofit 补插链据此跳过（只防建时不够，
        // 练习中断重开是高频动作，练习现场不该冒出收束卡）
        if (forRecite) attr["custom-prog-for-recite"] = "1";
        // 期1 □2 落点三档：daily=daily card 月目录（原 digest2dailycard；落发起文档所在笔记本，
        // 不看制卡侧 flashcardNotebook）；source=书下/源文档下（老版回归）；
        // central=书/非书统一→摘抄总夹/digest-来源名（liulfb □4；夹均按 IAL 锚定，位置无关）
        // liulfb □1（2026-09-21）child 档：以发起文档 hpath 为锚直算 dirPath，无夹无
        // ensure 链——child=挂发起文档下（知识树）。再摘抄场景发起=摘抄文档，即多次摘抄
        // 树状连续。needs0923-01 sibling 档已砍（存量迁移 source，landingForDispatch 兜底）
        // □2 条件式：片/普通源文档发起时 child 已被 landingForDispatch 退化为 source
        //（片摘落回原书 digest- 书夹链，不再以片 hpath 为锚/挂片下）
        let boxID = this.boxID;
        let dirPath: string;
        const dispatch = this.landingForDispatch();
        if (dispatch === "daily") {
            dirPath = getDailyPath().split("/").slice(0, -1).join("/");
        } else if (dispatch === "child") {
            const info = await siyuan.getBlockInfo(this.docID);
            if (!info?.box) return "";
            boxID = info.box;
            const hp = await siyuan.getHPathByID(this.docID, info.box);
            if (!hp) return "";
            dirPath = hp;
        } else {
            const dirID = await this.landingDirID();
            if (!dirID) return "";
            // digest 夹可能刚建（首次摘抄），SQL 索引未进查空 box，走 getBlockInfo 文件树直查
            const info = await siyuan.getBlockInfo(dirID);
            if (!info?.box) return "";
            boxID = info.box;
            dirPath = await siyuan.getHPathByID(dirID, info.box);
            if (!dirPath) return "";
        }
        // 「仿写」前缀仅仿写副本链路（□28）：整摘副本无仿写语义不加，用户靠前缀一眼认出练习文档
        const title = digestDocTitle(this.allText, idx, whole, question, forRecite);
        // addr-adapt B1 型1（impl §1.4）：建档穷尽失败 throw（tomato 封装双通道）→ catch 提示
        // +return ""（摘抄是用户动作面最高频建档点，静默=「点了没反应」#18）；data:null 索引窗
        // 仍返 "" 走下方既有守卫（不 toast，索引窗假失败提示会误导重试建重复文档）
        let digestID = "";
        try {
            digestID = await siyuan.createDocWithMd(boxID, `${dirPath}/${title}`, md, "", attr);
        } catch (e) {
            debugLog("addr", `digest doc create failed: ${e}`, "progressive");
            await siyuan.pushMsg(tomatoI18n.文档创建失败请重试);
            return "";
        }
        // 新摘抄即失效痕迹缓存：refMap 有 60s TTL，不失效则当前文档 ≤60s 内重出场不打新痕迹
        if (digestID) invalidateDigestMarker(this.bookID);
        // □2 摘抄文档尾卡：新摘抄建时带卡（拍板；daily/central/source 各落点档统一——落点
        // 只改位置不改身份，pdigest 属性在=摘抄态动作全可用）。仿写副本（forRecite）不带：
        // 练习现场有 recite 自己的写位/批注 UI，收束卡动作（送仿写等）在练习语境全是噪音。
        if (digestID && !forRecite) {
            await appendTailCard({ v: 1, kind: "digest", bookID: this.bookID, point: 0, docID: digestID });
        }
        return digestID;
    }

    /** 问题摘抄：给文档首个内容块打 custom-prog-think（曲线重访入口，见 reviewQueue.ts） */
    private async markQuestionOn(digestID: string) {
        if (!digestID) return;
        const rows = await siyuan.getChildBlocks(digestID);
        const first = rows.find(r => r.type !== "h");
        if (!first) return;
        await siyuan.setBlockAttrs(first.id, { [ReviewKey]: markQuestion(Date.now()) } as AttrType);
    }

    /** 期2 复访档：摘抄文档 IAL 打 pdigest-review（文档级滚动复习永不 done，见 reviewQueue.ts）。
     *  toast 顺带报首访间隔；notifyFleetChanged 即时刷 ✧ 徽章/火苗。 */
    private async markReviewOn(digestID: string) {
        if (!digestID) return;
        await siyuan.setBlockAttrs(digestID, { [PdigestReviewKey]: markQuestion(Date.now()) } as AttrType);
        await siyuan.pushMsg(tomatoI18n.已加入复访N天后回来(nextIntervalDays(0)));
        notifyFleetChanged();
    }

    async digest(split = false, question = false, review = false) {
        // 智能默认截句 Pro 门禁（2026-10-12 ④）：部分圈住块按句切多块=断句产物，与 ⇧⌥X
        // 「摘抄并断句」同款 lastVerifyResult——未激活 toast 引导不静默，也不整块降级
        //（整块降级会把用户点选的那句偷换成整段，比拦下更反直觉）。门禁判据=截句候选
        // 块型（isClippableBlock，与 getDigestMd cover 生效判据同源，review #4）：结构块
        // （列表/表格/码块等）部分圈住本就回落整块摘=旧行为，免费用户照摘不拦（拦了=
        // 弹「断句是 Pro」误导 toast 且无产物）
        if (this.covers?.some(c => !c.full && isClippableBlock(c.block)) && !lastVerifyResult()) {
            await siyuan.pushMsg(tomatoI18n.断句Pro提示, 2500);
            return;
        }
        const { idx, md } = await getDigestMd(this.settings, this.selected, split, true, false, this.covers);
        // 过滤空内容：移除空字符串、纯空白字符或仅包含属性行的条目（□16 抽出与整摘共用）
        const validMd = validDigestMd(md);
        if (validMd.length == 0) {
            siyuan.pushMsg(tomatoI18n.没有有效的摘抄内容);
            return;
        }
        const digestID = await this.newDigestDoc(idx, validMd.join("\n"), question);
        if (question) await this.markQuestionOn(digestID);
        if (review) await this.markReviewOn(digestID);
        // □12：摘抄后立即重打当前文档痕迹（竖条+背景渲染态）；缓存刚被 invalidate 失效，
        // 不必 force。不 await——otab.open 可能替换页签，fire-and-forget 持引用打标无害。
        // 卡片宿主 gate（群反馈 650189 根治）：在卡片里再摘时当前 protyle=卡片，拷贝块
        // progref 全命中源 refMap 会满挂卡片（「整篇变色」根因链）——数据照常落库，
        // 源文档出场自然挂出，卡片零痕迹。
        if (!isDigestHostDoc(this.ctime)) markDigests(this.protyle, this.bookID).catch(() => { });
        await this.otab.open(digestID, windowOpenStyle.get() as any, this.ids.at(0));
        await this.setDigestCard(digestID);
        // 卡落库后重挂胶囊：open 触发的首次挂先于 1s 延迟加卡，误显「留档」无事件纠正（盲区③）
        refreshDigestTagBadgeFor(digestID);
        if (digestAddReadingpoint.get()) {
            const anchor = this.readingAnchor ?? { id: this.ids[this.ids.length - 1], el: this.selected[this.selected.length - 1] };
            readingPointBox.addReadPointLock(anchor.id, anchor.el);
        }
    }

    /**
     * □16 整摘：一键整片/整文 → 新 digest 副本（用户在副本上挑拣删改成侧重化变形）。
     * 复用现有复制管道（getDigestMd+fastCopyBlock 同链路），IAL 属性行随块复制自动继承
     * progref——溯源/痕迹零额外工作。与 digest() 差异：selected=全文档顶层块、无选中态副作用
     * （不加原文标记/阅读点/trace）、cardMode 走书默认（"0" 不入卡）。
     * 返回新副本 docID（空内容早退返 ""——□27 仿写本片副本链路需要定向进仿写；
     * 现有整摘调用方忽略返回值无碍）。
     * forRecite（□28 仿写副本练习链路）：标题加「仿写」前缀 + 打开副本强制前台（"1" front）——
     * 练习对象就是副本本身，用户必须被带过去；windowOpenStyle 的 back/nop 档会把人留在原片，
     * 而后台副本加载事件会让 recite 背景跟角色错铺到原片。整摘链路不传，保持用户打开偏好。
     */
    async digestWhole(forRecite = false): Promise<string> {
        const { idx, md } = await getDigestMd(this.settings, this.selected, false, true, false);
        const validMd = validDigestMd(md);
        if (validMd.length == 0) {
            siyuan.pushMsg(tomatoI18n.没有有效的摘抄内容);
            return "";
        }
        const digestID = await this.newDigestDoc(idx, validMd.join("\n"), false, true, forRecite);
        if (!digestID) {
            // 摘抄目录解析失败（ensureDigestDir/getBlockInfo 瞬态空）——newDigestDoc 内部静默，
            // 此处补提示防「点了没反应」（review P2-2；副本链路据此知道已 toast）
            siyuan.pushMsg(tomatoI18n.摘抄目录未就绪请重试);
            return "";
        }
        // 整摘同享 invalidate 缓存失效，与 digest() 对称即时重打（review P2#4）；
        // 卡片宿主 gate 同 digest()（isDigestHostDoc，群反馈 650189 根治）
        if (!isDigestHostDoc(this.ctime)) markDigests(this.protyle, this.bookID).catch(() => { });
        await this.otab.open(digestID, (forRecite ? "front" : windowOpenStyle.get()) as any, this.ids.at(0));
        await this.setDigestCard(digestID);
        // digest() 同款：卡落库后重挂胶囊治误显「留档」（盲区③；forRecite 副本 cardMode=0
        // 不入卡，重挂按事实显示留档态，无碍）
        refreshDigestTagBadgeFor(digestID);
        return digestID;
    }
}

// ============ □11 浮层族数据层（trace 文档机制的「拉」版替代，getDigestLnk SQL 链路复用） ============

/** 摘抄树节点：children=本摘抄上再摘抄的支路（支路→主干）；done=🔨 完成态（读侧保留）；
 *  badge=floatbar □1 类型小标（清单组件用 digestBadgeInputsOf 采集后填充，queryDigestTree 不填）；
 *  created=块创建 14 位时间戳（loosemat □6 Q3：ctime 缺/脏时排序兜底） */
export interface DigestTreeNode {
    id: string;
    title: string;
    ctime: string;
    done: boolean;
    children: DigestTreeNode[];
    badge?: import("./digestBadge").DigestBadge;
    created?: string;
}

export interface DigestTreeData {
    bookName: string;
    /** 顶层摘抄（parent 是书或不在摘抄集合内） */
    roots: DigestTreeNode[];
    /** 全部摘抄按 ctime 倒序（原文侧追溯浮层的清单形态用） */
    flat: DigestTreeNode[];
}

// doneCtime 迁至 progData.ts（vitest 链禁 .svelte——纯函数落纯模块可单测）；re-export
// 保外部消费不变，另 import 原名供 queryDigestTree 内部引用（export…from 不占本地绑定）
export { doneCtime } from "./progData";
import { doneCtime, ctimeSortKey } from "./progData";

/**
 * 查书的全摘抄树（路线图浮层/原文侧追溯浮层共用）：SQL 取书+全部摘抄文档（ctime
 * like `bookID#%` + 完成态 `🔨#bookID#%`——读侧保留 🔨 存量可见〔□11 review P1：写侧
 * 随三 tab Dialog 退役，完成态入口去留待拍板〕），parent-id 组树。环防护：挂树后先
 * 算完整不可达集（环+环上挂块）再统一提升进 roots——逐个提升会与已提升父重复挂载。
 */
export async function queryDigestTree(bookID: string): Promise<DigestTreeData> {
    // 外层显式 limit 防内核 64 截尾：内核只看最外层 SELECT 有无 LIMIT（block_query.go
    // getLimitClause），子查询自带的 limit 1000000 挡不住——摘抄 >64 篇的书整树丢节点
    const rows = await siyuan.sql(`select ial,content,id,created from blocks where id = "${bookID}" or id in
        (select block_id from attributes where name="${PDIGEST_CTIME}" and (value like "${bookID}#%" or value like "🔨#${bookID}#%") limit 1000000) limit 10000000`);
    let bookName = "";
    const nodes: DigestTreeNode[] = [];
    const parentOf = new Map<string, string>();
    for (const r of rows) {
        const a = parseIAL(r.ial);
        if (r.id === bookID) {
            bookName = r.content ?? "";
            continue;
        }
        const ct = a[PDIGEST_CTIME] ?? "";
        // 排序统一按剥前缀后的真实时间；done 单独记，弱化渲染用
        nodes.push({ id: r.id, title: r.content ?? "", ctime: doneCtime(ct) ?? ct, done: doneCtime(ct) != null, children: [], created: r.created ?? "" });
        parentOf.set(r.id, a["custom-pdigest-parent-id"] ?? "");
    }
    const byId = new Map(nodes.map(n => [n.id, n]));
    const roots: DigestTreeNode[] = [];
    for (const n of nodes) {
        const p = byId.get(parentOf.get(n.id) ?? "");
        if (p && p !== n) p.children.push(n);
        else roots.push(n);
    }
    // 环提升：先 DFS 收集从 roots 可达集，剩余完整不可达集一次性补进 roots（review P2）
    const seen = new Set<string>();
    const stack = [...roots];
    while (stack.length) {
        const n = stack.pop()!;
        if (seen.has(n.id)) continue;
        seen.add(n.id);
        stack.push(...n.children);
    }
    const unreachable = nodes.filter(n => !seen.has(n.id));
    if (unreachable.length > 0) {
        roots.push(...unreachable);
        stack.push(...unreachable);
        while (stack.length) {
            const m = stack.pop()!;
            if (seen.has(m.id)) continue;
            seen.add(m.id);
            stack.push(...m.children);
        }
    }
    // loosemat □6 Q3：ctime 末段缺/脏回落块 created（ctimeSortKey 数值比较——
    // 良构 13 位毫秒串等长，与原 localeCompare 字典序结果一致零回归）
    const byCtimeDesc = (a: DigestTreeNode, b: DigestTreeNode) =>
        ctimeSortKey(b.ctime, b.created) - ctimeSortKey(a.ctime, a.created);
    roots.sort(byCtimeDesc);
    const sortTree = (list: DigestTreeNode[]) => {
        list.sort(byCtimeDesc);
        list.forEach(n => sortTree(n.children));
    };
    sortTree(roots);
    const flat: DigestTreeNode[] = [];
    const collect = (list: DigestTreeNode[]) => {
        for (const n of list) {
            flat.push(n);
            collect(n.children);
        }
    };
    collect(roots);
    flat.sort(byCtimeDesc);
    return { bookName, roots, flat };
}

/** need-0930-01 摘抄/素材导航首尾循环（纯函数，TDD 见 tests/unit/digestNav.test.ts）：
 *  digest 态 prev/next 的环绕目标选择——flat=ctime 降序（flat[0]=最新，queryDigestTree
 *  同源）；step=1（next 更新方向）→ i-1、step=-1（prev 更早方向）→ i+1；边界环绕
 *  （用户650189 拍板直接跳）：next 到头→最早（末位）、prev 到头→最新（首位），双向
 *  对称环。单条书环绕目标=自身（target=flat[i]）——调用方判 target 即当前条时不跳、
 *  只提示「已是最新/最早一条」（保持原行为）。空池/越界返 null 不环绕（调用方已先行
 *  未找到提示）。 */
export function digestNeighborWithWrap<T>(flat: T[], i: number, step: 1 | -1): { target: T | null; wrapped: boolean } {
    const n = flat.length;
    if (n === 0 || i < 0 || i >= n) return { target: null, wrapped: false };
    const j = i - step;
    if (j >= 0 && j < n) return { target: flat[j], wrapped: false };
    return { target: flat[(j + n) % n], wrapped: true };
}

/** 摘抄文档标题拼装（纯函数，TDD 见 tests/unit/digestDocTitle.test.ts）：
 *  模板=「仿写」「❓」前缀 + [整/序号] + 内容前 10 字——allText 是用户所摘内容，
 *  直接拼进 hpath 时半角 / 会被内核 createDocWithMd 按 / 劈段静默分层（父壳+子文档，
 *  内容落子文档且全程无报错），故内容段出口统一过 sanitizeVolName（/ → 全角／、
 *  \t\r\n\u2028\u2029 → 空格、两端 trim）。次序=先 slice(0,10) 截断、再净化、后
 *  trim：句中替换 1:1 不占截断预算；trim 剥掉的是切片恰落在空白上的首尾（3.8.9
 *  createDocByParent 拒前导/尾随空白标题=invalidTitle，实锤=前 10 字末位恰为空格），
 *  出口标题永不以空白结尾。 */
export function digestDocTitle(allText: string, idx: string, whole: boolean, question: boolean, forRecite: boolean): string {
    return `${forRecite ? "仿写" : ""}${question ? "❓" : ""}[${whole ? "整" : idx}]${sanitizeVolName(allText.slice(0, 10))}`;
}

// □5 起批注属性模型切换：旧双键退役，改查 custom-tomato-annotations（JSON 数组，
// 选区=条目有 sel）；行→条目与净化语义在 digestComments.ts 纯函数层（单测锁定）
export type { BookCommentItem } from "./digestComments";

/** 查书子树内带批注属性的块（一块一属性键，点击跳原文块） */
export async function queryBookComments(bookID: string): Promise<BookCommentItem[]> {
    const rows = await siyuan.sql(`select a.block_id as id, a.value as v, b.content as c from attributes a
        left join blocks b on b.id = a.block_id
        where a.name = 'custom-tomato-annotations'
        and a.block_id in (select id from blocks where root_id = '${bookID}') limit 10000`);
    return bookCommentsFromRows((rows ?? []) as BookCommentRow[]);
}

/** 截句取文（智能默认 2026-10-12，TDD 见 tests/unit/digestClipMd.test.ts）：部分圈住块
 *  的选中 HTML（coverItemsUnderRange clip.cloneContents 序列化——行内标记随选区克隆，
 *  ①行内样式保留）→ 段落壳过 BlockDOM2Md 取存储形态 kramdown（同 09-22 □1 断句取文
 *  通道，Lute 注入保纯函数可单测）；产物剥块尾 IAL（句子级 md 零块属性，attrLine 由
 *  摘抄管线按源块另拼带 custom-progref ②）、摘抄痕迹 span 进壳前剥除（cleanDivOnly
 *  同理——contenteditable=false 的它混进壳会污染正文层）。产物空（异构结构/空选区）
 *  回退 clip 纯文本——宁丢样式不丢文本（ownEditableChildrenHTML 同款取舍）。 */
export function clipEditMd(clipHTML: string, clipText: string, blockID: string, b2m: (dom: string) => string): string {
    const shell = document.createElement("div");
    shell.setAttribute(DATA_NODE_ID, blockID);
    shell.setAttribute(DATA_TYPE, "NodeParagraph");
    const editable = document.createElement("div");
    editable.setAttribute(CONTENT_EDITABLE, "true");
    editable.innerHTML = clipHTML;
    editable.querySelectorAll(".prog-digest-mark").forEach(e => e.remove());
    shell.append(editable);
    const md = stripBlockIAL(b2m(shell.outerHTML).trim()).trim();
    return md || (clipText ?? "");
}

/** Lute 静态反转义（内核注入 window.Lute.UnEscapeHTMLStr，思源官方前端同款静态用法）；
 *  纯函数单测环境无此全局，恒等兜底——stripCodeRenderLayer 以参数注入真正实现 */
const LuteUnEscapeHTMLStr = (s: string): string => (globalThis as any).Lute?.UnEscapeHTMLStr?.(s) ?? s;

/** 渲染型代码块语言族（摘录污染修复 2026-10-12，TDD 见 tests/unit/digestRenderCode.test.ts）：
 *  族清单与思源 kernel/av/value.go 同源——这些语言的代码块在编辑器里以「源码存块级
 *  data-content、画布渲染进 [spin="1"] 容器（≤3.8.3 旧版渲染进 .hljs）」形态出现，
 *  DOM 里没有可直读的纯文本源码；剥层后自然产出 ```lang 围栏，落摘抄文档思源自动重渲染 */
export const RENDER_CODE_SUBTYPES = new Set(["abc", "echarts", "flowchart", "graphviz", "infographic", "mermaid", "mindmap", "plantuml"]);

/** 是否渲染型代码块：NodeCodeBlock + 族语言（原生 NodeMindmap/普通 js 码块皆非） */
export function isRenderedCodeBlock(el: Element | null | undefined): boolean {
    return !!el
        && el.getAttribute(DATA_TYPE) === BlockNodeEnum.NODE_CODE_BLOCK
        && RENDER_CODE_SUBTYPES.has(el.getAttribute("data-subtype") ?? "");
}

/** 摘抄整块推送判据（渲染块防拆句）：断句模式下列表/渲染型代码块（导图按句拆=毁图，
 *  走整块围栏）/多行结构块（isMultiLineElement：围栏/引用/公式块等）整块摘，其余
 *  按句切。渲染块单独点名而非只赖 isMultiLineElement（其 md 恒 ``` 开头已覆盖）：
 *  契约显式化，防未来 md 形态退化（空 data-content 破损块单行产物）漏进断句通道 */
export function isWholeBlockDigest(split: boolean, dataType: string | null, renderCode: boolean, md: string): boolean {
    return !split || dataType === BlockNodeEnum.NODE_LIST || renderCode || isMultiLineElement(md);
}

/** 截句候选块型（智能默认 2026-10-12，review #4 门禁与 getDigestMd cover 判据同源）：
 *  截句对象=段落类叶子块（段落/标题；fine 下钻后块引用/列表项内层也是段落）——结构块
 *  （列表容器/表格/代码块/渲染码块等）部分圈住回落整块摘（截碎片毁结构），也不进 Pro
 *  门禁（门禁比截句通道宽=免费用户在本就保持旧行为的场景被「断句是 Pro」拦断主流程）。
 *  取白名单而非黑名单：isMultiLineElement(m) 的 md 形态灰区（引用/公式/围栏，m 需 lute
 *  产物）在 digest() 门禁时点不可预判，按块型放行——宁漏拦（免费截到句=小溢出）不误拦
 *  （免费主流程断）；getDigestMd 侧保留 isMultiLineElement 兜灰区。 */
export const CLIP_BLOCK_TYPES = new Set<string>([BlockNodeEnum.NODE_PARAGRAPH, BlockNodeEnum.NODE_HEADING]);
export function isClippableBlock(el: Element | null | undefined): boolean {
    return !!el && CLIP_BLOCK_TYPES.has(el.getAttribute(DATA_TYPE) ?? "");
}

/** 渲染码块源码取文（data-content，回填与标题取文共源）：块级优先、容器级
 *  （.hljs[data-content]/[spin][data-content]）兜底、全缺失返 ""（破损块，调用方
 *  各自回退：剥层安全不动 / 标题走旧取文通道） */
function renderCodeSrc(el: Element): string {
    return el.getAttribute("data-content")
        ?? el.querySelector(".hljs[data-content], [spin][data-content]")?.getAttribute("data-content")
        ?? "";
}

/** 剥渲染层：摘抄克隆整块后，画布 SVG（<use>/数字碎片/echarts·mermaid 提示文案）会被
 *  BlockDOM2Md 当文字拍进围栏污染产物（<use> 标签/数字碎片即由此混入）——渲染容器
 *  （[spin="1"] / 旧版 .hljs）回填 data-content 源码文本。回填而非删除：旧版 Lute
 *  从容器内联文本取码（画布即由此混入），删容器产空围栏；新版 Lute 只读 data-content
 *  （dev 6807 实测：内联文本被忽略），两代皆净。块级 data-content 缺失时回落容器级
 *  （.hljs[data-content]）；全缺失（破损块）安全不动，维持现状行为。
 *  unescape=反转义注入（真实链路=内核注入 window.Lute.UnEscapeHTMLStr，纯函数可测） */
export function stripCodeRenderLayer(clone: HTMLElement, unescape: (s: string) => string): void {
    const src = renderCodeSrc(clone);
    if (!src) return;
    const text = unescape(src);
    // .hljs 先行：textContent 整体置换连带清掉其内嵌 [spin] 等渲染容器
    clone.querySelectorAll(".hljs").forEach(e => { e.textContent = text; });
    clone.querySelectorAll('[spin="1"]').forEach(e => {
        if (e.closest(".hljs")) return; // 已随上方 .hljs 置换消解
        e.textContent = text;
    });
}

/** 摘抄标题取文（review #5）：getBlocksOwnText 同款逐块拼装（无渲染码块时逐字节等价
 *  ——同走单块 getBlockOwnEditableText + filter + join("\n") + cleanText），唯渲染型
 *  代码块改走 data-content 源码——getBlockOwnEditableText 对渲染块无「无 class 直子」
 *  正文层，回退通道（getAllContentEditableText）抓 [spin] 画布里 contenteditable=false
 *  容器的画布 CSS 垃圾进标题（6807 实测「[2]#mermaid20261012…{font-family:…}」，文档
 *  树/页签直接可见；整摘 digestWhole 同链同源）。源码首行即语言语义，标题可读。破损块
 *  （无 data-content）回退旧通道，宁脏不空（getBlockOwnEditableText 同哲学） */
export function digestTitleTextOf(elements: Element[]): string {
    return cleanText(elements.map(el => {
        const src = isRenderedCodeBlock(el) ? renderCodeSrc(el) : "";
        return src ? LuteUnEscapeHTMLStr(src) : getBlockOwnEditableText(el);
    }).filter(t => !!t).join("\n"));
}

/** 引述块 md（BlockDOM2Md 产物）末行顶格 {: …}=块自身 IAL；非 "> " 形态或无尾 IAL 返 null
 *  （引述断句据此回落整块——与 p 档 parts.pop 取法同源，但不接 {: id=""} 兜底） */
function quoteTailIAL(m: string): string | null {
    if (!m.startsWith("> ")) return null;
    const last = m.slice(m.lastIndexOf("\n") + 1);
    return last.startsWith("{:") ? last : null;
}

export async function getDigestMd(settings: TomatoSettings, selected: HTMLElement[], split: boolean, ref = true, checkbox = false, covers?: RangeCoverItem[]) {
    const md: string[] = [];
    if (selected == null || selected.length == 0) return { idx: "0", md };
    let idx: string;
    let i = 0;
    for (const div of selected) {
        // □2 review P1-1：片尾收束卡不进摘抄副本——整摘/拖选扫到片尾时圈进来会复制出
        // 「指向原片的活卡」（点钮误删原片）或 broken 占位。只滤自家（anno-chat/ai-grade
        // 等他人 custom 块保持现状行为不扩权）
        if (div.getAttribute?.("data-type") === "NodeCustomBlock"
            && (div.getAttribute("data-info") ?? "").startsWith("sy-progressive-plugin/tail-card")) continue;
        // 序号清洗（[null] 标题根治，群反馈 650189 同场）：历史 setAttribute(key, null)
        // 落 "null" 字面量进块 IAL，真值脏值曾被当序号拼标题——validDigestIdx 兜底 "0"，
        // 且恒非空使下方 setAttribute(IN_BOOK_INDEX) 永不再产新脏值
        const inBookIdx = validDigestIdx(div.getAttribute(IN_BOOK_INDEX) ?? div.getAttribute(DATA_NODE_INDEX));

        let originID = div.getAttribute(RefIDKey);
        if (!originID) originID = div.getAttribute(DATA_NODE_ID);

        if (!idx) idx = inBookIdx;

        const cloned = div.cloneNode(true) as HTMLDivElement;
        // 渲染型代码块（mindmap/mermaid 等图语言）剥渲染层：画布不剥会被 BlockDOM2Md
        // 当文字拍进摘抄产物；剥层后 Lute 只见 data-content 源码，自然产出 ```lang 围栏，
        // 落摘抄文档后思源自动重渲染（导图即完整副本）。cleanDiv 是 tomato 共享函数
        // （复制管线族共用），剥层在本管线 clone 后局部做，不动共享语义
        const renderCode = isRenderedCodeBlock(cloned);
        if (renderCode) stripCodeRenderLayer(cloned, LuteUnEscapeHTMLStr);
        // cloned.querySelectorAll(`div[${CONTENT_EDITABLE}="false"]`).forEach(e => e.setAttribute(CONTENT_EDITABLE, "true"));
        // const mOri = digestProgressiveBox.lute.BlockDOM2Md(cloned.outerHTML);

        await cleanDiv(cloned,
            !digestProgressiveBox.settings.digestNoBacktraceLink, // ref
            !digestProgressiveBox.settings.digestNoBacktraceLink, // ori
            settings.flashcardMultipleLnks, // more
            true, // ctx
        );
        cloned.setAttribute(RefIDKey, originID);
        cloned.setAttribute(IN_BOOK_INDEX, inBookIdx);
        cloned.setAttribute(PARAGRAPH_INDEX, String(i));
        cloned.setAttribute(PROG_ORIGIN_TEXT, "1");
        cloned.style.backgroundColor = "";

        const m = digestProgressiveBox.lute.BlockDOM2Md(cloned.outerHTML).trim();
        // 智能默认（2026-10-12）：部分圈住的块不整块复制，截选中文字按句切多块（④断句
        // 组合）。covers 按引用对位源块；结构块（列表/表格/码块等多行 md）不截——截取
        // 碎片会毁结构语义，回落整块摘现行为（截句对象=段落类叶子块，isClippableBlock
        // 与 digest() Pro 门禁同源，review #4：两处判据漂移=门禁拦了实际整块摘的场景）
        const cover = covers?.find(c => !c.full && c.clip
            && c.block === div
            && isClippableBlock(div)
            && !renderCode // 渲染块不可截句/断句（导图拆句=毁图），走整块围栏
            && !isMultiLineElement(m));
        if (!cover && isWholeBlockDigest(split, cloned.getAttribute(DATA_TYPE), renderCode, m)) {
            // 引述块断句（飞书 2026-10-20 用户650189）：isMultiLineElement 把 "> " 块拦进本分支
            // 原样整摘——纯文本引述可拆，剥壳走 splitQuoteMd；结构句/单句回落整块。attrLine
            // 恒用 m 自带尾 IAL（真 id，cloned 已 setAttribute 的 progref/index 随行；p 档
            // 兜底占位符 {: id=""} 对引述句块不可沿用——空串实测毒化整行 IAL），无尾 IAL 不拆。
            // 不套 checkbox（列表壳毁 > 形态）；cover 判据在上游已把引述排除（非 clippable）
            const tailIAL = quoteTailIAL(m);
            const quote = split && tailIAL ? splitQuoteMd(m, {
                attrLine: () => tailIAL,
                backtrace: () => ref ? get_siyuan_lnk_md(originID, "  *  ", digestProgressiveBox.settings.digestNoBacktraceLink) : "",
            }) : null;
            md.push(...(quote ?? [m]));
        } else {
            const parts = m.trim().split("\n");
            let attrLine = parts.pop();
            // 确保 attrLine 是有效的属性行格式，否则恢复内容
            if (!attrLine || !attrLine.startsWith("{:")) {
                if (attrLine) parts.push(attrLine);
                attrLine = '{: id=""}';
            }
            let edit: string;
            if (cover) {
                // 截句取文：clip 交集 range 的 HTML 过壳通道保行内样式，空产物回退纯文本
                const frag = document.createElement("div");
                frag.appendChild(cover.clip!.cloneContents());
                edit = clipEditMd(frag.innerHTML, cover.clip!.toString(),
                    cloned.getAttribute(DATA_NODE_ID) ?? "", d => digestProgressiveBox.lute.BlockDOM2Md(d));
            } else {
                // 09-22 □1 断句取文对齐就地断句 kramdown 通道：textContent 丢行内标记（样式/
                // 引用进引擎前全丢）；正文容器按 09-15 结构判据收集（外来插件标注不混入），
                // 套段落壳过 BlockDOM2Md 取存储形态 kramdown（**/span/==+IAL/块引用随句进
                // 引擎）。判据失配（代码块等异构结构）回退旧 textContent 通道（宁丢样式不丢文本）。
                const ownHTML = ownEditableChildrenHTML(cloned);
                if (ownHTML !== null) {
                    const shell = document.createElement("div");
                    shell.setAttribute(DATA_NODE_ID, cloned.getAttribute(DATA_NODE_ID) ?? "");
                    shell.setAttribute(DATA_TYPE, "NodeParagraph");
                    shell.innerHTML = ownHTML;
                    edit = stripBlockIAL(digestProgressiveBox.lute.BlockDOM2Md(shell.outerHTML).trim());
                } else {
                    edit = getBlockOwnEditableText(cloned, "\n");
                }
            }
            let ps = [edit];
            // 截句产物遇多行（跨软换行/代码文本等异构截取）不盲切，整段一块保文本
            ps = cover && isMultiLineElement(edit) ? ps : splitLines(ps);
            ps.map(p => replaceAll(p, "\u200b", "").trim())
                .filter(p => !!p)
                .filter(p => p != "@")
                .filter(p => p != "*")
                .filter(p => p != "@*")
                .filter(p => p != "*@")
                .forEach(p => {
                    if (ref) {
                        md.push(`${p}${get_siyuan_lnk_md(originID, "  *  ", digestProgressiveBox.settings.digestNoBacktraceLink)}\n${attrLine}`);
                    } else {
                        if (checkbox) {
                            md.push(`* [ ] ${p}\n${attrLine}`);
                        } else {
                            md.push(`${p}\n${attrLine}`);
                        }
                    }
                });
        }
        i++;
    }
    if (!idx) idx = "0";
    return { idx, md };
}
// ============ 期3 素材池（MaterialPicker 数据源） ============

export interface MaterialPoolItem {
    id: string;
    title: string;
    /** 剥 🔨 前缀后的毫秒时间串（排序键） */
    ctime: string;
    done: boolean;
    /** 块创建 14 位时间戳（loosemat □6 Q3：ctime 缺/脏时排序兜底） */
    created?: string;
}

export interface MaterialPoolGroup {
    /** 源书/源文档 docID */
    key: string;
    name: string;
    items: MaterialPoolItem[];
}

/** 全库摘抄池按源书分组（ctime 反查；含自由态——源为普通文档的摘抄）。组内条目
 *  ctime 倒序，组间=组内最新在前（活跃源书优先）。外层显式 limit 防内核 64 截尾 */
export async function queryMaterialPool(): Promise<MaterialPoolGroup[]> {
    const rows = await siyuan.sql(
        `select a.block_id as id, a.value as ctime, b.content, b.created from attributes a` +
        ` join blocks b on b.id = a.block_id and b.type = 'd'` +
        ` where a.name = '${PDIGEST_CTIME}' limit 10000000`) as any[] ?? [];
    const groups = new Map<string, MaterialPoolGroup>();
    for (const r of rows) {
        const raw = r.ctime ?? "";
        const done = raw.startsWith("🔨#");
        const ct = (done ? raw.slice("🔨#".length) : raw).split("#").pop() ?? "";
        const key = raw.startsWith("🔨#") ? raw.slice("🔨#".length).split("#")[0] : raw.split("#")[0];
        if (!key) continue; // 脏值行（无源 ID）静默剔除
        let g = groups.get(key);
        if (!g) {
            g = { key, name: "", items: [] };
            groups.set(key, g);
        }
        g.items.push({ id: r.id, title: r.content ?? "", ctime: ct, done, created: r.created ?? "" });
    }
    for (const g of groups.values()) {
        g.items.sort((a, b) => ctimeSortKey(b.ctime, b.created) - ctimeSortKey(a.ctime, a.created));
    }
    // 组名：booksInfos bookName 缓存优先，缺失批量 SQL（源可能是普通文档=自由态摘抄）
    const { progStorage } = await import("./ProgressiveStorage");
    const missing = [...groups.values()].filter(g => !g.name).map(g => g.key);
    const nameMap = new Map<string, string>();
    for (const g of groups.values()) {
        const cached = progStorage.booksInfos()[g.key]?.bookName;
        if (cached) nameMap.set(g.key, cached);
    }
    const noName = missing.filter(k => !nameMap.has(k));
    if (noName.length) {
        const nameRows = await siyuan.sql(
            `select id, content from blocks where type='d' and id in (${noName.map(k => `'${k}'`).join(",")}) limit 10000000`) as any[] ?? [];
        for (const r of nameRows) nameMap.set(r.id, r.content ?? "");
    }
    const out = [...groups.values()].map(g => ({ ...g, name: nameMap.get(g.key) || g.key }));
    out.sort((a, b) =>
        ctimeSortKey(b.items[0]?.ctime ?? "", b.items[0]?.created) -
        ctimeSortKey(a.items[0]?.ctime ?? "", a.items[0]?.created));
    return out;
}
