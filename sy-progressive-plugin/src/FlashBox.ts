import { IProtyle } from "siyuan";
import { siyuan, getNotebookFirstOne } from "../../sy-tomato-plugin/src/libs/utils";
import * as utils from "../../sy-tomato-plugin/src/libs/utils";
import { events } from "../../sy-tomato-plugin/src/libs/Events";
import * as gconst from "../../sy-tomato-plugin/src/libs/gconst";
import { getCardsDoc, getHPathByDocID } from "./helper";
import { getBookID } from "../../sy-tomato-plugin/src/libs/progressive";
import { domNewLine, DomSuperBlockBuilder, getSpans, wrapOrphanListItems } from "../../sy-tomato-plugin/src/libs/sydom";
import { getDocTracer, OpenSyFile2 } from "../../sy-tomato-plugin/src/libs/docUtils";
import { cardLanding, cardContextMenu, flashcardAddOriginRef, flashcardAddRefs, flashcardNotebook, storeNoteBox_selectedNotebook, windowOpenStyle } from "../../sy-tomato-plugin/src/libs/stores";
import { BaseTomatoPlugin } from "../../sy-tomato-plugin/src/libs/BaseTomatoPlugin";
import { verifyKeyProgressive } from "../../sy-tomato-plugin/src/libs/user";
import { tomatoI18n } from "../../sy-tomato-plugin/src/tomatoI18n";
import { winHotkey } from "../../sy-tomato-plugin/src/libs/winHotkey";
import { collectSelectedBlocks } from "../../sy-tomato-plugin/src/libs/selection";
import { cardBlocksForMake, expandCardSelection } from "./flashCardChannel";
import { parseBookIDFromCtime } from "./progData";
import { shouldAddOriginRef } from "./flashCardRef";
import { debugLog } from "../../sy-tomato-plugin/src/libs/logUtils";
import { noteWriteRejected } from "../../sy-tomato-plugin/src/libs/flashMode";
import { lockWithLease } from "./lockLease";

export enum CardType {
    Here = "Here", None = "None"
}

/** 制卡落点三档（cardLanding store 同枚举，2026-09-07 三档化）：dailycard=当日
 *  daily card 文档（默认）/ dailynote=当天日记尾插 / cards=书下或源下 cards 夹 */
export type CardLanding = "dailycard" | "dailynote" | "cards";

export function getDailyPath() {
    const today = utils.timeUtil.dateFormat(new Date()).split(" ")[0];
    const [y, m] = today.split("-");
    return `/daily card/c${y}/c${y}-${m}/c${today}`;
}

export function getDailyAttrValue() {
    const today = utils.timeUtil.dateFormat(new Date()).split(" ")[0];
    const [y, m, d] = today.split("-");
    return y + m + d;
}

function getBlockDOM(dom: HTMLElement): { dom: HTMLElement, blockID: string } {
    if (!dom) return {} as any;
    if (dom?.tagName?.toLocaleLowerCase() == "body") return {} as any;
    const blockID: string = dom.getAttribute(gconst.DATA_NODE_ID) ?? "";
    if (!blockID) return getBlockDOM(dom.parentElement);
    return { dom, blockID };
}

export const flashBox制卡 = winHotkey("⌥E", "制卡", "iconProgCardAdd", () => tomatoI18n.制卡)
export const flashBox原地制卡 = winHotkey("⌥`", "原地制卡", "iconProgCardHere", () => tomatoI18n.原地制卡)
// □2 制卡入口清理（2026-09-07 bear 拍板）：「制日卡」（⌘｀，card2dailycard 默认开后与「制卡」落点
// 完全等价）退役，⌘｀ 空出不复用；langKey 沿用旧名保 keymap.custom 用户改键存量，展示名改「制卡无引用」
export const flashBox制卡并发到dailycard无引用 = winHotkey("⌥S", "制卡并发到dailycard无引用", "iconProgCardDailyN", () => tomatoI18n.制卡无引用) // □14 拍板免费（制卡=核心复习流，不设门）
export const flashBox多行标记 = winHotkey("shift+alt+enter", "多行标记", "iconProgMulti", () => tomatoI18n.多行标记)

