/* 零历练乘员高亮 —— 单一运行时脚本

   由 build.py 注入到各页 html 末尾（同一份文件，按所在目录深度换算相对路径）：
     - lobby/crew/ 下 10 个乘员视图页（兵营 / 乘员详情 / 换车 / 换乘员 / 授业 /
       快速训练 / 授业确认弹窗 / 技能重置弹窗 / 乘员提示卡 / 乘员档案）
     - mono/hangar/tooltips/tooltips.html（车库乘员提示卡）

   分工：判据、样式、打标全在本文件；客户端 bundle 里只留一行钩子调用：
     window.__zcDetailCard(model)   → 卡片/槽位根节点加 zeroCrewDetailCard
     window.__zcCount(model)        → 兵营卡片零历练技能数（bundle 存进 window.__zcN）
     window.__zcCardClass(model)    → 兵营卡片类（zeroCrewBarracksCard / …Recruit）
     window.__zcSkillClass(model)   → 兵营技能格类（zeroCrewBarracksSkill）
   车库乘员栏 / 车库提示卡的类名由 bundle 补丁直接写出（zeroCrewGlow / zeroCrewFirstPerk），
   本文件只负责“前 N 个技能格”和“职业名右侧小箭头”。

   判据两条并存，任一成立即算零历练：
     a) 模型自带 skills.*[].isZero —— 最准，技能格可逐格判定
     b) Python 侧在名字字段末尾追加的 U+200B —— 数量即零历练技能数（文本里数得到）
*/
(function () {
    if (window.__zcRuntimeLoaded) {
        return;
    }
    window.__zcRuntimeLoaded = true;

    var ZWSP = '\u200b';
    var STYLE_ID = 'zeroCrewRuntimeStyle';
    var ZERO_ICON = "url('R.images.gui.maps.icons.tankmen.crew.zeroSkill16x16')";
    var SKILL_GROUPS = ['majorSkills', 'bonusSkills', 'zeroSkills'];

    /* 职业那一行（角色图标 + 职业名），箭头插在这一行末尾。
       用属性选择器匹配前缀，避免跟着各页 bundle 里的哈希类名走 */
    var ROLE_ROW_SEL = '[class*="Header_role_"]';

    /* 车库乘员提示卡（mono/hangar）：类名是 CSS module 的固定哈希，
       与客户端同版本的 tooltips.css 一一对应 */
    var HANGAR = {
        block: '.PerksBlock_f82e9f49',
        wrap: '.PerksBlock_perksBlockWrapper_c9f73338',
        tile: '.PerksProgression_perkTile_b0b6668d',
        card: '.Index_decorator_a30857d',
        perkClass: 'zeroCrewFirstPerk',
        cardClass: 'zeroCrewHangarTooltipCard',
        arrowClass: 'zeroCrewHangarRoleArrow'
    };

    /* ---------------- 通用小工具 ---------------- */

    function str(value) {
        return value === null || value === undefined ? '' : String(value);
    }

    /* 模型字段可能是 observable，取一次值 */
    function zcGet(value) {
        try {
            return value && value.get ? value.get() : value;
        } catch (e) {
            return null;
        }
    }

    function zcMarkCount(text) {
        var n = 0;
        var i = text.indexOf(ZWSP);
        while (i >= 0) {
            n += 1;
            i = text.indexOf(ZWSP, i + 1);
        }
        return n;
    }

    function qsa(root, selector) {
        try {
            return root.querySelectorAll(selector);
        } catch (e) {
            return [];
        }
    }

    function hasClass(el, cls) {
        return (' ' + (el.className || '') + ' ').indexOf(' ' + cls + ' ') >= 0;
    }

    function observe(target, fn, options) {
        try {
            if (typeof MutationObserver === 'undefined' || !target) {
                return;
            }
            new MutationObserver(fn).observe(target, options);
        } catch (e) {
        }
    }

    /* ---------------- 判据 ---------------- */

    /* 乘员模型上的零历练标记数（字段取各视图用到的并集） */
    function zcNameCount(model) {
        if (!model) {
            return 0;
        }
        return zcMarkCount(
            str(zcGet(model.fullName)) + str(zcGet(model.fullUserName))
            + str(zcGet(model.firstName)) + str(zcGet(model.lastName))
            + str(zcGet(model.firstLastName)) + str(zcGet(model.name))
        );
    }

    /* 模型自带 skills.*[].isZero 的数量 */
    function zcZeroSkillCount(model) {
        if (!model) {
            return 0;
        }
        var skills = zcGet(model.skills);
        if (typeof skills === 'string') {
            try {
                skills = JSON.parse(skills);
            } catch (e) {
                return 0;
            }
        }
        if (!skills) {
            return 0;
        }
        var n = 0;
        for (var g = 0; g < SKILL_GROUPS.length; g += 1) {
            var list = skills[SKILL_GROUPS[g]];
            if (!list || !list.length) {
                continue;
            }
            for (var i = 0; i < list.length; i += 1) {
                if (list[i] && list[i].isZero === true) {
                    n += 1;
                }
            }
        }
        return n;
    }

    function zcTotal(model) {
        return Math.max(zcNameCount(model), zcZeroSkillCount(model));
    }

    /* 新兵卡片：tankmanKind 枚举值是字符串 'recruit'，拿不到时用 recruitID 兜底 */
    function zcIsRecruit(model) {
        if (!model) {
            return false;
        }
        if (model.tankmanKind === 'recruit') {
            return true;
        }
        return !!model.recruitID && model.recruitID !== '0';
    }

    /* 技能格：技能模型自带 isZero；兼容 Python 侧打在技能名上的不可见标记 */
    function zcIsZeroSkill(model) {
        if (!model) {
            return false;
        }
        if (model.isZero === true) {
            return true;
        }
        return (str(model.customName) + str(model.name)).indexOf(ZWSP) >= 0;
    }

    /* ---------------- bundle 钩子 ---------------- */

    function zcDetailCard(model) {
        return model && zcTotal(model) > 0 ? 'zeroCrewDetailCard' : '';
    }

    function zcCount(model) {
        return zcNameCount(model);
    }

    function zcCardClass(model) {
        if (zcTotal(model) <= 0) {
            return '';
        }
        return zcIsRecruit(model) ? 'zeroCrewBarracksCard zeroCrewBarracksRecruit'
            : 'zeroCrewBarracksCard';
    }

    function zcSkillClass(model) {
        return zcIsZeroSkill(model) ? 'zeroCrewBarracksSkill' : '';
    }

    window.__zcDetailCard = zcDetailCard;
    window.__zcCount = zcCount;
    window.__zcCardClass = zcCardClass;
    window.__zcSkillClass = zcSkillClass;

    /* ---------------- 样式 ---------------- */

    /* 一条规则一个类，类的语义和取值与 1.25.0 完全一致（这些类名写死在 bundle 补丁里）。
       金色 #ffd24a；列表/卡片的容器会裁掉向外扩散的阴影，所以金环画在内侧。 */
    var STYLE_TEXT = [
        /* 乘员详情页：左侧乘员卡片。弹窗（主要专业/额外专业说明）打开时整页会压一层
           半透明黑，内侧金框会被压暗，所以描边加厚、内发光提亮，保证两页看起来一致 */
        '.zeroCrewDetailCard {',
        '  box-shadow: inset 0 0 0 0.45rem #ffd24a,',
        '              inset 0 0 2rem 0.4rem rgba(255, 195, 60, 1),',
        '              inset 0 0 4rem 0.6rem rgba(255, 170, 30, 0.55),',
        '              0 0 1.2rem 0.2rem rgba(255, 196, 60, 0.9);',
        '}',
        /* 档案页技能卡片强化：类名由 bundle 补丁给出（build.py 的 JS_PATCH）。
           所有格子统一加深底 + 内描边 + 轻投影，让卡片从深色背景里立起来 */
        '.zcPerkTile {',
        '  border-radius: 0.4rem;',
        '  background-color: rgba(18, 20, 24, 0.55);',
        '  box-shadow: inset 0 0 0.1rem rgba(255, 240, 205, 0.30),',
        '              0 0 0.6rem 0.1rem rgba(0, 0, 0, 0.75) !important;',
        '}',
        /* 主要专业特长：中性银灰描边（金色只保留给零历练格，不能抢语义） */
        '.zcPerkTileMain {',
        '  border-color: rgba(205, 216, 232, 0.62) !important;',
        '}',
        /* 额外专业（附加特长）：冷青描边，和主要专业区分开，也不抢零历练的金色 */
        '.zcPerkTileBonus {',
        '  border-color: rgba(120, 198, 255, 0.70) !important;',
        '}',
        /* 技能格：本身带 1rem 半透明灰边框，改成金色并在外侧补一圈亮环 */
        '.zeroCrewDetailSkill {',
        '  border-color: #ffd24a !important;',
        '  border-style: solid !important;',
        '  box-shadow: 0 0 1.2rem 0.1rem rgba(255, 185, 45, 0.75),',
        '              inset 0 0 1rem 0.1rem rgba(255, 185, 45, 0.45) !important;',
        '}',
        /* 附加特长格：按需求不描金框。即使是零历练技能，也只保留冷青强调色，
           所以这里把上一条规则的金色边框/阴影换成和额外专业一致的一套 */
        '.zeroCrewDetailSkillBonus {',
        '  border-color: rgba(120, 198, 255, 0.70) !important;',
        '  box-shadow: inset 0 0 0.1rem rgba(190, 230, 255, 0.30),',
        '              0 0 0.6rem 0.1rem rgba(0, 0, 0, 0.75) !important;',
        '}',
        /* 卡片里 24x24 的小技能图标：图标框本身是半透明灰边框 */
        '.zeroCrewDetailSkillMiniBg {',
        '  border-color: #ffd24a !important;',
        '  border-width: 1rem !important;',
        '  background-color: rgba(255, 185, 45, 0.1) !important;',
        '}',
        /* 授业确认弹窗的技能格（无背景图，靠 .Skill_bg 的 1rem 边框） */
        '.zeroCrewMentorSkillBg {',
        '  border-color: #ffd24a !important;',
        '  box-shadow: 0 0 4rem 0 rgba(255, 185, 45, 0.55),',
        '              inset 0 0 8rem 0 rgba(255, 150, 20, 0.5),',
        '              0 0 15rem 0 rgba(255, 200, 60, 0.45) !important;',
        '}',
        /* 悬停乘员卡：只加内侧细描边，避免盖住卡片内容 */
        '.zeroCrewTooltipCard {',
        '  box-shadow: inset 0 0 0 0.3rem #ffd24a,',
        '              0 0 1.2rem 0.15rem rgba(255, 200, 60, 0.75) !important;',
        '}',
        /* 职业名右侧的零历练小箭头：图标由内联 style 的 R.images 提供，这里只管尺寸间距 */
        '.zeroCrewTooltipRoleArrow {',
        '  width: 24rem;',
        '  height: 24rem;',
        '  margin-left: 6rem;',
        '  align-self: center;',
        '}',
        /* 兵营卡片 */
        '.zeroCrewBarracksCard {',
        '  border-radius: 6rem;',
        '  box-shadow: inset 0 0 0 0.3rem #ffd24a,',
        '              inset 0 0 1.6rem 0.3rem rgba(255, 185, 45, 0.85),',
        '              0 0 0.6rem 0.1rem rgba(255, 196, 60, 0.8);',
        '}',
        /* 兵营新兵卡片：外框更粗 + 外侧光晕，和已拥有乘员区分 */
        '.zeroCrewBarracksRecruit {',
        '  border-radius: 6rem;',
        '  box-shadow: inset 0 0 0 0.45rem #ffd24a,',
        '              inset 0 0 2.2rem 0.45rem rgba(255, 175, 30, 0.95),',
        '              0 0 1.2rem 0.2rem rgba(255, 200, 60, 0.95);',
        '}',
        /* 兵营技能格：金环画在格子本体外侧 */
        '.zeroCrewBarracksSkill {',
        '  border-radius: 0.8rem;',
        '  box-shadow: 0 0 0 0.15rem #ffd24a, 0 0 0.7rem 0.1rem rgba(255, 190, 50, 0.9);',
        '}'
    ].join('\n');

    function injectStyle() {
        try {
            if (document.getElementById(STYLE_ID)) {
                return;
            }
            var style = document.createElement('style');
            style.id = STYLE_ID;
            style.appendChild(document.createTextNode(STYLE_TEXT));
            var parent = document.head || document.body || document.documentElement;
            if (parent) {
                parent.appendChild(style);
            }
        } catch (e) {
        }
    }

    /* ---------------- 职业名右侧小箭头 ---------------- */

    /* withIcon=true 时由脚本内联引图标（乘员页 <style> 里 R.images 不解析）；
       车库提示卡两侧的图标由 tooltips.css 提供，只加类 */
    function addRoleArrow(card, arrowClass, withIcon) {
        var rows = qsa(card, ROLE_ROW_SEL);
        for (var i = 0; i < rows.length; i += 1) {
            var row = rows[i];
            if (qsa(row, '.' + arrowClass).length > 0) {
                continue;
            }
            if (withIcon) {
                /* 职业行是 flex，改成垂直居中，箭头才和职业名、角色图标在同一条中线上 */
                try {
                    row.style.alignItems = 'center';
                } catch (e) {
                }
            }
            var arrow = document.createElement('div');
            arrow.className = arrowClass;
            if (withIcon) {
                try {
                    arrow.style.backgroundImage = ZERO_ICON;
                    arrow.style.backgroundRepeat = 'no-repeat';
                    arrow.style.backgroundPosition = 'center';
                    arrow.style.backgroundSize = 'contain';
                } catch (e) {
                }
            }
            row.appendChild(arrow);
        }
    }

    /* ---------------- 乘员页：悬停乘员卡（TankmanTooltip） ---------------- */

    var TOOLTIP_CARD_SEL = '[class*="TankmanTooltipApp_base_"]';
    var TOOLTIP_CARD_CLASS = 'zeroCrewTooltipCard';
    var TOOLTIP_ARROW_CLASS = 'zeroCrewTooltipRoleArrow';

    function markTooltipCards() {
        var nodes = qsa(document, TOOLTIP_CARD_SEL);
        for (var i = 0; i < nodes.length; i += 1) {
            var el = nodes[i];
            if ((el.textContent || '').indexOf(ZWSP) < 0) {
                continue;
            }
            if (el.classList && !el.classList.contains(TOOLTIP_CARD_CLASS)) {
                el.classList.add(TOOLTIP_CARD_CLASS);
            }
            addRoleArrow(el, TOOLTIP_ARROW_CLASS, true);
        }
    }

    /* ---------------- 车库乘员提示卡（mono/hangar/tooltips） ---------------- */

    function hangarApply() {
        var text = document.body ? (document.body.textContent || '') : '';
        var count = zcMarkCount(text);
        if (count < 1) {
            return;
        }
        var cards = qsa(document, HANGAR.card);
        for (var c = 0; c < cards.length; c += 1) {
            if (!hasClass(cards[c], HANGAR.cardClass)) {
                cards[c].className += ' ' + HANGAR.cardClass;
            }
            addRoleArrow(cards[c], HANGAR.arrowClass, false);
        }
        var blocks = qsa(document, HANGAR.block);
        for (var b = 0; b < blocks.length; b += 1) {
            var wraps = qsa(blocks[b], HANGAR.wrap);
            for (var w = 0; w < wraps.length; w += 1) {
                /* 附加特长不计入“前 N 格”。类名是 CSS module 的哈希形式
                   （PerksBlock_perksBlockWrapper__bonus_c9f73338），只能按子串判断，
                   按空格分词的整词匹配会漏掉它 */
                if ((' ' + wraps[w].className + ' ').indexOf('perksBlockWrapper__bonus') >= 0) {
                    continue;
                }
                var tiles = qsa(wraps[w], HANGAR.tile);
                if (!tiles.length) {
                    continue;
                }
                var limit = count < tiles.length ? count : tiles.length;
                for (var t = 0; t < limit; t += 1) {
                    if (!hasClass(tiles[t], HANGAR.perkClass)) {
                        tiles[t].className += ' ' + HANGAR.perkClass;
                    }
                }
            }
        }
    }

    /* 只有车库乘员提示卡页需要这一套；乘员页的 tooltips.css 是另一个文件，不会命中 */
    function onHangarTooltipPage() {
        try {
            return !!(document.querySelector('script[src*="tooltips/bundle.js"]')
                || document.querySelector('link[href*="tooltips/tooltips.css"]'));
        } catch (e) {
            return false;
        }
    }

    /* ---------------- 启动 ---------------- */

    function boot() {
        injectStyle();
        setInterval(injectStyle, 500);

        markTooltipCards();
        setInterval(markTooltipCards, 300);
        observe(document.body, markTooltipCards, {
            childList: true,
            subtree: true,
            characterData: true
        });

        if (onHangarTooltipPage()) {
            hangarApply();
            setInterval(hangarApply, 200);
            observe(document.documentElement, hangarApply, {
                childList: true,
                subtree: true
            });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
