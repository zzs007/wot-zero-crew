/* 零历练乘员高亮（运行时 DOM 打标，不复制客户端 bundle）

   判据：Python 侧给零历练乘员的名字字段追加了不可见字符 U+200B，
        界面上任何一处渲染出该乘员名字的卡片，文本里就带着这个标记。
        因此只要扫 DOM 文本就能认出零历练乘员，无需改动客户端 bundle。

   由 build.py 追加到两份「共享脚本」末尾（各视图都会加载）：
     res/gui/gameface/_dist/production/lib/lobby/crew/vendors.js   → 兵营/乘员详情/快速训练等乘员页
     res/gui/gameface/_dist/production/mono/hangar/chunks/common.js → 车库乘员栏 + 车库弹出卡

   打标规则：
     1) 卡片（名字带标记）        → .zcCard  金色描边 + 外发光
     2) 零历练技能格             → .zcSkill 金色边框
        a. 格子里的 zeroIcon 标记（客户端自己渲染的零历练图标）最可靠；
        b. 没有 zeroIcon 的页面按名字里的标记数量，点亮卡片内前 N 个技能格。
     3) 悬停/弹出乘员卡的职业行   → 职业名右侧补一个零历练小箭头（.zcArrow）
*/
(function () {
    if (window.__zcUiLoaded) {
        return;
    }
    window.__zcUiLoaded = true;

    var ZWSP = '\u200b';
    var STYLE_ID = 'zcUiStyle';

    /* 按“类名开头”匹配（class 属性里空格分隔），避免 SelectedSkill_base_* 这类
       把 xxx_base_ 含在中间的元素被误判 */
    function tok(name) {
        return '[class^="' + name + '"], [class*=" ' + name + '"]';
    }

    /* 卡片根节点（类名带 CSS module 哈希，只取前缀） */
    var CARD_SEL = [
        tok('TankmanCard_base_'),
        tok('BarracksTankmanCard_base_'),
        tok('TankmanSlotContent_base_'),
        tok('BaseSlot_base_'),
        tok('CrewSlot_base_'),
        tok('TankmanTooltipApp_base_'),
        tok('Index_decorator_'),
        tok('Slot_block_')
    ].join(',');

    /* 技能格根节点 */
    var TILE_SEL = [
        tok('Skill_base_'),
        tok('PerkTile_'),
        '[class*="perkTile"]'
    ].join(',');

    /* 零历练技能在客户端自己的渲染里会带这个图标元素 */
    var ZERO_ICON_SEL = '[class*="zeroIcon"]';

    /* 附加特长（不计入“前 N 格”） */
    var BONUS_SEL = [
        '[class*="bonusRow"]',
        '[class*="base__bonus"]',
        '[class*="row__bonus"]',
        '[class*="perksBlockWrapper__bonus"]'
    ].join(',');

    /* 只有这两类卡才补职业箭头：悬停乘员卡 / 车库弹出卡 */
    var TOOLTIP_CARD_SEL = [
        '[class*="TankmanTooltipApp_base_"]',
        '[class*="Index_decorator_"]'
    ].join(',');

    var ROLE_ROW_SEL = '[class*="Header_role_"]';
    var ARROW_CLS = 'zcArrow';
    var RING_CLS = 'zcRing';

    /* 卡片里的技能图标容器（perks / PerksBlock 等各种写法都能命中） */
    var PERKS_BLOCK_SEL = '[class*="erks"]';

    var STYLE_TEXT = [
        /* 零历练乘员卡：内侧金线（贴边不画到盒子外面，不会被滚动容器裁掉）+ 外侧发光。
           车库乘员栏的子元素边框会盖住内侧线，所以同时保留外侧光晕保证可见 */
        '.zcCard {',
        '  box-shadow: inset 0 0 0 0.4rem #ffd24a,',
        '              inset 0 0 1.4rem 0.3rem rgba(255, 190, 50, 0.55),',
        '              0 0 2rem 0.7rem rgba(255, 175, 25, 0.85) !important;',
        '}',
        /* 车库乘员栏的槽位（这个类是 bundle 补丁加的）：边框由子元素画，只能用外圈 */
        '.zcGlow {',
        '  box-shadow: 0 0 0 0.55rem #ffd24a,',
        '              0 0 0 1rem rgba(255, 226, 130, 0.55),',
        '              0 0 2.8rem 1rem rgba(255, 165, 20, 0.95) !important;',
        '}',
        /* 零历练技能格：只改描边颜色（不动尺寸）。
           outline 不参与布局，offset 设负值让它画在盒子内侧，原本没边框的图标也能描金 */
        '.zcSkill {',
        '  border-color: #ffd24a !important;',
        '  outline: 0.8rem solid #ffd24a !important;',
        '  outline-offset: -0.8rem !important;',
        '  box-shadow: 0 0 0 0.25rem rgba(255, 226, 130, 0.9),',
        '              0 0 2.4rem 0.8rem rgba(255, 165, 20, 1) !important;',
        '}',
        /* 职业名右侧的零历练小箭头（图形由内联 style 的 R.images 提供，这里只管尺寸和间距） */
        '.zcArrow {',
        '  width: 24rem;',
        '  height: 24rem;',
        '  margin-left: 6rem;',
        '  align-self: center;',
        '}',
        /* 弹出卡的金框：卡片自带 border-image 底板会把内阴影盖住，只能叠一个真实元素画边框 */
        '.zcRing {',
        '  position: absolute;',
        '  top: 0;',
        '  right: 0;',
        '  bottom: 0;',
        '  left: 0;',
        '  border: 0.5rem solid #ffd24a;',
        '  box-shadow: 0 0 1.8rem 0.4rem rgba(255, 200, 60, 0.95),',
        '              inset 0 0 1rem 0.2rem rgba(255, 225, 140, 0.6);',
        '  pointer-events: none;',
        '}'
    ].join('\n');

    function countMarks(text) {
        var n = 0;
        var i = text.indexOf(ZWSP);
        while (i >= 0) {
            n += 1;
            i = text.indexOf(ZWSP, i + 1);
        }
        return n;
    }

    function closestMatch(el, selector) {
        try {
            return el.closest ? el.closest(selector) : null;
        } catch (e) {
            return null;
        }
    }

    function queryAll(root, selector) {
        try {
            return root.querySelectorAll(selector);
        } catch (e) {
            return [];
        }
    }

    /* 把一张卡上的零历练标记数落到它自己的技能格上：前 N 个非附加特长格 */
    function collectTiles(card, count, out) {
        /* 卡片里有客户端自己渲染的零历练图标时，以它为准（数量最准确） */
        if (queryAll(card, ZERO_ICON_SEL).length > 0) {
            return;
        }
        /* 车库乘员栏的技能图标：perks 容器下的子元素（图标类名在共享 chunk 里，不可预知） */
        var blocks = queryAll(card, PERKS_BLOCK_SEL);
        for (var b = 0; b < blocks.length; b += 1) {
            var kids = blocks[b].children || [];
            if (kids.length && kids.length < count && kids[0].children
                && kids[0].children.length) {
                kids = kids[0].children;
            }
            for (var k = 0; k < kids.length && k < count; k += 1) {
                out.push(kids[k]);
            }
            if (kids.length) {
                return;
            }
        }
        var tiles = queryAll(card, TILE_SEL);
        var picked = 0;
        for (var i = 0; i < tiles.length && picked < count; i += 1) {
            var tile = tiles[i];
            if (closestMatch(tile, BONUS_SEL)) {
                continue;
            }
            if (tile.parentElement && closestMatch(tile.parentElement, TILE_SEL)) {
                continue;
            }
            out.push(tile);
            picked += 1;
        }
    }

    function classCount(el) {
        var found = /zcN(\d+)/.exec(String(el.className || ''));
        return found ? parseInt(found[1], 10) : 0;
    }

    /* 车库乘员栏：bundle 补丁在槽位上写了 zcN<零历练技能数>，这里点亮该槽位里的前 N 个技能图标 */
    function markGaragePerks(out) {
        var slots = queryAll(document, '.zcGlow');
        for (var i = 0; i < slots.length; i += 1) {
            var count = classCount(slots[i]);
            if (count < 1) {
                continue;
            }
            var blocks = queryAll(slots[i], PERKS_BLOCK_SEL);
            for (var b = 0; b < blocks.length; b += 1) {
                var kids = blocks[b].children || [];
                /* 有的版本技能图标外面还包了一层容器，往下钻一层再取 */
                if (kids.length && kids.length < count && kids[0].children
                    && kids[0].children.length) {
                    kids = kids[0].children;
                }
                var picked = 0;
                for (var k = 0; k < kids.length && picked < count; k += 1) {
                    out.push(kids[k]);
                    picked += 1;
                }
            }
        }
    }

    function collect() {
        var cards = [];
        var tiles = [];
        var list = queryAll(document, CARD_SEL);
        for (var i = 0; i < list.length; i += 1) {
            var card = list[i];
            /* 只认最外层卡片，避免同一张卡被套两个框 */
            if (card.parentElement && closestMatch(card.parentElement, CARD_SEL)) {
                continue;
            }
            var count = countMarks(card.textContent || '');
            if (count < 1) {
                continue;
            }
            cards.push(card);
            collectTiles(card, count, tiles);
        }
        /* 技能格：优先客户端自己渲染的零历练图标；其余靠卡片内“标记数 = 前 N 格”
           （详情页技能格不走这里，由 bundle 补丁直接加 zcSkill 类，最准） */
        var icons = queryAll(document, ZERO_ICON_SEL);
        for (var j = 0; j < icons.length; j += 1) {
            var tile = closestMatch(icons[j], TILE_SEL);
            if (tile) {
                tiles.push(tile);
            }
        }

        markGaragePerks(tiles);
        return {cards: cards, tiles: tiles};
    }

    /* 打标 + 清理（列表复用节点时要能撤掉旧标记） */
    /* 取消标记要“连续几次都没命中”才做：React 重渲染会瞬间冲掉类名/文本，
       一次没匹配上就摘掉会让金框闪烁 */
    function missCount(el) {
        return el.__zcMiss || 0;
    }

    function sync(cls, targets) {
        var i;
        for (i = 0; i < targets.length; i += 1) {
            var el = targets[i];
            el.__zcMiss = 0;
            if (!el.classList.contains(cls)) {
                el.classList.add(cls);
            }
        }
        var old = queryAll(document, '.' + cls);
        for (i = 0; i < old.length; i += 1) {
            if (targets.indexOf(old[i]) >= 0) {
                continue;
            }
            var misses = missCount(old[i]) + 1;
            old[i].__zcMiss = misses;
            if (misses >= 3) {
                old[i].__zcMiss = 0;
                old[i].classList.remove(cls);
            }
        }
    }

    function addArrow(card) {
        var rows = queryAll(card, ROLE_ROW_SEL);
        for (var i = 0; i < rows.length; i += 1) {
            var row = rows[i];
            if (row.querySelector('.' + ARROW_CLS)) {
                continue;
            }
            /* 职业行是 flex，改成垂直居中，箭头才和职业名、角色图标在同一条中线上 */
            try {
                row.style.alignItems = 'center';
            } catch (e) {
            }
            var arrow = document.createElement('div');
            arrow.className = ARROW_CLS;
            /* 内联样式里的 R.images 由引擎解析（<style> 标签里的不行） */
            try {
                arrow.style.backgroundImage =
                    "url('R.images.gui.maps.icons.tankmen.crew.zeroSkill16x16')";
                arrow.style.backgroundRepeat = 'no-repeat';
                arrow.style.backgroundPosition = 'center';
                arrow.style.backgroundSize = 'contain';
            } catch (e) {
            }
            row.appendChild(arrow);
        }
    }

    function removeArrows(card) {
        var arrows = queryAll(card, '.' + ARROW_CLS);
        for (var i = 0; i < arrows.length; i += 1) {
            if (arrows[i].parentNode) {
                arrows[i].parentNode.removeChild(arrows[i]);
            }
        }
    }

    function addRing(card) {
        if (card.querySelector('.' + RING_CLS)) {
            return;
        }
        try {
            var style = window.getComputedStyle ? window.getComputedStyle(card) : null;
            if (!style || style.position === 'static') {
                card.style.position = 'relative';
            }
        } catch (e) {
        }
        var ring = document.createElement('div');
        ring.className = RING_CLS;
        ring.style.zIndex = '0';
        /* 圆角跟着卡片走：卡片底板是直角的就别画圆角，否则四角会露出来 */
        try {
            var radius = window.getComputedStyle ? window.getComputedStyle(card).borderRadius : '';
            if (radius && radius !== '0px') {
                ring.style.borderRadius = radius;
            }
        } catch (e) {
        }
        card.appendChild(ring);
        /* 金框垫到内容下面：卡片原来的内容整体提到金框之上，头像就会压住金线 */
        var kids = card.children || [];
        for (var i = 0; i < kids.length; i += 1) {
            var kid = kids[i];
            if (kid === ring) {
                continue;
            }
            try {
                var kidStyle = window.getComputedStyle ? window.getComputedStyle(kid) : null;
                if (!kidStyle || kidStyle.position === 'static') {
                    kid.style.position = 'relative';
                }
                kid.style.zIndex = '1';
            } catch (e) {
            }
        }
    }

    function removeRing(card) {
        var rings = queryAll(card, '.' + RING_CLS);
        for (var i = 0; i < rings.length; i += 1) {
            if (rings[i].parentNode) {
                rings[i].parentNode.removeChild(rings[i]);
            }
        }
    }

    function syncArrows(cards) {
        var all = queryAll(document, TOOLTIP_CARD_SEL);
        for (var i = 0; i < all.length; i += 1) {
            var card = all[i];
            if (cards.indexOf(card) >= 0) {
                card.__zcMiss = 0;
                addArrow(card);
                addRing(card);
                continue;
            }
            var misses = missCount(card) + 1;
            card.__zcMiss = misses;
            if (misses >= 3) {
                card.__zcMiss = 0;
                removeArrows(card);
                removeRing(card);
            }
        }
    }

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


    function apply() {
        try {
            var found = collect();
            sync('zcCard', found.cards);
            sync('zcSkill', found.tiles);
            syncArrows(found.cards);
        } catch (e) {
        }
    }

    var pending = 0;

    function scheduleApply() {
        if (pending) {
            return;
        }
        pending = window.setTimeout(function () {
            pending = 0;
            apply();
        }, 60);
    }

    function boot() {
        injectStyle();
        apply();
        window.setInterval(injectStyle, 800);
        window.setInterval(apply, 400);
        try {
            if (typeof MutationObserver !== 'undefined' && document.body) {
                new MutationObserver(scheduleApply).observe(document.body, {
                    childList: true,
                    subtree: true,
                    characterData: true,
                    /* 类名被 React 冲掉要尽快补回来，否则金框会闪 */
                    attributes: true,
                    attributeFilter: ['class']
                });
            }
        } catch (e) {
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