class FlashBox {
    private plugin: BaseTomatoPlugin;
    private settings: TomatoSettings;

    async onload(plugin: BaseTomatoPlugin, settings: TomatoSettings) {
        this.plugin = plugin;
        this.settings = settings;
        await verifyKeyProgressive();

        this.plugin.addCommand({
            langKey: flashBox制卡.langKey,
            langText: flashBox制卡.langText(),
            hotkey: flashBox制卡.m,
            callback: () => {
                this.makeCard(events.protyle?.protyle, CardType.None);
            },
        });
        this.plugin.addCommand({
            langKey: flashBox原地制卡.langKey,
            langText: flashBox原地制卡.langText(),
            hotkey: flashBox原地制卡.m,
            callback: () => {
                this.makeCard(events.protyle?.protyle, CardType.Here);
            },
        });
        this.plugin.addCommand({
            langKey: flashBox制卡并发到dailycard无引用.langKey,
            langText: flashBox制卡并发到dailycard无引用.langText(),
            hotkey: flashBox制卡并发到dailycard无引用.m,
            callback: () => {
                this.makeCard(events.protyle?.protyle, CardType.None, undefined, true);
            },
        });
        // B③ 制卡落点三直发命令（2026-09-07 bear 三问拍板）：单次覆盖 cardLanding 默认档，
        // 不带落点后缀的「制卡」仍走默认——同构摘抄侧「留档/背诵 vs 摘抄制卡模式下拉」。
        // 无默认快捷键（官方 ⌥⌘ 字母键位预算紧，留用户键位设置自绑，anno collect 三直发
        // 先例），故不走 winHotkey 工厂（m 空会 throw）
        this.plugin.addCommand({
            langKey: "制卡到当日卡文档",
            langText: `${tomatoI18n.制卡} → ${tomatoI18n.落点当日卡文档}`,
            callback: () => {
                this.makeCard(events.protyle?.protyle, CardType.None, undefined, false, "dailycard");
            },
        });
        this.plugin.addCommand({
            langKey: "制卡到当天日记",
            langText: `${tomatoI18n.制卡} → ${tomatoI18n.落点当天日记}`,
            callback: () => {
                this.makeCard(events.protyle?.protyle, CardType.None, undefined, false, "dailynote");
            },
        });
        this.plugin.addCommand({
            langKey: "制卡到卡片夹",
            langText: `${tomatoI18n.制卡} → ${tomatoI18n.落点卡片夹}`,
            callback: () => {
                this.makeCard(events.protyle?.protyle, CardType.None, undefined, false, "cards");
            },
        });
        this.plugin.addCommand({
            langKey: flashBox多行标记.langKey,
            langText: flashBox多行标记.langText(),
            hotkey: flashBox多行标记.m,
            editorCallback: (p) => this.multilineMark(p),
        });

        // □3 右键制卡开关（2026-09-07 bear 拍板，默认关）：任意文档右键块/选块可制卡——
        // 快捷键通道本就全局注册，此入口补齐「右键直接用」。目标块取法沿 DigestProgressiveBox
        // 重访调度右键的既有结论（emitToPlugins 同步收集菜单项，全程零 await）：
        // blockElements 是 click-blockicon 专属，open-menu-content 走统一选中工具两级链
        // （□8 期2：块选/拖蓝+右键块语义，光标级不取——右键哪块作用哪块；旧版仅一级
        // 块选+右键块，拖蓝形态漏检）
        this.plugin.eventBus.on("open-menu-content", ({ detail }) => {
            if (!cardContextMenu.get()) return;
            let els: HTMLElement[] = Object.values((detail as any).blockElements ?? {});
            const wysiwyg = detail.protyle?.wysiwyg?.element;
            if (els.length === 0 && wysiwyg) {
                els = collectSelectedBlocks(wysiwyg, {
                    range: detail.protyle?.toolbar?.range,
                    blockEl: (detail as any).element,
                    fine: true, // fbfeat □5：拖蓝/块选细粒度，容器内不整锅端
                }).blocks;
            }
            if (els.length === 0) return;
            (detail.menu as any).addItem({
                label: flashBox制卡.langText(),
                icon: flashBox制卡.icon,
                accelerator: flashBox制卡.w(),
                click: () => { this.makeCardFromBlocks(detail.protyle, els); },
            });
        });
    }

    /** 块级整块制卡：右键菜单入口 + 单块智能扩块转投（2026-11-22 陆杰反馈）整块制卡，
     *  落点跟随设置；path/noRef/landing 可选尾参透传 makeCard 同名参（既有调用点缺省不传） */
    async makeCardFromBlocks(protyle: IProtyle, blocks: HTMLElement[], t: CardType = CardType.None, path?: string, noRef?: boolean, landing?: CardLanding) {
        // 右键单选标题/列表项与 makeCard/blankSpaceCard 同病（单块进 sb → 答案位垫空段）
        // ——入口统一扩块；blankSpaceCard 转投进来的已扩过（多块原样返回，幂等）
        blocks = expandCardSelection(blocks);
        const divs: HTMLElement[] = [];
        const ids: string[] = [];
        const setRef = shouldAddOriginRef(noRef, flashcardAddOriginRef.get());
        for (const b of blocks) {
            const { id, div } = await this.cloneDiv(b as HTMLDivElement, setRef);
            ids.push(id);
            divs.push(div);
        }
        if (ids.length > 0) await this.insertCard(protyle, divs, t, ids[ids.length - 1], path, landing);
    }

    async multilineMark(protyle: IProtyle) {
        const { selected, rangeText } = await events.selectedDivs(protyle);
        if (rangeText) {
            protyle.toolbar.setInlineMark(protyle, "mark", "range");
        } else if (selected.length > 0) {
            const ops = selected.map(div => {
                div.querySelectorAll("span").forEach(e => {
                    const t = e.getAttribute(gconst.DATA_TYPE);
                    if (!t) {
                        e.setAttribute(gconst.DATA_TYPE, "mark");
                    } else if (!t.includes("mark")) {
                        e.setAttribute(gconst.DATA_TYPE, t + " mark");
                    } else if (t.includes("mark")) {
                        e.setAttribute(gconst.DATA_TYPE, t.replaceAll("mark", ""));
                    }
                });
                utils.getAllContentEditableElements(div).forEach(e => {
                    e.childNodes.forEach(e => {
                        if (e.nodeType === 3) {
                            const s = document.createElement("span");
                            s.setAttribute(gconst.DATA_TYPE, "mark");
                            s.textContent = e.textContent;
                            e.parentElement.replaceChild(s, e);
                        }
                    });
                });
                const id = div.getAttribute(gconst.DATA_NODE_ID);
                return { id, domStr: div.outerHTML };
            }).filter(i => !!i.id);
            if (ops?.length > 0) protyle.getInstance().transaction(siyuan.transUpdateBlocks(ops) as any);
        }
    }

    // https://asciiflow.com
    //              ┌────────┐              ┌───────────┐
    //     ┌───────►│makeCard│─────────────►│ insertCard│
    //     │        └────────┘              └───────────┘
    //     │              │                    ▲
    // ┌───┴─┐            │                    │
    // │start│            │
    // └───┬─┘            │   ┌──────────────┐ │
    //     └──────────────┴──►│blankSpaceCard│─┘
    //                        └──────────────┘
    /** v5 □7：制卡入口收进浮条 [+] 高级功能 + 命令面板（右键菜单/块图标菜单退役）
     *  @param landing 落点单次覆盖（B③ 三直发命令用）；缺省回落 cardLanding 默认档 */
    async makeCard(protyle: IProtyle, t: CardType, path?: string, noRef?: boolean, landing?: CardLanding) {
        if (!protyle) return;
        // 块级通道取块（2026-09-13 跨块修复，bear 拍板「直接使用这几个块」）：统一三级链
        // ——块多照旧 + 跨块拖蓝整块进卡不挖空。旧版只查块选类，思源 3.8 起拖蓝不再转
        // 块选（issue 8554）漏检 → 退挖空分支只抓 endContainer 末块=前块蒸发。
        // fine（fbfeat □5）：与摘抄同语义——容器内拖蓝收真选子块不整锅端（bear：两通道
        // 行为应当一致）
        const wysiwyg = protyle?.wysiwyg?.element;
        const sel = document.getSelection();
        const live = sel?.rangeCount ? sel.getRangeAt(0) : undefined;
        const chain = wysiwyg ? collectSelectedBlocks(wysiwyg, { range: live, cursorEl: utils.getCursorElement(), fine: true }) : null;
        debugLog("flashcard", `makeCard t=${t} doc=${protyle.block?.rootID ?? "-"} level=${chain?.level} blocks=${chain?.blocks?.length} multi=${cardBlocksForMake(chain)?.length} lastBlock=${events.lastBlockID} blank=${(live?.cloneContents?.()?.textContent ?? "").length}`, "prog");
        const multi = cardBlocksForMake(chain);
        if (multi?.length) {
            // 制卡智能扩块（2026-11-22 陆杰反馈，bear 拍板「智能扩块」）：单选标题/
            // 列表项只有该块进 sb，下方内容（DOM 是后续兄弟）不进卡 → 答案位只有垫的
            // 空段，复习翻面空白——标题扩到下一个任意级标题，列表项带同列表后续项
            const { ids, divs } = await this.cloneBlocksForCard(expandCardSelection(multi), noRef);
            if (ids.length > 0) { // multilines
                await this.insertCard(protyle, divs, t, ids[ids.length - 1], path, landing);
                return;
            }
        }
        const blockID = events.lastBlockID; // getCursorElement
        const range = document.getSelection()?.getRangeAt(0);
        const blank = range?.cloneContents()?.textContent ?? "";
        if (blockID) {
            this.blankSpaceCard(blockID, blank, range, protyle, t, path, noRef, landing);
        }
    }

    private async insertCard(protyle: IProtyle, divs: HTMLElement[], t: CardType, lastSelectedID: string, path?: string, landing?: CardLanding) {
        return lockWithLease("prog-FlashBox-insertCard",
            () => this.doInsertCard(protyle, divs, t, lastSelectedID, path, landing), { queued: true });
    }

    private async doInsertCard(protyle: IProtyle, divs: HTMLElement[], t: CardType, lastSelectedID: string, path?: string, landing?: CardLanding) {
        let boxID = flashcardNotebook.get(a => {
            if (!a) return protyle.notebookId
            return a;
        });
        const docID = protyle.block?.rootID;
        if (!docID) return;
        let { bookID } = await getBookID(docID);
        const srcDocAttrs = await siyuan.getBlockAttrs(docID);
        // □3 落点修复（刘璐 09-21 反馈）：getBookID 只认分片锚（custom-progmark/
        // custom-book-writing），摘抄中制卡恒空 → cards 档退回「当前文档下」，摘抄在
        // 集中归档本=卡落归档本+按面包屑补建空路径文档。摘抄文档带 custom-pdigest-ctime
        // （值含书 id，曲线巡查/摘抄面板同款 parseBookIDFromCtime 反解）——书锚在手走书下
        // cards 夹；建卡夹的 box 跟书走（用户显式设了 flashcardNotebook 卡本的除外）。
        // 书已删不认锚（box 查空=书不在世），保持旧行为落当前文档下防静默 no-op
        if (!bookID) {
            const digestBookID = parseBookIDFromCtime(String(srcDocAttrs[gconst.PDIGEST_CTIME] ?? ""));
            if (digestBookID) {
                const bookBox = await siyuan.sqlOne(`select box from blocks where id = "${digestBookID}"`);
                if (bookBox?.box) {
                    bookID = digestBookID;
                    if (!flashcardNotebook.get()) boxID = bookBox.box;
                }
            }
        }
        const srcPriority = srcDocAttrs["custom-card-priority"];
        const { cardID, domStr, text } = await this.createList(divs, srcPriority);
        const ops = []
        if (path) {
            const targetDocID = await getDailyCardDocID(boxID, path);
            // #28 止血：建档失败/索引窗返空须中止插入——getDocLastID("")=undefined 会构造
            // 三锚（parent/previous/next）全空的事务，内核报 insertion target block not
            // found 并强制 UI 重载（失败提示已由 getDailyCardDocID catch 面发过）
            if (!targetDocID) return;
            ops.push(...siyuan.transInsertBlocksAfter([domStr, domNewLine().outerHTML], await siyuan.getDocLastID(targetDocID)))
        } else if (t == CardType.Here) {
            ops.push(...siyuan.transInsertBlocksAfter([domStr, domNewLine().outerHTML], lastSelectedID))
        } else {
            // B③（2026-09-07 bear 三问拍板）：landing=三直发命令的单次覆盖，缺省回落
            // cardLanding 默认档（⌥E/⌥S/浮条/右键全走默认）；开片同步开卡另读默认档不受影响
            const land = landing ?? cardLanding.get();
            if (land === "dailynote") {
                // 制卡落点 dailynote（三档化 2026-09-07）：当天日记文档尾插——createDailyNote 内核
                // 幂等（existed 通道当天重复调用返回同一篇），笔记本解析与番茄日记管线同款
                // （用户选择的 dailynote 笔记本优先，回落首个打开的笔记本）；空日记（当天首张卡）
                // getDocLastID 得 undefined，previousID 通道失效——转首块插入（parentID 通道）
                const nb = storeNoteBox_selectedNotebook.getOr() || getNotebookFirstOne()?.id;
                if (!nb) return;
                const { id: dailyDocID } = await siyuan.createDailyNote(nb);
                const lastID = await siyuan.getDocLastID(dailyDocID);
                if (lastID) {
                    ops.push(...siyuan.transInsertBlocksAfter([domStr, domNewLine().outerHTML], lastID))
                } else {
                    ops.push(...siyuan.transInsertBlocksAsChildOf([domStr, domNewLine().outerHTML], dailyDocID))
                }
            } else if (land !== "cards") {
                // □3 制卡统一归置（2026-09-01 拍板，三档化后默认档 dailycard）：制卡并入当日
                // daily card 文档；cards 档回落 cards 夹旧路线（cardUnderPiece 分叉保持原语义）
                const targetDocID = await getDailyCardDocID(boxID, getDailyPath());
                if (!targetDocID) return; // #28 止血：空文档 ID 中止插入，防三锚全空事务强刷 UI
                ops.push(...siyuan.transInsertBlocksAfter([domStr, domNewLine().outerHTML], await siyuan.getDocLastID(targetDocID)))
            } else {
                let hpath = "";
                if (bookID && !this.settings.cardUnderPiece) {
                    hpath = await getHPathByDocID(bookID, "cards");
                } else {
                    hpath = await getHPathByDocID(docID, "cards");
                    bookID = docID;
                }
                if (!hpath) return;
                const targetDocID = await getCardsDoc(bookID, boxID, hpath);
                // #28 止血同款：cards 夹建档索引窗返空 → 中止插入（建档穷尽失败在
                // createDocSmart 已 throw 中断，不至此）
                if (!targetDocID) return;
                ops.push(...siyuan.transInsertBlocksAfter([domStr, domNewLine().outerHTML], await siyuan.getDocLastID(targetDocID)))
            }
        }

        // □12 摘抄标记零触碰统一：markOriginText 退役——制卡后原文不再写 & 链接/背景
        // （原文痕迹唯一机制=digestMarker span，摘抄侧覆盖）

        ops.push(siyuan.transDoUpdateUpdated(cardID))
        await siyuan.transactions(ops).then(() => {
            if (t !== CardType.Here) {
                OpenSyFile2(this.plugin, cardID, windowOpenStyle.get() as any, null, null, lastSelectedID);
            }
            // SiYuan 3.8.0 起事务会校验 addFlashcards 的目标块已存在于块树，新卡片块不能在同一事务内注册；
            // /api/transactions 返回前事务已落盘（FlushTxQueue），此处注册安全
            // 3.9.0：换成回完整回包的封装（请求一个字不变），回包过一道 noteWriteRejected——只认「闪卡数据还在迁移」
            // 那两句门控报错并提示一次；封装保证回的一定是对象、出错不抛，这里不用再接错
            void siyuan.addRiffCardsFull([cardID]).then(noteWriteRejected);
            siyuan.pushMsg(text, 2000);
        })
    }

    private async createList(divs: HTMLElement[], srcPriority: string) {
        let originPath: string = "";
        let refPath: string = "";
        let inBookIdx: string = "";
        const spans: HTMLElement[] = [];
        if (flashcardAddRefs.get()) {
            spans.push(...await getSpans(divs, await getDocTracer()));
        }
        for (const div of divs) {
            if (!originPath) originPath = div.getAttribute(gconst.ORIGIN_HPATH);
            if (!refPath) refPath = div.getAttribute(gconst.REF_HPATH);
            if (!inBookIdx) inBookIdx = div.getAttribute(gconst.IN_BOOK_INDEX);
            div.removeAttribute(gconst.RefIDKey)
            div.removeAttribute(gconst.IN_BOOK_INDEX)
            div.removeAttribute(gconst.PARAGRAPH_INDEX)
            div.removeAttribute(gconst.PROG_ORIGIN_TEXT)
            div.removeAttribute(gconst.PROG_KEY_NOTE)
            div.removeAttribute(gconst.PROG_PIECE_PREVIOUS)
            div.removeAttribute("custom-prog-words")
            div.removeAttribute("custom-ai-response")
        }
        // need-0926-04：fine 拖蓝部分覆盖列表会收出裸 NodeListItem——直接进 sb=内核
        // 结构校验拒（TxErrCodeReloadUI 整页刷新，段落+列表混选制卡三入口必现闪退，
        // 6807 实测拒因行 in档）。清属性后包壳（壳内 li 已清完，顺序不可换）
        divs = wrapOrphanListItems(divs);

        const builder = new DomSuperBlockBuilder();
        builder.setAttr("custom-super-card-box", "1");
        if (spans.length > 0) {
            const r = domNewLine();
            utils.prepend_refs(r, spans)
            builder.append(r);
        }

        divs.forEach((div) => {
            div.removeAttribute(gconst.ORIGIN_HPATH)
            div.removeAttribute(gconst.REF_HPATH)
            div.style.background = ""
            div.querySelectorAll(`span[${gconst.DATA_TYPE}="a"]`).forEach(e => {
                const t = e.textContent?.trim();
                if (t == "&" || t == "+") e.parentElement.removeChild(e);
            })
            builder.append(div);
        });

        if (divs.length == 1) {
            builder.append(domNewLine(), domNewLine())
        } else if (divs.length == 2) {
            builder.append(domNewLine())
        }

        if (this.settings.cardAppendTime) {
            if (originPath) {
                builder.append(domNewLine(`【${originPath}】`));
            } else if (refPath) {
                builder.append(domNewLine(`【${refPath}】`));
            }
            const now = utils.timeUtil.dateFormat(utils.timeUtil.now());
            builder.append(domNewLine(`【${now}】`));
        }
        const div = builder.build()
        if (srcPriority) div.setAttribute(gconst.CARD_PRIORITY, srcPriority);
        if (originPath) div.setAttribute(gconst.ORIGIN_HPATH, originPath);
        if (refPath) div.setAttribute(gconst.REF_HPATH, refPath);
        return { cardID: builder.id, div, domStr: div.outerHTML, text: div.textContent };
    }

    /** 块级制卡克隆（2026-09-13 跨块修复重构）：块源由调用方注入（三级链块多选/跨块
     *  拖蓝）；引用 span 只加首块、来源路径只取首块（setTheRef/setPath 传递，原块选类
     *  查询随「拖蓝不转块选」的漏检退役） */
    private async cloneBlocksForCard(blocks: Element[], noRef?: boolean) {
        let setRef = shouldAddOriginRef(noRef, flashcardAddOriginRef.get());
        let doSetPath = true;
        const ids: string[] = [];
        const divs: HTMLElement[] = [];
        for (const div of blocks) {
            const { id, div: elem, setTheRef, setPath } = await this.cloneDiv(div as any, setRef, doSetPath);
            if (setTheRef) setRef = false;
            if (setPath) doSetPath = false;
            ids.push(id);
            divs.push(elem);
        }
        return { divs, ids };
    }

    private async cloneDiv(div: HTMLDivElement, setRef: boolean, setPath: boolean = true) {
        div = div.cloneNode(true) as HTMLDivElement;
        return utils.cleanDiv(div,
            setRef,//ref
            setRef,//ori
            this.settings.flashcardMultipleLnks,
            setPath,//ctx
        );
    }

    private async blankSpaceCard(blockID: string, selected: string, range: Range, protyle: IProtyle, cardType: CardType, path?: string, noRef?: boolean, landing?: CardLanding) {
        let tmpDiv: HTMLElement;
        const { dom } = getBlockDOM(range.endContainer.parentElement);
        if (!dom) return;
        // 制卡智能扩块（2026-11-22 陆杰反馈，bear 拍板「智能扩块」）：光标放标题/
        // 列表项里制卡走本兜底，只有该块进 sb → 答案位只有垫的空段，复习翻面空白
        // ——扩出多块改走块级整块制卡（在划词判断之前：该场景划词挖空同样无意义）
        const expanded = expandCardSelection([dom]);
        if (expanded.length > 1) {
            await this.makeCardFromBlocks(protyle, expanded, cardType, path, noRef, landing);
            return;
        }
        const ro = await events.isDocReadonly(protyle);
        const setRef = shouldAddOriginRef(noRef, flashcardAddOriginRef.get());
        if (selected) {
            if (ro) dom.querySelectorAll(`div[${gconst.CONTENT_EDITABLE}="false"]`).forEach(e => e.setAttribute(gconst.CONTENT_EDITABLE, "true"));

            protyle.toolbar.setInlineMark(protyle, "mark", "range");
            const { div } = await this.cloneDiv(dom as HTMLDivElement, setRef);
            protyle.toolbar.setInlineMark(protyle, "mark", "range");

            if (ro) dom.querySelectorAll(`div[${gconst.CONTENT_EDITABLE}="true"]`).forEach(e => e.setAttribute(gconst.CONTENT_EDITABLE, "false"));

            tmpDiv = div;
        } else {
            const { div } = await this.cloneDiv(dom as HTMLDivElement, setRef);
            tmpDiv = div;
        }
        await this.insertCard(protyle, [tmpDiv], cardType, blockID, path, landing);
    }
}

export const flashBox = new FlashBox();


export async function getDailyCardDocID(boxID: string, path: string) {
    const v = getDailyAttrValue();
    const attr = {};
    attr[`custom-dailycard-${v}`] = v;
    // addr-adapt B1 型1（impl §1.4）：建档穷尽失败 throw（tomato 封装双通道）→ catch 提示
    // +return ""（每日闪卡文档是制卡用户动作面，原静默 "" 无防线=#28）；data:null 索引窗
    // 返 "" 不 toast（假失败提示会误导重试建重复文档）
    try {
        return await utils.siyuanCache.createDocWithMdIfNotExists(5000, boxID, path, "", attr);
    } catch (e) {
        debugLog("addr", `daily card doc create failed: ${e}`, "progressive");
        await siyuan.pushMsg(tomatoI18n.文档创建失败请重试);
        return "";
    }
}

// const appendDiv = (() => {
//     let answer = new DomSuperBlockBuilder();
//     const a = (div: HTMLElement, idx: number = null) => {
//         if (idx === 0) {
//             builder = new DomSuperBlockBuilder();
//             const q = new DomSuperBlockBuilder();
//             prepend_refs(div, spans);
//             q.append(div);
//             builder.append(q.container);
//             builder.append(answer.container)
//             builder.setAttr("custom-super-card-box", "1");
//             q.setAttr("custom-super-card-question", "1");
//             answer.setAttr("custom-super-card-answer", "1");
//             answer.append(domNewLine())
//             answer = q;
//         } else {
//             answer.append(div);
//         }
//     }
//     return a;
// })();